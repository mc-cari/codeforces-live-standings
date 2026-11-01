import { useEffect, useState } from 'react';
import { useFreeze } from '@/src/shared/freeze/useFreeze';
import FreezeControls from '@/src/shared/freeze/FreezeControls';
import { MAX_SUBMISSIONS_IN_MEMORY } from '@/src/shared/config/contestTiming';
import StandingsList from '@/components/standings/StandingsList';
import LiveSubmissionsList from '@/components/LiveSubmissionsList';
import ContestRibbon from '@/src/shared/presentation/ContestRibbon';
import type { Contest, Standings, Submission } from '@/src/shared/domain/contest';

type MobilePanel = 'standings' | 'submissions';

type LiveStandingsWorkspaceProps = {
  contest: Contest | undefined;
  contestId: string;
  contestType: string;
  submissions: Submission[];
  newSubmissionsCount: number;
  localStandings: Map<string, number> | undefined;
  globalStandings: Standings | undefined;
  userRank: Map<string, string>;
  isPaused: boolean;
  isContestFinished: boolean;
  isUpdateStale: boolean;
};

const PANELS: MobilePanel[] = ['standings', 'submissions'];

export default function LiveStandingsWorkspace({
  contest,
  contestId,
  contestType,
  submissions,
  newSubmissionsCount,
  localStandings,
  globalStandings,
  userRank,
  isPaused,
  isContestFinished,
  isUpdateStale,
}: LiveStandingsWorkspaceProps) {
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('standings');
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const source = globalStandings;
  const elapsed = source ? (isContestFinished ? source.contest.durationSeconds
    : Math.max(source.contest.relativeTimeSeconds, now - source.contest.startTimeSeconds)) : 0;
  const freeze = useFreeze(source, submissions, elapsed, isContestFinished);
  if (freeze.cutoff !== undefined && freeze.projection) {
    globalStandings = freeze.projection.standings as Standings;
    localStandings = freeze.projection.localStandings;
    submissions = freeze.projection.submissions as Submission[];
    if (freeze.state === 'frozen' || freeze.state === 'revealing') newSubmissionsCount = 0;
  }
  submissions = submissions.slice(0, MAX_SUBMISSIONS_IN_MEMORY);
