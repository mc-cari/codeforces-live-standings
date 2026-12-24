package application

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/domain"
)

type sessionSource interface {
	ContestSource
	run(context.Context, *Session)
	stopContest(int)
}

type pollingSource struct {
	gateway  PollingGateway
	interval time.Duration
}

func (source pollingSource) InitialUpdate(ctx context.Context, id int) (ContestUpdate, error) {
	update, err := source.gateway.InitialUpdate(ctx, id)
	if err != nil {
		return ContestUpdate{}, err
	}
	phase := update.Standings.Contest.Phase
	if phase != "BEFORE" && phase != "CODING" && phase != "PENDING_SYSTEM_TEST" && phase != "SYSTEM_TEST" && !strings.EqualFold(phase, "FINISHED") {
		return ContestUpdate{}, fmt.Errorf("contest is %s", phase)
	}
	update.Finished = false // Polling confirms completion across consecutive polls.
	return update, nil
}

func (source pollingSource) run(ctx context.Context, session *Session) {
	contest := session.Contest()
	if wait := time.Until(time.Unix(contest.StartTimeSeconds, 0)); contest.Phase == "BEFORE" && wait > 0 {
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return
		}
	}
	var hacks <-chan hackResult
	var stopHacks context.CancelFunc
	if contest.Type == "CF" {
		hackCtx, cancel := context.WithCancel(ctx)
		defer cancel()
		stopHacks = cancel
		hacks = source.pollHacks(hackCtx, contest.ID)
	}
	if !session.poll(ctx, source.gateway) {
		return
	}
	ticker := time.NewTicker(source.interval)
	defer ticker.Stop()
	var hackDeadline *time.Timer
	defer func() {
		if hackDeadline != nil {
			hackDeadline.Stop()
		}
	}()
	for {
		if hacks != nil && hackDeadline == nil && !session.finishObserved.IsZero() {
			hackDeadline = time.AfterFunc(time.Until(session.finishObserved.Add(finalHackRetryWindow)), stopHacks)
		}
		select {
		case <-ticker.C:
			if !session.poll(ctx, source.gateway) {
				return
			}
			if session.finishedPolls >= 2 {
				ticker.Reset(30 * time.Second)
			}
		case result := <-hacks:
			session.applyHackResult(result)
		case <-ctx.Done():
			return
		}
	}
}

func (source pollingSource) stopContest(int) {}

type streamingSource struct {
	StreamingGateway
}

func (source streamingSource) run(ctx context.Context, session *Session) {
	defer source.stopContest(session.Contest().ID)
	session.runStreaming(ctx, source.StreamingGateway)
}

func (source streamingSource) stopContest(id int) {
	source.StopContest(id)
}

func resolveAndSavePenalty(repository Repository, standings *domain.Standings, previous *domain.Standings) error {
	if standings.Authoritative || standings.Contest.Type != "ICPC" {
		return nil
	}
	if previous == nil || previous.ICPCPenaltyRule == nil {
		rule, err := repository.LoadPenaltyRule(standings.Contest.ID)
		if err != nil {
			return err
		}
		standings.ICPCPenaltyRule = rule
	}
	hadRule := standings.ICPCPenaltyRule != nil || (previous != nil && previous.ICPCPenaltyRule != nil)
	standings.ResolveICPCPenalty(previous)
	if !hadRule && standings.ICPCPenaltyRule != nil {
		return repository.SavePenaltyRule(standings.Contest.ID, *standings.ICPCPenaltyRule)
	}
	return nil
}

type hackResult struct {
	hacks []domain.Hack
	err   error
}

func (source pollingSource) pollHacks(ctx context.Context, id int) <-chan hackResult {
	results := make(chan hackResult, 1)
	go func() {
		timer := time.NewTimer(0)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
			}
			hacks, err := source.gateway.FetchHacks(ctx, id)
			select {
			case results <- hackResult{hacks, err}:
			case <-ctx.Done():
				return
			}
			timer.Reset(30 * time.Second)
		}
	}()
	return results
}
