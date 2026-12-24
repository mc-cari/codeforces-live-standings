import { hackPoints, type Hack } from '@/src/shared/domain/hacks';
import { MAX_SUBMISSIONS_IN_MEMORY } from '@/src/shared/config/contestTiming';
import UserHandle from './UserHandle';
import React, { useEffect, useRef } from 'react';
import type { Standings, Submission } from '@/src/shared/domain/contest';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import LiveSubmission from './LiveSubmission';
import type { JudgingRow } from '@/src/contexts/live-standings/domain/systemJudging';

export default function LiveSubmissionsList({
  submissions, newSubmissionsCount, globalStandings, userRank, hacks = [], hacksIncomplete = false, retryHacks, hacksLoading = false, focused = '', isVisible = true, judgingRows = [],
} :
{ hacks?: Hack[]; hacksIncomplete?: boolean; retryHacks?: () => void; hacksLoading?: boolean;
  judgingRows?: readonly JudgingRow[]; focused?: string; isVisible?: boolean; submissions : Submission[], newSubmissionsCount : number,
  globalStandings : Standings | undefined,
  userRank : Map<string, string> }) {
  const reduced = useReducedMotion();
  const judgingIds = new Set(judgingRows.map(({ id }) => id));
  const visibleSubmissions = new Map(submissions.map((submission) => [submission.id, submission]));
  const recentActivity = [
    ...submissions.map((submission, position) => ({ kind: 'submission' as const, key: `submission:${submission.id}`, time: submission.creationTimeSeconds, submission, position })),
    ...hacks.map((hack) => ({ kind: 'hack' as const, key: `hack:${hack.id}`, time: hack.creationTimeSeconds, hack })),
  ].filter((entry) => entry.kind !== 'submission' || !judgingIds.has(entry.submission.id))
    .sort((a, b) => b.time - a.time || b.key.localeCompare(a.key));
  const entries = [
    ...[...judgingRows].reverse().map((judging) => ({ kind: 'judging' as const, key: `submission:${judging.id}`, judging })),
    ...recentActivity,
  ].slice(0, MAX_SUBMISSIONS_IN_MEMORY);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focused.startsWith('hack:')) return undefined;
    const desktop = window.matchMedia('(min-width: 1024px)');
    let timer: number | undefined;
    const scroll = () => {
      window.clearTimeout(timer);
      if (!isVisible && !desktop.matches) return;
      timer = window.setTimeout(() => {
        const row = Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-feed-key]') || [])
          .find((entry) => entry.dataset.feedKey === focused);
        row?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
      }, reduced ? 0 : 400);
    };
    scroll();
    desktop.addEventListener('change', scroll);
    return () => {
      desktop.removeEventListener('change', scroll);
      window.clearTimeout(timer);
    };
  }, [focused, isVisible, reduced]);
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col w-full">
      <div
        className={
          'flex h-14 items-center justify-center border-b border-[#25364d] '
          + 'bg-[#103c68] font-broadcast text-xl font-semibold tracking-[0.08em]'
        }
      >
        LIVE SUBMISSIONS
      </div>
      {hacksIncomplete && <div role="status" className="flex items-center justify-between gap-2 border-b border-[#25364d] px-3 py-2 text-sm text-[#ffe8a3]">
        <span>Hack details may be incomplete</span>
        {retryHacks && <button type="button" onClick={retryHacks} disabled={hacksLoading} className="min-h-11 px-2 underline focus-visible:outline-2">{hacksLoading ? 'Loading…' : 'Retry'}</button>}
      </div>}
      <div ref={panel} className="flex flex-col-reverse overflow-y-auto scrollbar-hide flex-grow">
        <AnimatePresence initial={false}>
          {entries.map((entry) => (
            <motion.div
              layout={reduced ? false : "position"}
              initial={reduced ? false : { opacity: 0, y: 32 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: reduced ? 0 : 0.36, ease: 'easeOut' }}
              className={entry.kind === 'hack' ? 'min-h-16 shrink-0' : 'h-8 shrink-0'}
            key={entry.key}
              data-feed-key={entry.key}
            >
              {entry.kind === 'hack' ? <div
                data-hack-id={entry.hack.id}
                className={`flex h-full min-w-0 flex-wrap items-center gap-x-2 border-b border-gray-800/30 px-2 py-1 text-sm ${focused === entry.key ? 'bg-[#594314]' : ''}`}
              >
                <span className="font-semibold text-[#91a3ba]">Hack</span>
                <div className="min-w-0 max-w-[35%]"><UserHandle author={entry.hack.hacker} userRank={userRank} /></div>
                <span className="text-[#91a3ba]">against</span>
                <div className="min-w-0 max-w-[35%]"><UserHandle author={entry.hack.defender} userRank={userRank} /></div>
                <span className="font-semibold">{entry.hack.problem.index}</span>
                <span className="text-[#c8d8ea]">{entry.hack.verdict === 'HACK_SUCCESSFUL' ? 'Successful' : entry.hack.verdict === 'HACK_UNSUCCESSFUL' ? 'Unsuccessful' : entry.hack.verdict.replaceAll('_', ' ').toLowerCase()}</span>
                {hackPoints(globalStandings?.contest.type || '', entry.hack.verdict) !== 0 && <span className="font-data text-[#ffe8a3]">{hackPoints(globalStandings?.contest.type || '', entry.hack.verdict) > 0 ? '+' : ''}{hackPoints(globalStandings?.contest.type || '', entry.hack.verdict)}</span>}
                {entry.hack.creationTimeSeconds - (globalStandings?.contest.startTimeSeconds || 0) > (globalStandings?.contest.durationSeconds || 0) && <span className="text-[#91a3ba]">After contest</span>}
              </div> : <LiveSubmission
                submission={entry.kind === 'judging' ? entry.judging : entry.submission}
                displayedPlacement={entry.kind === 'judging' ? visibleSubmissions.get(entry.judging.id) : undefined}
                isNew={entry.kind === 'submission' && entry.position < newSubmissionsCount}
                userCount={globalStandings?.rows.length ?? 0}
                userRank={userRank}
                isGym={globalStandings?.contest.type === 'GYM'}
              />}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
