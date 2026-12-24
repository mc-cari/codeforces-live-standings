import type { Submission } from '../../../shared/domain/contest.ts';
import { isContestSubmission, isPendingJudgment } from '../../../shared/domain/judging.ts';
import getName from '../../../shared/domain/party.ts';
import { cellKey } from '../../../shared/freeze/projection.ts';

const usesSystemTests = (submission: Submission) =>
  !submission.testset || /^TESTS\d*$/.test(submission.testset);

export function collectSystemJudging(
  previous: readonly Submission[], submissions: readonly Submission[], phase: string | undefined, duration: number,
): readonly Submission[] {
  if (phase !== 'SYSTEM_TEST' && phase !== 'FINISHED') return [];

  const byId = new Map(submissions.filter((submission) => isContestSubmission(submission, duration))
    .map((submission) => [submission.id, submission]));
  const entries: Submission[] = [];
  for (const { id } of previous) {
    const current = byId.get(id);
    if (current) entries.push(current);
    byId.delete(id);
  }

  if (phase === 'SYSTEM_TEST') {
    const arrivals = [...byId.values()]
      .filter((submission) => submission.verdict === 'TESTING' && usesSystemTests(submission))
      .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id);
    entries.push(...arrivals);
  }
  return entries;
}

type JudgingEntry = Pick<Submission, 'id' | 'contestId' | 'author' | 'problem'>;
export type JudgingRow = JudgingEntry & (
  { status: 'judging' | 'hidden' }
  | { status: 'progress'; verdict: string; passedTestCount: number }
);

export function presentSystemJudging(
  entries: readonly Submission[], cutoff: number | undefined, revealed: ReadonlySet<string>,
): JudgingRow[] {
  return entries.map((submission) => {
    const { id, contestId, author, problem, verdict, passedTestCount } = submission;
    const entry = { id, contestId, author, problem };
    if (cutoff !== undefined && submission.relativeTimeSeconds >= cutoff
      && !revealed.has(cellKey(getName(author), problem.index))) {
      return { ...entry, status: isPendingJudgment(submission) ? 'judging' : 'hidden' };
    }
    if (!verdict || verdict === 'SUBMITTED') return { ...entry, status: 'judging' };
    return { ...entry, status: 'progress', verdict, passedTestCount };
  });
}
