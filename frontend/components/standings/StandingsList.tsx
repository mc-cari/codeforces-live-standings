import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { STANDINGS_ROW_TRANSITION } from '@/src/shared/presentation/standingsMotion';
import { cellKey } from '@/src/shared/freeze/projection';
import type { Standings } from '@/src/shared/domain/contest';
import ProblemStatusEdu from '../ProblemStatusEdu';
import ProblemStatusNormal from '../ProblemStatusNormal';
import Position from '../Position';
import getName from '@/src/shared/domain/party';
import UserHandle from '../UserHandle';
import Header from './Header';
import NormalPoints from './NormalPoints';
import EducationalPoints from './EducationalPoints';

const REVEAL_ROW_LEAD_SECONDS = 0.1;
const REVEAL_RANK_DELAY_SECONDS = 0.32;

function keepRevealRowInView(panel: HTMLElement, behavior: ScrollBehavior) {
  const row = panel.querySelector<HTMLElement>('[data-reveal-focus]');
  if (!row) return;
  const bounds = row.getBoundingClientRect();
  const container = panel.getBoundingClientRect();
  const margin = 8;
  if (bounds.top < container.top + margin) {
    panel.scrollBy({ top: bounds.top - container.top - margin, behavior });
  } else if (bounds.bottom > container.bottom - margin) {
    panel.scrollBy({ top: bounds.bottom - container.bottom + margin, behavior });
  }
}

export default function StandingsList({
  localStandings, globalStandings, contestType, userRank, pending, focused, focusedParticipant, isVisible = true,
} :
{ localStandings: Map<string, number>, globalStandings: Standings, contestType: string,
  userRank: Map<string, string>, pending?: Map<string, number>, focused?: string, focusedParticipant?: string, isVisible?: boolean }) {
  const reduced = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focused) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    let frame: number;
    let follow: number;
    const followReveal = () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(follow);
      const scroller = panel.current;
      if (!scroller || (!isVisible && !desktop.matches)) return;
      frame = window.requestAnimationFrame(() => keepRevealRowInView(scroller, 'instant'));
      if (!reduced) {
        follow = window.setTimeout(() => keepRevealRowInView(scroller, 'smooth'),
          (REVEAL_ROW_LEAD_SECONDS + STANDINGS_ROW_TRANSITION.duration) * 1000);
      }
    };
    followReveal();
    desktop.addEventListener('change', followReveal);
    return () => {
      desktop.removeEventListener('change', followReveal);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(follow);
    };
  }, [focused, reduced, isVisible]);
  const rankOrder = JSON.stringify(globalStandings.rows.map(({ party }) => getName(party)));
  const problemsSolved : Map<string, number> = new Map<string, number>();

  globalStandings.rows.forEach((row) => {
    let solved = 0;
    row.problemResults.forEach((problem) => {
      if (problem.points > 0) solved += 1;
    });
    problemsSolved.set(getName(row.party), solved);
  });

  return (
    <div className="flex flex-col h-full w-full">

      <Header globalStandings={globalStandings} contestType={contestType} />

      <motion.div layoutScroll ref={panel} className="flex min-h-0 flex-col grow w-full overflow-y-auto scrollbar-hide">
        {globalStandings.rows.map((row) => (
          <motion.div
            layout={reduced ? false : 'position'}
            layoutDependency={rankOrder}
            transition={{ layout: { ...STANDINGS_ROW_TRANSITION, delay: focused ? REVEAL_ROW_LEAD_SECONDS : 0 } }}
            data-standings-row={getName(row.party)}
            data-reveal-focus={focusedParticipant === getName(row.party) ? '' : undefined}
            className={`relative flex h-12 w-full min-w-0 shrink-0 flex-row border-b border-gray-800/50 ${
              focused ? 'bg-[#0d1b2a] data-reveal-focus:z-10 data-reveal-focus:bg-[#263047]' : 'transition-colors hover:bg-gray-800/40 motion-reduce:transition-none'
            }`}
            key={getName(row.party)}
          >
            <div className="flex min-w-0 flex-row w-1/3">
              <div className="w-1/5 shrink-0 text-xl">
                <motion.div
                  key={localStandings.get(getName(row.party))}
                  className="h-full"
                  initial={{ opacity: focused && !reduced ? 0 : 1 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.14, delay: focused && !reduced ? REVEAL_RANK_DELAY_SECONDS : 0 }}
                >
                  <Position
                    position={localStandings.get(getName(row.party)) as number}
                    userCount={globalStandings.rows.length}
                  />
                </motion.div>
              </div>

              <div className="flex min-w-0 w-4/5 items-center overflow-hidden px-3 py-1 text-lg">
                <UserHandle author={row.party} userRank={userRank} />
              </div>
            </div>

            {contestType === 'normal'
              ? (
                <NormalPoints
                  numProblemsSolved={problemsSolved.get(getName(row.party)) as number}
                  points={row.points}
                />
              )
              : (
                <EducationalPoints
                  numProblemsSolved={problemsSolved.get(getName(row.party)) as number}
                  penalty={row.penalty}
                />
              )}

            {row.problemResults.map((problem, index) => {
              const key = cellKey(getName(row.party), globalStandings.problems[index].index);
              const count = pending?.get(key);
              return (
                <div
                  data-freeze-cell={key}
                  className={`flex-1 h-full ${focused === key ? 'relative z-10' : ''}`}
                  key={key}
                >
                  {count ? (
                    <div
                      className="relative h-full shadow-[inset_0_0_0_2px_#f3b83f]"
                    >
                      <div className="h-full">
                        {contestType === 'normal' ? <ProblemStatusNormal problem={problem} />
                          : <ProblemStatusEdu problem={problem} />}
                      </div>
                      <span
                        className="absolute right-0 top-0 z-10 bg-[#3b2c0d] px-1.5 font-data text-xs leading-5 text-[#ffe8a3]"
                        aria-label={`${count} pending submissions`}
                      >? {count}</span>
                    </div>
                  ) : (
                    <motion.div
                      key={`${problem.points}/${problem.rejectedAttemptCount}`}
                      initial={{ opacity: reduced || focused !== key ? 1 : 0.45 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: reduced ? 0 : 0.22, ease: 'easeOut' }}
                      className="h-full"
                    >
                      {contestType === 'normal' ? <ProblemStatusNormal problem={problem} />
                        : <ProblemStatusEdu problem={problem} />}
                    </motion.div>
                  )}
                  {focused === key && <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 border-2 border-[#ffe09a]" />}
                </div>
              );
            })}
          </motion.div>

        ))}
      </motion.div>

    </div>
  );
}
