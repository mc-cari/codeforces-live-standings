package application

import (
	"context"
	"log/slog"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/audit"
	"github.com/mc-cari/codeforces-live-standings/backend/internal/standings/domain"
)

type Event struct {
	Kind     string
	Revision int64
	Payload  any
}

type Snapshot struct {
	Hacks           []domain.Hack       `json:"hacks"`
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
