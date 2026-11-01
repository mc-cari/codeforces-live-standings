package application

import (
	"context"
	"errors"
	"log/slog"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/audit"
	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/domain"
)

const finalHackRetryWindow = 10 * time.Minute

type Event struct {
	Kind     string
	Revision int64
	Payload  any
}

type Snapshot struct {
	Hacks           []domain.Hack       `json:"hacks"`
	HacksReplace    bool                `json:"hacksReplace,omitempty"`
	HacksIncomplete bool                `json:"hacksIncomplete"`
	Revision        int64               `json:"revision"`
	Contest         domain.Contest      `json:"contest"`
	Standings       domain.Standings    `json:"standings"`
	Submissions     []domain.Submission `json:"submissions"`
	Health          Health              `json:"health"`
}

type Patch struct {
	HackUpserts       []domain.Hack       `json:"hackUpserts"`
	HacksIncomplete   bool                `json:"hacksIncomplete"`
	Revision          int64               `json:"revision"`
	Contest           domain.Contest      `json:"contest"`
	Standings         domain.Standings    `json:"standings"`
	SubmissionUpserts []domain.Submission `json:"submissionUpserts"`
	Health            Health              `json:"health"`
}

type Health struct {
	State string `json:"state"`
}
type State struct {
	State   string         `json:"state"`
	Contest domain.Contest `json:"contest"`
}

type Subscription struct {
	Handles   domain.HandleSet
	Events    chan Event
	Done      chan struct{}
	projected map[int]submissionDecoration
}

type Session struct {
	hacks             map[int]domain.Hack
	hacksLoaded       bool
	finishObserved    time.Time
	anomalyReporter   *audit.Reporter
	historyObserver   SubmissionHistoryObserver
	historyIncomplete bool
	repository        Repository
	source            sessionSource

	mu            sync.RWMutex
	contest       domain.Contest
	submissions   map[int]domain.Submission
	standings     *domain.Standings
	entities      map[string]map[string][]byte
	subscribers   map[*Subscription]struct{}
	revision      int64
	finishedPolls int
	finished      bool
	finishedAt    time.Time
	lastPoll      time.Time
	latestError   string
	stale         bool
	stop          chan struct{}
	stopped       chan struct{}
	stopOnce      sync.Once
}

func newSession(repository Repository, source sessionSource, contest domain.Contest, standings *domain.Standings, revision int64, stored map[int]domain.Submission, observer SubmissionHistoryObserver) *Session {
	return &Session{hacks: make(map[int]domain.Hack), anomalyReporter: audit.NewReporter(), historyObserver: observer, repository: repository, source: source, contest: contest, standings: standings, revision: revision, submissions: stored, subscribers: make(map[*Subscription]struct{}), stop: make(chan struct{}), stopped: make(chan struct{})}
}

func (session *Session) Contest() domain.Contest {
	session.mu.RLock()
	defer session.mu.RUnlock()
	return session.contest
}

func (session *Session) Status() (bool, time.Time) {
	session.mu.RLock()
	defer session.mu.RUnlock()
	return session.finished, session.finishedAt
}

func (session *Session) Subscribe(handles []string) *Subscription {
	subscription := &Subscription{Handles: domain.NewHandleSet(handles), Events: make(chan Event, 2), Done: make(chan struct{})}
	session.mu.Lock()
	session.subscribers[subscription] = struct{}{}
	if session.standings == nil {
		subscription.Events <- Event{Kind: "state", Revision: session.revision, Payload: State{State: "warming", Contest: session.contest}}
	} else {
		subscription.Events <- session.snapshotLocked(subscription)
		state := session.healthStateLocked()
		if state != "live" {
			subscription.Events <- Event{Kind: "state", Revision: session.revision, Payload: State{State: state, Contest: session.contest}}
		}
	}
	session.mu.Unlock()
	return subscription
}

func (session *Session) Unsubscribe(subscription *Subscription) {
	session.mu.Lock()
	if _, ok := session.subscribers[subscription]; ok {
		delete(session.subscribers, subscription)
		close(subscription.Done)
	}
	session.mu.Unlock()
}

func (session *Session) snapshotLocked(subscription *Subscription) Event {
	standings, submissions := domain.Project(session.contest, session.standings, session.submissions, subscription.Handles)
	if session.repository != nil {
		subscription.projected = indexSubmissions(submissions)
	}
	return Event{Kind: "snapshot", Revision: session.revision, Payload: Snapshot{HacksReplace: session.repository == nil, Hacks: session.selectedHacksLocked(subscription), HacksIncomplete: session.hacksIncompleteLocked(), Revision: session.revision, Contest: session.contest, Standings: standings, Submissions: submissions, Health: Health{State: session.healthStateLocked()}}}
}

func (session *Session) healthStateLocked() string {
	if session.finished {
		return "finished"
	}
	if session.stale {
		return "stale"
	}
	return "live"
}

type submissionDecoration struct {
	rank, solved int
}

func indexSubmissions(submissions []domain.Submission) map[int]submissionDecoration {
	index := make(map[int]submissionDecoration, len(submissions))
	for _, submission := range submissions {
		index[submission.ID] = submissionDecoration{submission.Author.Rank, submission.NumberOfProblems}
	}
	return index
}

func (session *Session) patchLocked(subscription *Subscription, changed map[int]struct{}) Event {
	standings, projected := domain.Project(session.contest, session.standings, session.submissions, subscription.Handles)
	current := indexSubmissions(projected)
	for id := range subscription.projected {
		if _, exists := current[id]; !exists {
			return session.snapshotLocked(subscription)
		}
	}

	upserts := make([]domain.Submission, 0)
	for _, submission := range projected {
		_, updated := changed[submission.ID]
		if previous, ok := subscription.projected[submission.ID]; !ok || updated || previous != current[submission.ID] {
			upserts = append(upserts, submission)
		}
	}
	subscription.projected = current
	return Event{Kind: "patch", Revision: session.revision, Payload: Patch{HackUpserts: session.selectedHacksLocked(subscription), HacksIncomplete: session.hacksIncompleteLocked(), Revision: session.revision, Contest: session.contest, Standings: standings, SubmissionUpserts: upserts, Health: Health{State: "live"}}}
}

func (session *Session) Run(ctx context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		select {
		case <-session.stop:
			cancel()
		case <-ctx.Done():
		}
	}()
	defer close(session.stopped)
	session.source.run(ctx, session)
}

func (session *Session) Stop() {
	session.stopOnce.Do(func() {
		close(session.stop)
		session.mu.Lock()
		defer session.mu.Unlock()
		for subscriber := range session.subscribers {
			delete(session.subscribers, subscriber)
			close(subscriber.Done)
		}
	})
}
func (session *Session) Stopped() <-chan struct{} { return session.stopped }

func (session *Session) poll(ctx context.Context, gateway PollingGateway) bool {
	contestID := session.Contest().ID
	session.mu.RLock()
	previousContest := session.contest
	previousStandings := session.standings
	session.mu.RUnlock()
	status, statusErr := gateway.FetchSubmissions(ctx, contestID)
	statusFetched := statusErr == nil
	changed := make(map[int]struct{})
	if statusErr == nil {
		session.observeSubmissionHistory(status)
		if count, err := session.repository.SaveSubmissions(contestID, status); err != nil {
			statusErr = err
		} else {
			if count > 0 {
				slog.Info("submissions reconciled", "contest", contestID, "changed", count)
			}
			session.mu.Lock()
			for _, submission := range status {
				if previous, ok := session.submissions[submission.ID]; !ok || !reflect.DeepEqual(previous, submission) {
					changed[submission.ID] = struct{}{}
				}
				session.submissions[submission.ID] = submission
			}
			session.mu.Unlock()
		}
	}
	standings, standingsErr := gateway.FetchStandings(ctx, contestID)
	if standingsErr == nil {
		if strings.EqualFold(standings.Contest.Phase, "FINISHED") {
			if session.finishObserved.IsZero() {
				session.finishObserved = time.Now()
			}
		} else {
			session.finishObserved = time.Time{}
		}
		if statusFetched {
			session.anomalyReporter.ObserveSubmissions(standings, status)
		}
		if err := resolveAndSavePenalty(session.repository, &standings, previousStandings); err != nil {
			standingsErr = err
			standings.ICPCPenaltyRule = nil
		}
		session.mu.Lock()
		session.standings = &standings
		session.contest = standings.Contest
		session.mu.Unlock()
		if err := session.repository.SaveContest(standings.Contest, time.Now()); err != nil {
			standingsErr = err
		}
	}
	if statusErr != nil || standingsErr != nil {
		slog.Warn("contest poll incomplete", "contest", contestID, "status_error", statusErr, "standings_error", standingsErr)
		session.markStale(errors.Join(statusErr, standingsErr))
		return true
	}
	finished := strings.EqualFold(standings.Contest.Phase, "FINISHED")
	if finished {
		session.finishedPolls++
	} else {
		session.finishedPolls = 0
	}
	now := time.Now()

	session.mu.RLock()
	readyToFinish := finished && session.finishedPolls >= 2 && !session.pendingJudgingLocked() &&
		(!session.hacksIncompleteLocked() || now.Sub(session.finishObserved) >= finalHackRetryWindow)
	session.mu.RUnlock()
	revision, err := session.repository.BumpRevision(contestID, standings.Contest.Phase, readyToFinish, now)
	if err != nil {
		slog.Error("revision update failed", "error", err)
		session.markStale(err)
		return true
	}
	session.mu.Lock()
	wasStale := session.stale
	session.stale = false
	session.lastPoll = now
	session.latestError = ""
	session.revision = revision
	session.mu.Unlock()
	standingsChanged := previousStandings == nil || !reflect.DeepEqual(*previousStandings, standings)
	contestChanged := !reflect.DeepEqual(previousContest, standings.Contest)
	if len(changed) > 0 || standingsChanged || contestChanged || wasStale {
		session.broadcast(changed, wasStale || previousStandings == nil)
	}
	if readyToFinish {
		session.mu.Lock()
		session.finished = true
		session.finishedAt = now
		session.mu.Unlock()
		session.broadcastState("finished")
		return false
	}
	return true
}

// observeSubmissionHistory compares IDs before merging the latest response.
// Counts alone cannot detect an older submission replaced by a newly arriving one.
func (session *Session) observeSubmissionHistory(status []domain.Submission) {
	returned := make(map[int]struct{}, len(status))
	for _, submission := range status {
		returned[submission.ID] = struct{}{}
	}
	missing := 0
	session.mu.RLock()
	retained := len(session.submissions)
	contestID := session.contest.ID
	for id := range session.submissions {
		if _, ok := returned[id]; !ok {
			missing++
		}
	}
	session.mu.RUnlock()
	if session.historyObserver != nil {
		session.historyObserver.ObserveSubmissionHistory(missing)
	}
	if missing > 0 && !session.historyIncomplete {
		slog.Warn("Codeforces submission history incomplete", "contest", contestID, "missing", missing, "returned", len(returned), "retained", retained)
	} else if missing == 0 && session.historyIncomplete {
		slog.Info("Codeforces submission history recovered", "contest", contestID, "returned", len(returned), "retained", retained)
	}
	session.historyIncomplete = missing > 0
}

func (session *Session) broadcast(changed map[int]struct{}, recovered bool) {
	session.mu.Lock()
	defer session.mu.Unlock()
	for subscriber := range session.subscribers {
		if recovered {
			session.offer(subscriber, session.snapshotLocked(subscriber), true)
		} else {
			session.offer(subscriber, session.patchLocked(subscriber, changed), true)
		}
	}
}

func (session *Session) markStale(err error) {
	session.mu.Lock()
	session.stale = true
	if err != nil {
		session.latestError = err.Error()
	}
	session.mu.Unlock()
	session.broadcastState("stale")
}

func (session *Session) broadcastState(state string) {
	session.mu.Lock()
	defer session.mu.Unlock()
	event := Event{Kind: "state", Revision: session.revision, Payload: State{State: state, Contest: session.contest}}
	for subscriber := range session.subscribers {
		session.offer(subscriber, event, true)
	}
}

func (session *Session) offer(subscriber *Subscription, event Event, replace bool) {
	select {
	case subscriber.Events <- event:
		return
	default:
	}
	if !replace {
		return
	}
	for {
		select {
		case <-subscriber.Events:
			continue
		default:
		}
		break
	}
	subscriber.Events <- session.snapshotLocked(subscriber)
}

func (session *Session) runStreaming(ctx context.Context, source StreamingGateway) {
	backoff := time.Second
	for ctx.Err() == nil {
		err := source.Stream(ctx, session.Contest().ID, session.entities, func(update ContestUpdate) {
			session.mu.Lock()
			defer session.mu.Unlock()
			update.Standings.Authoritative = true
			session.standings = &update.Standings
			session.contest = update.Standings.Contest
			session.submissions = update.Submissions
			session.hacks = make(map[int]domain.Hack, len(update.Hacks))
			for _, hack := range update.Hacks {
				session.hacks[hack.ID] = hack
			}
			session.hacksLoaded = true
			session.revision++
			session.entities = update.Entities
			session.stale = false
			session.lastPoll = time.Now()
			session.latestError = ""
			session.finished = update.Finished
			if update.Finished {
				session.entities = nil
				session.finishedAt = time.Now()
			}
			// Replacement snapshots also express explicit deletions and replay recovery.
			for subscriber := range session.subscribers {
				session.offer(subscriber, session.snapshotLocked(subscriber), true)
			}
			backoff = time.Second
		})
		if ctx.Err() != nil {
			return
		}
		if finished, _ := session.Status(); finished {
			return
		}
		if err != nil {
			slog.Warn("contest source disconnected", "contest", session.Contest().ID, "error", err)
		}
		session.markStale(err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(30*time.Second, backoff*2)
	}
}

func (session *Session) pendingJudgingLocked() bool {
	for _, submission := range session.submissions {
		if submission.Author.ParticipantType != "PRACTICE" && submission.RelativeTimeSeconds >= 0 && submission.RelativeTimeSeconds <= session.contest.DurationSeconds && (submission.Verdict == "" || submission.Verdict == "TESTING" || submission.Verdict == "SUBMITTED") {
			return true
		}
	}
	return false
}

func (session *Session) applyHackResult(result hackResult) {
	session.mu.Lock()
	defer session.mu.Unlock()
	changed := session.hacksLoaded != (result.err == nil)
	session.hacksLoaded = result.err == nil
	if result.err == nil {
		for _, hack := range result.hacks {
			if old, ok := session.hacks[hack.ID]; !ok || !reflect.DeepEqual(old, hack) {
				session.hacks[hack.ID] = hack
				changed = true
			}
		}
	}
	if changed && session.standings != nil {
		for subscriber := range session.subscribers {
			session.offer(subscriber, session.snapshotLocked(subscriber), true)
		}
	}
}

func (session *Session) selectedHacksLocked(subscription *Subscription) []domain.Hack {
	result := make([]domain.Hack, 0)
	for _, hack := range session.hacks {
		if subscription.Handles.Selects(hack.Hacker) || subscription.Handles.Selects(hack.Defender) {
			result = append(result, hack)
		}
	}
	return result
}

func (session *Session) hacksIncompleteLocked() bool {
	if session.contest.Type != "CF" {
		return false
	}
	if !session.hacksLoaded || session.contest.Phase != "FINISHED" || session.standings == nil {
		return true
	}
	for _, hack := range session.hacks {
		if hack.Verdict == "" || hack.Verdict == "TESTING" {
			return true
		}
	}
	if session.standings.Authoritative {
		return false
	}
	// Missing hacks cannot be attributed to a defender. Check every row so a
	// defender-only subscription still sees incomplete coverage.
	type totals struct{ successful, unsuccessful int }
	byParty := make(map[string]totals)
	for _, hack := range session.hacks {
		key := domain.PartyIdentity(hack.Hacker)
		count := byParty[key]
		switch hack.Verdict {
		case "HACK_SUCCESSFUL":
			count.successful++
		case "HACK_UNSUCCESSFUL":
			count.unsuccessful++
		}
		byParty[key] = count
	}
	for _, row := range session.standings.Rows {
		count := byParty[domain.PartyIdentity(row.Party)]
		if count.successful != row.SuccessfulHackCount || count.unsuccessful != row.UnsuccessfulHackCount {
			return true
		}
	}

	return false
}

func (session *Session) CollectionStatus() (string, time.Time, string) {
	session.mu.RLock()
	defer session.mu.RUnlock()
	return session.healthStateLocked(), session.lastPoll, session.latestError
}
