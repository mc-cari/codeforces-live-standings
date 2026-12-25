package application

import (
	"context"
	"time"

	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/domain"
)

type StoredContest struct {
	Contest  domain.Contest
	Revision int64
}

type Repository interface {
	SaveContest(domain.Contest, time.Time) error
	LoadActive() ([]StoredContest, error)
	LoadPenaltyRule(int) (*domain.PenaltyRule, error)
	SavePenaltyRule(int, domain.PenaltyRule) error
	LoadSubmissions(int) (map[int]domain.Submission, error)
	SaveSubmissions(int, []domain.Submission) (int, error)
	BumpRevision(int, string, bool, time.Time) (int64, error)
	CleanupExpired(time.Time) error
}

type PollingGateway interface {
	ContestSource
	FetchHacks(context.Context, int) ([]domain.Hack, error)
	FetchSubmissions(context.Context, int) ([]domain.Submission, error)
	FetchStandings(context.Context, int) (domain.Standings, error)
}

type SubmissionHistoryObserver interface {
	ObserveSubmissionHistory(missing int)
}

type ContestUpdate struct {
	Standings   domain.Standings
	Submissions map[int]domain.Submission
	Hacks       []domain.Hack
	Entities    map[string]map[string][]byte
	Finished    bool
	Stale       bool
}

type StreamingGateway interface {
	ContestSource
	Stream(context.Context, int, map[string]map[string][]byte, func(ContestUpdate)) error
	StopContest(int)
}

type ContestSource interface {
	InitialUpdate(context.Context, int) (ContestUpdate, error)
}
