import assert from 'node:assert/strict';
import test from 'node:test';
import type { Submission } from '../../../shared/domain/contest.ts';
import { cellKey } from '../../../shared/freeze/projection.ts';
import { collectSystemJudging, presentSystemJudging } from './systemJudging.ts';

const submission = (id: number, time: number, props: Partial<Submission> = {}): Submission => ({
  id, creationTimeSeconds: time, relativeTimeSeconds: time, verdict: 'TESTING', testset: 'TESTS',
  passedTestCount: 12, ...props,
  author: { participantType: 'CONTESTANT', members: [{ handle: 'alice' }], ...props.author },
  problem: { index: 'A', ...props.problem },
} as Submission);

test('only system testing admits activity, with stable batch order and no display-count limit', () => {
  const first = submission(9, 300);
  const early = submission(4, 150);
  const sameTime = submission(3, 150);
  const latePretest = submission(2, 100, { testset: 'PRETESTS' });
  const waiting = submission(8, 100, { verdict: 'SUBMITTED' });
  const practice = submission(10, 200, { author: { participantType: 'PRACTICE' } as Submission['author'] });
  const updates = [early, sameTime, latePretest, waiting, practice, first];
  for (const phase of ['CODING', 'PENDING_SYSTEM_TEST', 'FINISHED']) {
    assert.deepEqual(collectSystemJudging([], updates, phase, 7200), []);
  }

  const initial = collectSystemJudging([], [first], 'SYSTEM_TEST', 7200);
  const next = collectSystemJudging(initial, updates, 'SYSTEM_TEST', 7200);
  assert.deepEqual(next.map(({ id }) => id), [9, 3, 4]);

  const settled = { ...first, verdict: 'OK', passedTestCount: 50 };
  const final = collectSystemJudging(next, [early, sameTime, settled], 'FINISHED', 7200);
  assert.deepEqual(final.map(({ id, verdict }) => [id, verdict]), [[9, 'OK'], [3, 'TESTING'], [4, 'TESTING']]);

  const many = Array.from({ length: 48 }, (_, id) => submission(id + 1, id));
  assert.equal(collectSystemJudging([], many, 'SYSTEM_TEST', 7200).length, 48);
});

test('post-cutoff judging rows expose neither the verdict nor the test count before reveal', () => {
  const visible = submission(1, 200);
  const hidden = submission(2, 300);
  const settled = { ...hidden, verdict: 'WRONG_ANSWER', passedTestCount: 24 };
  const testRow = presentSystemJudging([visible, hidden], 300, new Set());
  assert.deepEqual(testRow.map(({ status }) => status), ['progress', 'judging']);
  assert.deepEqual(Object.keys(testRow[1]).sort(), ['author', 'contestId', 'id', 'problem', 'status']);
  const hiddenResult = presentSystemJudging([settled], 300, new Set())[0];
  assert.equal(hiddenResult.status, 'hidden');
  assert.ok(!('verdict' in hiddenResult) && !('passedTestCount' in hiddenResult));
  const [revealed] = presentSystemJudging([settled], 300, new Set([cellKey('alice', 'A')]));
  assert.equal(revealed.status, 'progress');
  if (revealed.status === 'progress') {
    assert.equal(revealed.verdict, 'WRONG_ANSWER');
    assert.equal(revealed.passedTestCount, 24);
  }
});
