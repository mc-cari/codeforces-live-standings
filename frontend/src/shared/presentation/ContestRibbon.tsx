import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import ShareSetupButton from './ShareSetupButton';

type ContestRibbonContest = {
  name: string;
  durationSeconds: number;
  startTimeSeconds: number;
};

type ContestRibbonProps = {
  contest?: ContestRibbonContest;
  contestId: string;
  mode: 'LIVE' | 'REPLAY';
  clock?: string;
  status?: string;
  statusTone?: 'live' | 'paused' | 'judging' | 'finished';
  controls?: ReactNode;
};

const formatClock = (seconds: number) => {
  const hours = Math.floor(seconds / 3600).toString().padStart(2, '0');
  const minutes = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}:${remainder}`;
};

export default function ContestRibbon({
  contest,
  contestId,
  mode,
  clock,
  status,
  statusTone = 'live',
  controls,
}: ContestRibbonProps) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (clock) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [clock]);

  const elapsedSeconds = contest
    ? Math.max(0, Math.min(
      contest.durationSeconds,
      Math.floor(now / 1_000) - contest.startTimeSeconds,
    )) : 0;
  const tone = {
    live: mode === 'LIVE' ? 'text-[#9ee2bc]' : 'text-[#b6c9de]',
    paused: 'text-[#f5d58a]',
    judging: 'text-[#b6c9de]',
    finished: 'text-[#b6c9de]',
  }[statusTone];

  return (
    <header className="border-b border-[#25364d] bg-[#07111f]" data-testid="contest-ribbon">
      <div className="mx-auto grid min-h-16 max-w-[1600px] items-center gap-x-5 gap-y-2 px-3 py-2 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 md:flex md:items-center md:gap-4">
          <Link className="shrink-0 font-broadcast text-sm font-bold uppercase tracking-[0.08em] md:text-lg" href="/">
            CF <span className="text-[#65adff]">Live Standings</span>
          </Link>
          <h1 className="truncate font-broadcast text-xl font-semibold uppercase tracking-wide md:border-l md:border-[#25364d] md:pl-4 sm:text-2xl">
            {contest?.name || `Codeforces ${contestId}`}
          </h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className={`text-sm font-semibold ${tone}`} role="status" aria-atomic="true">
              {status || (mode === 'REPLAY' ? 'Replay' : 'Live')}
            </span>
            <span className="border-l border-[#35475d] pl-2 font-data text-base tabular-nums text-white">
              <span className="sr-only">Contest time </span>
              {clock || formatClock(elapsedSeconds)}
            </span>
          </div>
          <div className="ml-auto flex min-w-0 items-center">{controls || <ShareSetupButton />}</div>
        </div>
      </div>
    </header>
  );
}
