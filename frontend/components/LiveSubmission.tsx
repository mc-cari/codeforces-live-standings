import React from 'react';
import type { Submission } from '@/src/shared/domain/contest';
import type { JudgingRow } from '@/src/contexts/live-standings/domain/systemJudging';
import Veredict from './Veredict';
import Position from './Position';
import UserHandle from './UserHandle';

export default function LiveSubmission({
  submission, isNew, userCount, userRank, isGym, compact = false, displayedPlacement,
}
: { submission: Submission | JudgingRow, isNew : boolean, userCount : number,
  userRank : Map<string, string>, isGym: boolean, compact?: boolean;
  displayedPlacement?: Pick<Submission, 'author' | 'numberOfProblems'> }) {
  const isSystemJudging = 'status' in submission;
  const placement = isSystemJudging ? displayedPlacement : submission;
  const isWaitingForJudgment = isSystemJudging && submission.status === 'judging';
  const isTesting = 'verdict' in submission && submission.verdict === 'TESTING';
  const verdict = 'verdict' in submission
    ? <Veredict veredict={submission.verdict} test={submission.passedTestCount} />
    : isWaitingForJudgment
      ? <span className="flex h-full items-center justify-center px-1 text-xs text-[#91a3ba]">Judging</span>
      : null;
  const submissionUrl = `https://codeforces.com/${isGym ? 'gym' : 'contest'}/${submission.contestId}`
    + `/submission/${submission.id}`;
  const problemUrl = `https://codeforces.com/${isGym ? 'gym' : 'contest'}/${submission.contestId}`
    + `/problem/${submission.problem.index}`;

  return (
    <div
      className={`${compact
        ? 'relative grid min-w-0 h-full items-center grid-cols-[2rem_minmax(0,1fr)_3rem_3rem] border-b border-gray-800/30 px-2'
        : 'relative flex min-w-0 h-full flex-row border-b border-gray-800/30'} hover:bg-gray-800/30 transition-all ${
        isNew || isTesting ? 'bg-blue-900/20' : ''
      } ${compact && isNew ? 'broadcast-submission-enter' : ''}`}
    >
      <a
        href={submissionUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open submission ${submission.id}`}
        className="absolute inset-0 z-0"
      />
      {compact ? (
        <>
          <div className="flex items-center justify-center font-data text-sm text-[#91a3ba]">
            {submission.author.rank}
          </div>
          <div className="relative z-10 flex min-w-0 items-center truncate text-left text-sm font-medium text-white">
            <a
              href={`https://codeforces.com/profile/${encodeURIComponent(submission.author.members[0].handle)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate no-underline"
              onClick={(event) => event.stopPropagation()}
            >
              {submission.author.members[0].handle}
            </a>
          </div>
          <div className="relative z-10 flex items-center justify-center text-sm font-bold">
            <a
              href={problemUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open problem ${submission.problem.index}`}
            >
              {submission.problem.index}
            </a>
          </div>
          <div className="flex items-center justify-center overflow-hidden text-sm font-semibold">
            {verdict}
          </div>
        </>
      ) : (
        <>
          <div className="w-1/12 text-xl">
            {placement && <Position
              position={placement.author.rank}
              userCount={userCount}
            />}
          </div>

          <div className="relative z-10 min-w-0 grow flex items-center p-2 text-lg">
            <UserHandle author={submission.author} userRank={userRank} />
          </div>
          <div className="w-1/12 flex items-center justify-center text-lg font-semibold">
            {placement?.numberOfProblems}
          </div>
          <div className="w-1/12 flex items-center justify-center text-xl font-bold">
            <a
              href={problemUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="relative z-10"
              aria-label={`Open problem ${submission.problem.index}`}
            >
              {submission.problem.index}
            </a>
          </div>
          <div data-submission-verdict className={isWaitingForJudgment ? 'min-w-16 text-center' : 'w-1/12 text-xl'}>
            {verdict}
          </div>
        </>
      )}
    </div>
  );
}
