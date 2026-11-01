// Reconstructs selected participants omitted by the official standings response.

type Participant = {
  teamName?: string;
  members: Array<{ handle: string }>;
  participantType: string;
};

type Problem = { index: string; points?: number };

type ProblemResult = {
  points: number;
  penalty: number;
  rejectedAttemptCount: number;
  type: string;
  bestSubmissionTimeSeconds: number;
};

type RanklistRow = {
  party: Participant;
  rank: number;
  points: number;
  penalty: number;
  successfulHackCount: number;
  unsuccessfulHackCount: number;
  problemResults: ProblemResult[];
  lastSubmissionTimeSeconds: number;
};

type Standings = {
  contest: { id?: number; type: string; durationSeconds: number };
  icpcPenaltyRule?: { minutes: number };
  problems: Problem[];
  rows: RanklistRow[];
};

type Submission = {
  id: number;
  relativeTimeSeconds: number;
  problem: Problem;
  author: Participant;
  verdict: string;
  points?: number;
};

type ParticipantName = (party: Participant) => string;

export const observedWrongAttemptPenalty = (standings: Standings) => {
  if (standings.icpcPenaltyRule) return standings.icpcPenaltyRule.minutes;

  const candidates = new Set<number>();
  for (const row of standings.rows) {
    if (row.party.participantType !== 'CONTESTANT') continue;
    const solved = (row.problemResults ?? []).filter((result) => result.points > 0);
    if (row.points !== solved.length || solved.some((result) => (
      (result.bestSubmissionTimeSeconds ?? 0) <= 0 || result.rejectedAttemptCount < 0
    ))) continue;
    const minutes = solved.reduce((sum, result) => sum + Math.floor((result.bestSubmissionTimeSeconds ?? 0) / 60), 0);
    const wrong = solved.reduce((sum, result) => sum + result.rejectedAttemptCount, 0);
    const extra = row.penalty - minutes;
    if (wrong > 0 && extra >= 0 && extra % wrong === 0) candidates.add(extra / wrong);
  }

  if (candidates.size === 1) return [...candidates][0];
  return undefined;
};

const isPenalizedAttempt = (submission: Submission) => (
  Boolean(submission.verdict)
  && submission.verdict !== 'SUBMITTED'
  && submission.verdict !== 'OK'
  && submission.verdict !== 'COMPILATION_ERROR'
  && submission.verdict !== 'SKIPPED'
  && submission.verdict !== 'TESTING'
);

const compareRows = (first: RanklistRow, second: RanklistRow) => {
  if (first.points !== second.points) return second.points - first.points;
  if (first.penalty !== second.penalty) return first.penalty - second.penalty;
  return 0;
};

const createRow = (party: Participant, problemCount: number): RanklistRow => ({
  party,
  rank: 0,
  points: 0,
  penalty: 0,
  successfulHackCount: 0,
  unsuccessfulHackCount: 0,
  problemResults: Array.from({ length: problemCount }, () => ({
    points: 0,
    penalty: 0,
    rejectedAttemptCount: 0,
    type: 'FINAL',
    bestSubmissionTimeSeconds: 0,
  })),
  lastSubmissionTimeSeconds: 0,
});

const calculateCfPoints = (
  maximumPoints: number,
  durationSeconds: number,
  relativeTimeSeconds: number,
  rejectedAttemptCount: number,
) => {
  const submissionMinute = Math.floor(relativeTimeSeconds / 60);
  const roundedDuration = Math.max(1, Math.floor(durationSeconds / 60 / 30)) * 30;
  const decayPerMinute = (maximumPoints - 0.52 * maximumPoints) / roundedDuration;
  return Math.max(
    0.3 * maximumPoints,
    Math.ceil(maximumPoints - submissionMinute * decayPerMinute - 50 * rejectedAttemptCount),
  );
};

export const addMissingParticipantRows = <
  TStandings extends Standings,
  TSubmission extends Submission,
>(
  standings: TStandings,
  submissions: TSubmission[],
  getParticipantName: ParticipantName,
): TStandings => {
  const existingNames = new Set(standings.rows.map((row) => getParticipantName(row.party)));
  const missingRows = new Map<string, RanklistRow>();
  const solvedProblems = new Map<string, Set<string>>();
  const problemIndexes = new Map(standings.problems.map((problem, index) => [problem.index, index]));

  const penaltyMinutes = standings.contest.type === 'ICPC'
    ? observedWrongAttemptPenalty(standings) ?? ((standings.contest.id ?? 100000) < 100000 ? 10 : 20)
    : 0;

  submissions
    .filter((submission) => (
      submission.relativeTimeSeconds >= 0
      && submission.relativeTimeSeconds <= standings.contest.durationSeconds
    ))
    .sort((first, second) => first.relativeTimeSeconds - second.relativeTimeSeconds || first.id - second.id)
    .forEach((submission) => {
      const name = getParticipantName(submission.author);
      if (existingNames.has(name)) return;

      const problemIndex = problemIndexes.get(submission.problem.index);
      if (problemIndex === undefined) return;

      if (!missingRows.has(name)) {
        missingRows.set(name, createRow(submission.author, standings.problems.length));
        solvedProblems.set(name, new Set<string>());
      }

      const row = missingRows.get(name) as RanklistRow;
      const result = row.problemResults[problemIndex];
      const solved = solvedProblems.get(name) as Set<string>;
      row.lastSubmissionTimeSeconds = Math.max(
        row.lastSubmissionTimeSeconds,
        submission.relativeTimeSeconds,
      );

      if (submission.verdict === 'OK') {
        if (standings.contest.type === 'ICPC') {
          if (solved.has(submission.problem.index)) return;
          solved.add(submission.problem.index);
          result.points = 1;
          result.bestSubmissionTimeSeconds = submission.relativeTimeSeconds;
          result.penalty = Math.floor(submission.relativeTimeSeconds / 60)
            + result.rejectedAttemptCount * penaltyMinutes;
          row.points += 1;
          row.penalty += result.penalty;
          return;
        }

        const reportedPoints = submission.points ?? 0;
        const submissionPoints = reportedPoints > 0
          ? reportedPoints
          : calculateCfPoints(
            standings.problems[problemIndex].points || submission.problem.points || 0,
            standings.contest.durationSeconds,
            submission.relativeTimeSeconds,
            result.rejectedAttemptCount,
          );
        if (submissionPoints > result.points) {
          row.points += submissionPoints - result.points;
          result.points = submissionPoints;
          result.bestSubmissionTimeSeconds = submission.relativeTimeSeconds;
        }
      } else if (!solved.has(submission.problem.index) && isPenalizedAttempt(submission)) {
        result.rejectedAttemptCount += 1;
      }
    });

  return {
    ...standings,
    rows: [...standings.rows, ...missingRows.values()].sort(compareRows),
  } as TStandings;
};
