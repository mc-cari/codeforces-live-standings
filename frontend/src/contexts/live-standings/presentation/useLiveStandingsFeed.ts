import { hasPendingContestJudging } from '@/src/shared/domain/judging';
import { mergeHacks, selectsHack, hackCoverageIncomplete, type Hack } from '@/src/shared/domain/hacks';
import { track } from '@/src/shared/telemetry/telemetry';
import {
  useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction,
} from 'react';
import useInterval from '@/hooks/useInterval';
import type { Contest, Standings, Submission } from '@/src/shared/domain/contest';
import { LIVE_POLLING, LOADING_PROGRESS } from '@/src/shared/config/contestTiming';
import { collectSystemJudging } from '../domain/systemJudging';
import { projectLiveUpdate } from '../domain/projectLiveUpdate';
import { codeforcesLiveContestGateway } from '../infrastructure/codeforcesLiveContestGateway';
import { liveSseGateway } from '../infrastructure/liveSseGateway';
import type { LivePatch, LiveSnapshot } from '../application/ports';

type LiveStandingsFeedOptions = {
  contestId: string | undefined;
  contestType: string | undefined;
  userHandles: string[];
  isContestReady: boolean;
  contestError: string | undefined;
  setContestInfo: Dispatch<SetStateAction<Contest | undefined>>;
};

export type LiveStandingsFeed = {
  hacks: Hack[];
  hacksIncomplete: boolean;
  retryHacks: () => void;
  hacksLoading: boolean;
  submissions: Submission[];
  systemJudging: readonly Submission[];
  newSubmissionsCount: number;
  localStandings: Map<string, number> | undefined;
  globalStandings: Standings | undefined;
  isLoading: boolean;
  loadingProgress: number;
  loadingStage: string;
  isPaused: boolean;
  isContestFinished: boolean;
  officialPhase?: Contest['phase'];
  isUpdateStale: boolean;
};

export const useLiveStandingsFeed = ({
  contestId,
  contestType,
  userHandles,
  isContestReady,
  contestError,
  setContestInfo,
}: LiveStandingsFeedOptions): LiveStandingsFeed => {
  const hackSourceKey = JSON.stringify([contestId, userHandles]);
  const [hackSource, setHackSource] = useState(hackSourceKey);
  const [hacks, setHacks] = useState<Hack[]>([]);
  const [hacksLoaded, setHacksLoaded] = useState(false);
  if (hackSource !== hackSourceKey) {
    setHackSource(hackSourceKey);
    setHacks([]);
    setHacksLoaded(false);
  }
  const [remoteHacksIncomplete, setRemoteHacksIncomplete] = useState(true);
  const hackVersions = useRef({ clock: 0, byId: new Map<number, number>(), replacement: 0 });
  const receiveHacks = useCallback((incoming: Hack[], replace = false, started?: number) => {
    const versions = hackVersions.current;
    if (started !== undefined && versions.replacement > started) return;
    const eligible = started === undefined
      ? incoming
      : incoming.filter((hack) => (versions.byId.get(hack.id) ?? 0) <= started);
    versions.clock += 1;
    if (replace) {
      versions.replacement = versions.clock;
      versions.byId.clear();
    }
    eligible.forEach((hack) => versions.byId.set(hack.id, versions.clock));
    setHacks((previous) => mergeHacks(replace ? [] : previous, eligible));
  }, []);
  useEffect(() => {
    hackVersions.current = { clock: 0, byId: new Map(), replacement: 0 };
  }, [hackSourceKey]);

  const lastHackFetch = useRef({ key: '', time: 0 });
  const finishedHackRetrySince = useRef<number | undefined>(undefined);
  const [judgingQueue, setJudgingQueue] = useState<{ key: string; entries: readonly Submission[] }>();
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [newSubmissionsCount, setNewSubmissionsCount] = useState(0);
  const [localStandings, setLocalStandings] = useState<Map<string, number>>();
  const [globalStandings, setGlobalStandings] = useState<Standings>();
  const [delay, setDelay] = useState(LIVE_POLLING.initialDelayMilliseconds);
  const [isPaused, setIsPaused] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(LOADING_PROGRESS.initial);
  const [loadingStage, setLoadingStage] = useState('Preparing live standings...');
  const [officialPhase, setOfficialPhase] = useState<Contest['phase']>();
  const [isContestFinished, setIsContestFinished] = useState(false);
  const [isUpdateStale, setIsUpdateStale] = useState(false);
  const hasLoadedInitialData = useRef(false);
  const activeRequest = useRef<AbortController | undefined>(undefined);
  const loadingCompletionTimer = useRef<number | undefined>(undefined);
  const submissionsRef = useRef<Submission[]>([]);
  const streamedSubmissionsRef = useRef<Submission[]>([]);
  const useLiveBackend = liveSseGateway.enabled();

  const applyProjection = useCallback((
    officialStandings: Standings,
    remoteSubmissions: Submission[],
    updateContestInfo = false,
    authoritative = false,
  ) => {
    const projection = projectLiveUpdate(
      officialStandings,
      remoteSubmissions,
      submissionsRef.current,
      userHandles,
      authoritative,
    );
    submissionsRef.current = projection.submissions;
    setJudgingQueue((previous) => ({
      key: hackSourceKey,
      entries: collectSystemJudging(
        previous?.key === hackSourceKey ? previous.entries : [],
        projection.submissions,
        officialStandings.contest.phase,
        officialStandings.contest.durationSeconds,
      ),
    }));
    setNewSubmissionsCount(projection.newSubmissionCount);
    setSubmissions(projection.submissions);
    setGlobalStandings(projection.standings);
    setLocalStandings(projection.localStandings);
    setOfficialPhase(officialStandings.contest.phase);
    setIsContestFinished(projection.isFinished);
    setIsUpdateStale(false);
    if (updateContestInfo) setContestInfo(projection.standings.contest);
  }, [hackSourceKey, setContestInfo, userHandles]);

  const completeInitialLoad = useCallback(() => {
    if (hasLoadedInitialData.current) return;
    hasLoadedInitialData.current = true;
    setLoadingProgress(LOADING_PROGRESS.complete);
    loadingCompletionTimer.current = window.setTimeout(() => {
      loadingCompletionTimer.current = undefined;
      setIsLoading(false);
    }, LOADING_PROGRESS.completionDelayMilliseconds);
  }, []);

  const fetchSubmissions = async () => {
    if (!contestId) return;
    const isInitialLoad = !hasLoadedInitialData.current;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;

    try {
      if (isInitialLoad) setLoadingStage('Loading contest data...');
      const submissionsRequest = codeforcesLiveContestGateway.getSubmissions(
        contestId,
        userHandles,
        controller.signal,
      ).then((result) => {
        if (isInitialLoad) {
          setLoadingProgress((current) => Math.max(current, LOADING_PROGRESS.submissionsLoaded));
          setLoadingStage('Preparing live standings...');
        }
        return result;
      });
      const standingsRequest = codeforcesLiveContestGateway.getStandings(
        contestId,
        controller.signal,
      ).then((result) => {
        if (isInitialLoad) {
          setLoadingProgress((current) => Math.max(current, LOADING_PROGRESS.standingsLoaded));
          setLoadingStage('Loading live submissions...');
        }
        return result;
      });
      const [officialStandings, remoteSubmissions] = await Promise.all([
        standingsRequest,
        submissionsRequest,
      ]);
      if (controller.signal.aborted) return;
      applyProjection(officialStandings, remoteSubmissions, true);
      if (isInitialLoad) completeInitialLoad();
    } catch {
      if (controller.signal.aborted) return;
      if (isInitialLoad) {
        track({ kind: 'loading_failed', mode: 'live' });
        setLoadingStage('Unable to load contest data');
      }
      else setIsUpdateStale(true);
    }
  };

  useEffect(() => {
    if (!isLoading) return undefined;
    const progressTimer = window.setInterval(() => {
      setLoadingProgress((current) => {
        if (current >= LOADING_PROGRESS.estimatedMaximum) return current;
        const increment = current < LOADING_PROGRESS.submissionsLoaded
          ? LOADING_PROGRESS.fastIncrement
          : LOADING_PROGRESS.slowIncrement;
        return Math.min(LOADING_PROGRESS.estimatedMaximum, current + increment);
      });
    }, LOADING_PROGRESS.tickMilliseconds);
    return () => window.clearInterval(progressTimer);
  }, [isLoading]);

  useEffect(() => {
    if (useLiveBackend) return undefined;
    const timer = window.setTimeout(() => {
      setDelay(LIVE_POLLING.refreshDelayMilliseconds);
    }, LIVE_POLLING.refreshDelayMilliseconds);
    return () => window.clearTimeout(timer);
  }, [useLiveBackend]);

  useEffect(() => () => {
    activeRequest.current?.abort();
    if (loadingCompletionTimer.current !== undefined) {
      window.clearTimeout(loadingCompletionTimer.current);
      loadingCompletionTimer.current = undefined;
    }
  }, [contestId]);

  useEffect(() => {
    if ((!isContestReady && contestError === undefined) || !useLiveBackend || !contestId || userHandles.length === 0 || !contestType) {
      return undefined;
    }
    const controller = new AbortController();
    let source: { close(): void } | undefined;
    streamedSubmissionsRef.current = [];

    const applySnapshot = (snapshot: LiveSnapshot) => {
      receiveHacks(snapshot.hacks || [], snapshot.hacksReplace === true);
      setHacksLoaded(snapshot.hacksIncomplete !== undefined);
      setRemoteHacksIncomplete(snapshot.hacksIncomplete ?? true);
      const snapshotSubmissions = snapshot.submissions;
      streamedSubmissionsRef.current = snapshotSubmissions;
      applyProjection(snapshot.standings, snapshotSubmissions, true, true);
      setIsUpdateStale(snapshot.health?.state === 'stale');
      if (snapshot.health?.state === 'finished') setIsContestFinished(true);
      completeInitialLoad();
    };
    const applyPatch = (patch: LivePatch) => {
      receiveHacks(patch.hackUpserts || []);
      setHacksLoaded(patch.hacksIncomplete !== undefined);
      setRemoteHacksIncomplete(patch.hacksIncomplete ?? true);
      const current = new Map(streamedSubmissionsRef.current.map((submission) => [submission.id, submission]));
      patch.submissionUpserts.forEach((submission) => current.set(submission.id, submission));
      streamedSubmissionsRef.current = [...current.values()];
      applyProjection(patch.standings, streamedSubmissionsRef.current, true, true);
      completeInitialLoad();
    };
    const handleState = (state: string, contest?: LiveSnapshot['contest']) => {
      if (contest) {
        setOfficialPhase(contest.phase);
        setContestInfo(contest);
      }
      if (state === 'stale') setIsUpdateStale(true);
      if (state === 'finished') setIsContestFinished(true);
    };
    const connect = async () => {
      try {
        setLoadingStage('Connecting to live backend...');
        await liveSseGateway.activate(contestId, controller.signal);
        if (controller.signal.aborted) return;
        source = liveSseGateway.connect(
          contestId,
          userHandles,
          applySnapshot,
          applyPatch,
          handleState,
          () => {
            if (!hasLoadedInitialData.current) track({ kind: 'loading_failed', mode: 'live' });
            setIsUpdateStale(true);
          },
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          if (!hasLoadedInitialData.current) track({ kind: 'loading_failed', mode: 'live' });
          setLoadingStage(error instanceof Error ? error.message : 'Unable to connect to live backend');
          setIsUpdateStale(true);
        }
      }
    };

    connect();
    return () => {
      controller.abort();
      source?.close();
    };
  }, [
    applyProjection,
    receiveHacks,
    isContestReady,
    contestError,
    completeInitialLoad,
    contestId,
    contestType,
    setContestInfo,
    useLiveBackend,
    userHandles,
  ]);

  const retryRequest = useRef<AbortController | undefined>(undefined);
  const [manualCoverage, setManualCoverage] = useState<{ key: string; board: Standings }>();
  const [retryingKey, setRetryingKey] = useState<string>();
  useEffect(() => () => {
    retryRequest.current?.abort();
    retryRequest.current = undefined;
  }, [hackSourceKey]);

  const corroborated = manualCoverage?.key === hackSourceKey && manualCoverage.board === globalStandings;
  const hacksIncomplete = globalStandings?.contest.type === 'CF'
    && ((useLiveBackend && remoteHacksIncomplete && !corroborated)
      || hackCoverageIncomplete(globalStandings, hacks, hacksLoaded));
  const retryHacks = async () => {
    if (!contestId || retryRequest.current) return;
    const controller = new AbortController();
    retryRequest.current = controller;
    const started = hackVersions.current.clock;
    setRetryingKey(hackSourceKey);
    try {
      const [official, incoming] = await Promise.all([
        codeforcesLiveContestGateway.getStandings(contestId, controller.signal),
        codeforcesLiveContestGateway.getHacks(contestId, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      receiveHacks(incoming.filter((hack) => selectsHack(hack, userHandles)), false, started);
      setHacksLoaded(true);
      if (globalStandings && !hackCoverageIncomplete(official, incoming, true)) {
        setManualCoverage({ key: hackSourceKey, board: globalStandings });
      }

    } catch {
      // The incomplete indicator remains available for a subsequent retry.
    } finally {
      if (retryRequest.current === controller) {
        retryRequest.current = undefined;
        setRetryingKey(undefined);
      }
    }
  };

  useEffect(() => { finishedHackRetrySince.current = undefined; }, [hackSourceKey]);

  useEffect(() => {
    if (useLiveBackend || !contestId || !isContestReady || globalStandings?.contest.type !== 'CF' || (isContestFinished && !hacksIncomplete)) return;
    const controller = new AbortController();
    if (isContestFinished && finishedHackRetrySince.current === undefined) finishedHackRetrySince.current = Date.now();
    const load = async () => {
      if (finishedHackRetrySince.current !== undefined && Date.now() - finishedHackRetrySince.current >= 600_000) return;
      if (lastHackFetch.current.key === hackSourceKey && Date.now() - lastHackFetch.current.time < 30_000) return;
      lastHackFetch.current = { key: hackSourceKey, time: Date.now() };
      const finalData = isContestFinished ? Promise.all([
        codeforcesLiveContestGateway.getStandings(contestId, controller.signal),
        codeforcesLiveContestGateway.getSubmissions(contestId, userHandles, controller.signal),
      ]).then(([official, remote]) => {
        if (!controller.signal.aborted) applyProjection(official, remote, true);
      }).catch(() => {}) : Promise.resolve();
      try {
        const incoming = await codeforcesLiveContestGateway.getHacks(contestId, controller.signal);
        if (controller.signal.aborted) return;
        receiveHacks(incoming.filter((hack) => selectsHack(hack, userHandles)));
        setHacksLoaded(true);
      } catch {
        if (!controller.signal.aborted) setHacksLoaded(false);
      }
      await finalData;
    };
    // Do not restart the 30 second cadence when the phase changes.
    const timer = window.setInterval(load, 30_000);
    void load();
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [contestId, isContestReady, useLiveBackend, userHandles, isContestFinished,
    hackSourceKey, hacksIncomplete, applyProjection, receiveHacks, globalStandings?.contest.type]);

  const awaitingVerdicts = hasPendingContestJudging(submissions, globalStandings?.contest.durationSeconds || 0);
  useInterval(async () => {
    setIsPaused(true);
    if (contestId && userHandles.length > 0 && contestType) await fetchSubmissions();
    setIsPaused(false);
  }, useLiveBackend || isPaused || !isContestReady || (isContestFinished && !awaitingVerdicts && !isUpdateStale) ? null
    : isContestFinished ? 30_000 : delay);

  return {
    hacks,
    hacksIncomplete,
    retryHacks,
    hacksLoading: retryingKey === hackSourceKey,
    submissions,
    systemJudging: judgingQueue?.key === hackSourceKey ? judgingQueue.entries : [],
    newSubmissionsCount,
    localStandings,
    globalStandings,
    isLoading,
    loadingProgress,
    loadingStage: contestError ?? loadingStage,
    isPaused,
    isContestFinished,
    officialPhase,
    isUpdateStale,
  };
};
