import { hackPoints, type Hack } from '@/src/shared/domain/hacks';
import { MAX_SUBMISSIONS_IN_MEMORY } from '@/src/shared/config/contestTiming';
import UserHandle from './UserHandle';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Standings, Submission } from '@/src/shared/domain/contest';
import { defaultRangeExtractor, measureElement, observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import LiveSubmission from './LiveSubmission';
import type { JudgingRow } from '@/src/contexts/live-standings/domain/systemJudging';

const SUBMISSION_HEIGHT = 32;
const HACK_MIN_HEIGHT = 64;
const SMALL_FEED_LIMIT = 64;
const EMPTY_HACKS: readonly Hack[] = [];
const EMPTY_JUDGING_ROWS: readonly JudgingRow[] = [];

export default function LiveSubmissionsList({
  submissions, newSubmissionsCount, globalStandings, userRank, hacks = EMPTY_HACKS, focused = '', isVisible = true, judgingRows = EMPTY_JUDGING_ROWS,
} :
{ hacks?: readonly Hack[];
  judgingRows?: readonly JudgingRow[]; focused?: string; isVisible?: boolean; submissions : Submission[], newSubmissionsCount : number,
  globalStandings : Standings | undefined,
  userRank : Map<string, string> }) {
  const panel = useRef<HTMLDivElement>(null);
  const hasPositionedFeed = useRef(false);
  const visibleSubmissions = useMemo(() => new Map(submissions.map((submission) => [submission.id, submission])), [submissions]);
  const entries = useMemo(() => {
    const judgingIds = new Set(judgingRows.map(({ id }) => id));
    const recentActivity = [
      ...submissions.map((submission, position) => ({ kind: 'submission' as const, key: `submission:${submission.id}`, time: submission.creationTimeSeconds, submission, position })),
      ...hacks.map((hack) => ({ kind: 'hack' as const, key: `hack:${hack.id}`, time: hack.creationTimeSeconds, hack })),
    ].filter((entry) => entry.kind !== 'submission' || !judgingIds.has(entry.submission.id))
      .sort((a, b) => b.time - a.time || b.key.localeCompare(a.key));
    return [
      ...[...judgingRows].reverse().map((judging) => ({ kind: 'judging' as const, key: `submission:${judging.id}`, judging })),
      ...recentActivity,
    ].slice(0, MAX_SUBMISSIONS_IN_MEMORY).reverse();
  }, [submissions, hacks, judgingRows]);
  const getItemKey = useCallback((index: number) => entries[index].key, [entries]);
  const estimateSize = useCallback((index: number) => entries[index]?.kind === 'hack' ? HACK_MIN_HEIGHT : SUBMISSION_HEIGHT, [entries]);
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => panel.current,
    getItemKey,
    estimateSize,
    overscan: 8,
    anchorTo: 'end',
    followOnAppend: 'instant',
    scrollEndThreshold: SUBMISSION_HEIGHT,
    initialRect: { width: 0, height: 480 },
    observeElementRect: (instance, updateRect) => observeElementRect(instance, (rect) => {
      if (rect.height > 0) updateRect(rect);
    }),
    measureElement: (element, observedSize, instance) => {
      const index = Number(element.getAttribute('data-index'));
      return measureElement(element, observedSize, instance)
        || instance.itemSizeCache.get(getItemKey(index))
        || estimateSize(index);
    },
    rangeExtractor: (range) => range.count <= SMALL_FEED_LIMIT
      ? Array.from({ length: range.count }, (_, index) => index)
      : defaultRangeExtractor(range),
  });
  const focusedIndex = focused.startsWith('hack:') ? entries.findIndex((entry) => entry.key === focused) : -1;
  const hasEntries = entries.length > 0;

  useEffect(() => {
    if (!hasEntries) {
      hasPositionedFeed.current = false;
      return;
    }
    const desktop = window.matchMedia('(min-width: 1024px)');
    const positionFeed = () => {
      if (!isVisible && !desktop.matches) return;
      if (!hasPositionedFeed.current) {
        hasPositionedFeed.current = true;
        virtualizer.scrollToEnd({ behavior: 'instant' });
      }
      if (focusedIndex >= 0) virtualizer.scrollToIndex(focusedIndex, { align: 'auto', behavior: 'instant' });
    };
    positionFeed();
    desktop.addEventListener('change', positionFeed);
    return () => desktop.removeEventListener('change', positionFeed);
  }, [focusedIndex, hasEntries, isVisible, virtualizer]);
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
      <div ref={panel} data-submission-scroll className="min-h-0 flex-1 overflow-y-auto scrollbar-hide [overflow-anchor:none]">
        <div className="flex min-h-full flex-col justify-end">
          <div className="relative w-full shrink-0" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().slice().reverse().map((item) => {
              const entry = entries[item.index];
              return <div
                className={`absolute inset-x-0 top-0 ${entry.kind === 'hack' ? 'min-h-16' : 'h-8'}`}
                key={item.key}
                ref={entry.kind === 'hack' ? virtualizer.measureElement : undefined}
                data-index={item.index}
                data-feed-key={entry.key}
                style={{ transform: `translateY(${item.start}px)` }}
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
                </div> : <LiveSubmission
                  submission={entry.kind === 'judging' ? entry.judging : entry.submission}
                  displayedPlacement={entry.kind === 'judging' ? visibleSubmissions.get(entry.judging.id) : undefined}
                  isNew={entry.kind === 'submission' && entry.position < newSubmissionsCount}
                  userCount={globalStandings?.rows.length ?? 0}
                  userRank={userRank}
                  isGym={globalStandings?.contest.type === 'GYM'}
                />}
              </div>;
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
