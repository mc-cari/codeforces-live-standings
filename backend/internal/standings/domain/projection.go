package domain

import (
	"math"
	"sort"
	"strconv"
	"strings"
)

type HandleSet map[string]struct{}

func NewHandleSet(handles []string) HandleSet {
	set := make(HandleSet, len(handles))
	for _, handle := range handles {
		set[strings.ToLower(handle)] = struct{}{}
	}
	return set
}

func (set HandleSet) Selects(party Party) bool {
	if party.TeamName != "" {
		if _, ok := set[strings.ToLower(party.TeamName)]; ok {
			return true
		}
	}
	for _, member := range party.Members {
		if _, ok := set[strings.ToLower(member.Handle)]; ok {
			return true
		}
	}
	return false
}

func Project(contest Contest, source *Standings, all map[int]Submission, handles HandleSet) (Standings, []Submission) {
	standings := Standings{Contest: contest}
	if source != nil {
		standings = *source
		standings.ResolveICPCPenalty(nil)
		standings.Rows = nil
		for _, row := range source.Rows {
			if handles.Selects(row.Party) {
				standings.Rows = append(standings.Rows, row)
			}
		}
		if !source.Authoritative {
			addMissingRows(&standings, all, handles)
		}
	}
	positions := friendPositions(standings)
	for i := range standings.Rows {
		standings.Rows[i].Party.Rank = positions[PartyIdentity(standings.Rows[i].Party)]
	}
	return standings, decorateSubmissions(all, handles, standings)
}

func friendPositions(standings Standings) map[string]int {
	positions := make(map[string]int)
	previousPoints, previousPosition := -1.0, 0
	previousPenalty := -1
	previousRank := -1
	for index, row := range standings.Rows {
		position := index + 1
		tied := row.Rank > 0 && previousRank > 0 && row.Rank == previousRank
		if standings.Contest.Type == "ICPC" {
			tied = row.Points == previousPoints && row.Penalty == previousPenalty
		} else if !standings.Authoritative && (row.Rank == 0 || previousRank == 0) {
			tied = row.Points == previousPoints && row.Penalty == previousPenalty
		}
		if tied {
			position = previousPosition
		}
		positions[PartyIdentity(row.Party)] = position
		previousPoints, previousPenalty, previousPosition = row.Points, row.Penalty, position
		previousRank = row.Rank
	}

	return positions
}

func decorateSubmissions(all map[int]Submission, handles HandleSet, standings Standings) []Submission {
	positions := friendPositions(standings)
	result := make([]Submission, 0)
	for _, submission := range all {
		if handles.Selects(submission.Author) {
			copy := submission
			copy.Author.Rank = positions[PartyIdentity(copy.Author)]
			result = append(result, copy)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].RelativeTimeSeconds != result[j].RelativeTimeSeconds {
			return result[i].RelativeTimeSeconds < result[j].RelativeTimeSeconds
		}
		return result[i].ID < result[j].ID
	})
	solved := make(map[string]map[string]bool)
	for index := range result {
		name := PartyIdentity(result[index].Author)
		if solved[name] == nil {
			solved[name] = make(map[string]bool)
		}
		if result[index].Verdict == "OK" {
			solved[name][result[index].Problem.Index] = true
		}
		result[index].NumberOfProblems = len(solved[name])
	}
	sort.SliceStable(result, func(i, j int) bool {
		if result[i].RelativeTimeSeconds != result[j].RelativeTimeSeconds {
			return result[i].RelativeTimeSeconds > result[j].RelativeTimeSeconds
		}
		return result[i].ID > result[j].ID
	})
	return result
}

// PartyIdentity identifies a contest entry independent of display name or handle casing.
func PartyIdentity(party Party) string {
	if party.TeamID != 0 {
		return "team:" + strconv.Itoa(party.TeamID) + ":" + party.ParticipantType
	}
	members := make([]string, 0, len(party.Members))
	for _, member := range party.Members {
		members = append(members, strings.ToLower(member.Handle))
	}
	sort.Strings(members)
	if len(members) == 0 {
		members = append(members, strings.ToLower(party.TeamName))
	}
	return "party:" + party.ParticipantType + ":" + strings.Join(members, ";")
}

func PartyName(party Party) string {
	name := party.TeamName
	if name == "" && len(party.Members) > 0 {
		name = party.Members[0].Handle
	}
	if party.ParticipantType == "PRACTICE" {
		name += " (practice)"
	}
	return name
}

func addMissingRows(standings *Standings, all map[int]Submission, handles HandleSet) {
	existing := make(map[string]bool, len(standings.Rows))
	for _, row := range standings.Rows {
		existing[PartyIdentity(row.Party)] = true
	}
	submissions := make([]Submission, 0, len(all))
	for _, submission := range all {
		if handles.Selects(submission.Author) && submission.RelativeTimeSeconds >= 0 && submission.RelativeTimeSeconds <= standings.Contest.DurationSeconds {
			submissions = append(submissions, submission)
		}
	}
	sort.Slice(submissions, func(i, j int) bool {
		if submissions[i].RelativeTimeSeconds != submissions[j].RelativeTimeSeconds {
			return submissions[i].RelativeTimeSeconds < submissions[j].RelativeTimeSeconds
		}
		return submissions[i].ID < submissions[j].ID
	})
	problemIndex := make(map[string]int, len(standings.Problems))
	for index, problem := range standings.Problems {
		problemIndex[problem.Index] = index
	}
	missing := make(map[string]*RanklistRow)
	solved := make(map[string]map[string]bool)
	for _, submission := range submissions {
		name := PartyIdentity(submission.Author)
		if existing[name] {
			continue
		}
		index, ok := problemIndex[submission.Problem.Index]
		if !ok {
			continue
		}
		row := missing[name]
		if row == nil {
			row = &RanklistRow{Party: submission.Author, ProblemResults: make([]ProblemResult, len(standings.Problems))}
			missing[name] = row
			solved[name] = make(map[string]bool)
		}
		row.LastSubmissionTimeSecs = max(row.LastSubmissionTimeSecs, int(submission.RelativeTimeSeconds))
		result := &row.ProblemResults[index]
		if submission.Verdict == "OK" {
			if standings.Contest.Type == "ICPC" {
				if solved[name][submission.Problem.Index] {
					continue
				}
				solved[name][submission.Problem.Index] = true
				result.Points = 1
				result.BestSubmissionTimeSecs = int(submission.RelativeTimeSeconds)
				result.Penalty = int(submission.RelativeTimeSeconds/60) + result.RejectedAttemptCount*standings.WrongAttemptPenaltyMinutes()
				row.Points++
				row.Penalty += result.Penalty
				continue
			}
			points := submission.Points
			if points <= 0 {
				maximum := standings.Problems[index].Points
				roundedDuration := max(int64(1), standings.Contest.DurationSeconds/60/30) * 30
				decayPerMinute := (maximum - 0.52*maximum) / float64(roundedDuration)
				points = max(0.3*maximum, math.Ceil(maximum-float64(submission.RelativeTimeSeconds/60)*decayPerMinute-50*float64(result.RejectedAttemptCount)))
			}
			if points > result.Points {
				row.Points += points - result.Points
				result.Points = points
				result.BestSubmissionTimeSecs = int(submission.RelativeTimeSeconds)
			}
		} else if !solved[name][submission.Problem.Index] && penalized(submission.Verdict) {
			result.RejectedAttemptCount++
		}
	}
	if len(missing) == 0 {
		return
	}
	for _, row := range missing {
		standings.Rows = append(standings.Rows, *row)
	}
	sort.SliceStable(standings.Rows, func(i, j int) bool {
		if standings.Rows[i].Points != standings.Rows[j].Points {
			return standings.Rows[i].Points > standings.Rows[j].Points
		}
		return standings.Rows[i].Penalty < standings.Rows[j].Penalty
	})
}

func penalized(verdict string) bool {
	switch verdict {
	case "", "SUBMITTED", "OK", "COMPILATION_ERROR", "SKIPPED", "TESTING":
		return false
	default:
		return true
	}
}

// SameParty accepts either a matching team label or a shared member identity.
func SameParty(first, second Party) bool {
	if first.ParticipantType != second.ParticipantType {
		return false
	}
	if first.TeamName != "" && second.TeamName != "" && strings.EqualFold(first.TeamName, second.TeamName) {
		return true
	}
	for _, member := range first.Members {
		for _, other := range second.Members {
			if strings.EqualFold(member.Handle, other.Handle) {
				return true
			}
		}
	}
	return false
}
