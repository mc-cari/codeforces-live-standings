package application

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/domain"
)

type Config struct {
	SubmissionHistoryObserver SubmissionHistoryObserver
	PollInterval              time.Duration
	RetentionPeriod           time.Duration
	MaxActiveContests         int
}

var ErrCapacity = errors.New("active contest capacity reached")

type Manager struct {
	repository Repository
	source     sessionSource
	config     Config
	mu         sync.Mutex
	sessions   map[int]*Session
	pending    map[int]chan struct{}
	life       context.Context
	cancel     context.CancelFunc
	activeWG   sync.WaitGroup
	stopping   bool
}

func NewManager(repository Repository, gateway PollingGateway, config Config) *Manager {
	return newManager(repository, pollingSource{gateway: gateway, interval: config.PollInterval}, config)
}

func NewStreamingManager(gateway StreamingGateway, config Config) *Manager {
	return newManager(nil, streamingSource{gateway}, config)
}

func newManager(repository Repository, source sessionSource, config Config) *Manager {
	life, cancel := context.WithCancel(context.Background())
	return &Manager{life: life, cancel: cancel, pending: make(map[int]chan struct{}), repository: repository, source: source, config: config, sessions: make(map[int]*Session)}
}

func (manager *Manager) Restore(ctx context.Context) error {
	if manager.repository == nil {
		return nil
	}
	if manager.config.RetentionPeriod > 0 {
		if err := manager.repository.CleanupExpired(time.Now().Add(-manager.config.RetentionPeriod)); err != nil {
			return err
		}
	}
	records, err := manager.repository.LoadActive()
	if err != nil {
		return err
	}
	for _, record := range records {
		stored, err := manager.repository.LoadSubmissions(record.Contest.ID)
		if err != nil {
			return err
		}
		session := newSession(manager.repository, manager.source, record.Contest, nil, record.Revision, stored, manager.config.SubmissionHistoryObserver)
		manager.sessions[record.Contest.ID] = session
		go session.Run(ctx)
	}
	return nil
}

func (manager *Manager) Activate(ctx context.Context, id int) (*Session, bool, error) {
	return manager.activate(ctx, id, false)
}

func (manager *Manager) ActivateRunning(ctx context.Context, id int) (*Session, bool, error) {
	return manager.activate(ctx, id, true)
}

func (manager *Manager) activate(ctx context.Context, id int, runningOnly bool) (*Session, bool, error) {
	manager.mu.Lock()
	if manager.stopping {
		manager.mu.Unlock()
		return nil, false, context.Canceled
	}
	if pending := manager.pending[id]; pending != nil {
		manager.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, false, ctx.Err()
		case <-manager.life.Done():
			return nil, false, context.Canceled
		case <-pending:
			return manager.activate(ctx, id, runningOnly)
		}
	}
	if session := manager.sessions[id]; session != nil {
		manager.mu.Unlock()
		return session, false, nil
	}
	if manager.occupiedSlotsLocked() >= manager.config.MaxActiveContests {
		manager.mu.Unlock()
		return nil, false, ErrCapacity
	}
	manager.pending[id] = make(chan struct{})
	manager.activeWG.Add(1)
	manager.mu.Unlock()
	defer func() {
		manager.mu.Lock()
		close(manager.pending[id])
		delete(manager.pending, id)
		manager.activeWG.Done()
		manager.mu.Unlock()
	}()

	ctx, cancel := context.WithCancel(ctx)
	stopCancel := context.AfterFunc(manager.life, cancel)
	defer func() { stopCancel(); cancel() }()
	activated := false
	defer func() {
		if !activated {
			manager.source.stopContest(id)
		}
	}()
	initial, err := manager.source.InitialUpdate(ctx, id)
	if err != nil {
		return nil, false, err
	}
	standings := initial.Standings
	if runningOnly && !RunningPhase(standings.Contest.Phase) {
		return nil, false, fmt.Errorf("contest is %s", standings.Contest.Phase)
	}
	stored := initial.Submissions
	if manager.repository != nil {
		if err := manager.repository.SaveContest(standings.Contest, time.Now()); err != nil {
			return nil, false, err
		}
		if err := resolveAndSavePenalty(manager.repository, &standings, nil); err != nil {
			return nil, false, err
		}
		stored, err = manager.repository.LoadSubmissions(id)
		if err != nil {
			return nil, false, err
		}
		if len(initial.Submissions) > 0 {
			values := make([]domain.Submission, 0, len(initial.Submissions))
			for key, value := range initial.Submissions {
				stored[key] = value
				values = append(values, value)
			}
			if _, err := manager.repository.SaveSubmissions(id, values); err != nil {
				return nil, false, err
			}
		}
	}
	session := newSession(manager.repository, manager.source, standings.Contest, &standings, 0, stored, manager.config.SubmissionHistoryObserver)
	if !initial.Finished {
		session.entities = initial.Entities
	}
	session.stale = initial.Stale
	if standings.Authoritative {
		session.hacksLoaded = true
		for _, hack := range initial.Hacks {
			session.hacks[hack.ID] = hack
		}
	}
	session.finished = initial.Finished
	if session.finished {
		session.finishedAt = time.Now()
	}
	manager.mu.Lock()
	if existing := manager.sessions[id]; existing != nil {
		manager.mu.Unlock()
		activated = true
		return existing, false, nil
	}
	manager.sessions[id] = session
	manager.mu.Unlock()
	activated = true
	if session.finished {
		manager.source.stopContest(id)
		close(session.stopped)
	} else {
		go session.Run(manager.life)
	}
	return session, true, nil
}

func (manager *Manager) Get(id int) *Session {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	return manager.sessions[id]
}

func (manager *Manager) occupiedSlots() int {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	return manager.occupiedSlotsLocked()
}

func (manager *Manager) occupiedSlotsLocked() int {
	occupied := len(manager.pending)
	for id, session := range manager.sessions {
		if manager.pending[id] != nil {
			continue
		}
		finished, _ := session.Status()
		if !finished {
			occupied++
		}
	}
	return occupied
}

func (manager *Manager) Cleanup(now time.Time) {
	manager.mu.Lock()
	for id, session := range manager.sessions {
		finished, finishedAt := session.Status()
		if finished && now.Sub(finishedAt) >= manager.config.RetentionPeriod {
			session.Stop()
			delete(manager.sessions, id)
		}
	}
	manager.mu.Unlock()
	if manager.repository != nil {
		_ = manager.repository.CleanupExpired(now.Add(-manager.config.RetentionPeriod))
	}
}

func (manager *Manager) RunCleanup(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case now := <-ticker.C:
			manager.Cleanup(now)
		case <-ctx.Done():
			return
		}
	}
}

func (manager *Manager) Stop() {
	manager.mu.Lock()
	manager.stopping = true
	manager.cancel()
	manager.mu.Unlock()
	manager.activeWG.Wait()
	manager.mu.Lock()
	sessions := make([]*Session, 0, len(manager.sessions))
	for _, session := range manager.sessions {
		sessions = append(sessions, session)
	}
	manager.mu.Unlock()
	for _, session := range sessions {
		session.Stop()
	}
	for _, session := range sessions {
		<-session.Stopped()
	}
}

func RunningPhase(phase string) bool {
	switch phase {
	case "CODING", "PENDING_SYSTEM_TEST", "SYSTEM_TEST":
		return true
	}
	return false
}

func (manager *Manager) Sessions() []*Session {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	result := make([]*Session, 0, len(manager.sessions))
	for _, session := range manager.sessions {
		result = append(result, session)
	}
	return result
}
