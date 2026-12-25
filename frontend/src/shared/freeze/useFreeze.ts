import type { Hack } from '../domain/hacks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import type { ReplayStandings, ReplaySubmission } from '../../contexts/replay/domain/models';
import { nextPending, parseFreeze, projectVisible } from './projection';

export function useFreeze(standings: ReplayStandings | undefined, events: ReplaySubmission[], elapsed: number,
  finished: boolean, mode: 'live' | 'replay' = 'live', resetKey = '', judging = false, hacks: Hack[] = [], incomplete = false,
  readiness: {
    waitingForJudging?: boolean;
    canOverride?: boolean;
    unfreezeQuery?: { startTime: string; playbackSpeed: string; autoplay: string };
  } = {}) {
  const router = useRouter();
  const config = parseFreeze(router.query.freezeMinutes, router.query.freezeView, standings?.contest.durationSeconds || 0);
  const identity = `${standings?.contest.id}/${config.cutoff}/${resetKey}`;
  const [progress, setProgress] = useState({ identity, revealed: new Set<string>(), started: false, auto: false, forced: false, focused: '', focusedParticipant: '', announcement: '' });
  const current = useMemo(() => progress.identity === identity ? progress : {
    identity, revealed: new Set<string>(), started: false, auto: false, forced: false, focused: '', focusedParticipant: '', announcement: '',
  }, [progress, identity]);
  const active = config.cutoff !== undefined && elapsed >= config.cutoff && !config.unfrozen;
  const [lastBoardSeenBeforeFreeze, setLastBoardSeenBeforeFreeze] = useState<{
    identity: string; board?: ReplayStandings; activity?: { events: ReplaySubmission[]; hacks: Hack[] }; frozen: boolean;
  }>({ identity, frozen: active });
  const observed = lastBoardSeenBeforeFreeze.identity === identity ? lastBoardSeenBeforeFreeze : { identity, frozen: active };
  if (lastBoardSeenBeforeFreeze.identity !== identity || (mode === 'live' && !observed.frozen
    && (active || observed.board !== standings || observed.activity?.events !== events || observed.activity?.hacks !== hacks))) {
    setLastBoardSeenBeforeFreeze(active ? { ...observed, identity, frozen: true } : {
      identity, board: standings, activity: { events, hacks }, frozen: false,
    });
  }
  const baseline = mode === 'live' && active ? observed.board : undefined;
  const baselineActivity = baseline ? observed.activity : undefined;
  const projection = useMemo(() => standings && config.cutoff !== undefined
    ? projectVisible(standings, events, elapsed,
      active ? config.cutoff : undefined, current.revealed,
      !active && (mode === 'live' || elapsed >= standings.contest.durationSeconds), mode === 'live', hacks, baseline, baselineActivity)
    : undefined,
  [standings, events, elapsed, active, config.cutoff, current.revealed, mode, hacks, baseline, baselineActivity]);
  const finalReady = finished && !judging && !readiness.waitingForJudging;
  const ready = finalReady
    || (current.forced && Boolean(readiness.canOverride) && !judging);
  const complete = active && current.started && projection?.pending.size === 0
    && projection.pendingHacks.length === 0 && ready && !incomplete;
  const display = complete && standings ? projectVisible(standings, events, elapsed, undefined, undefined, true, false, hacks) : projection;
  const next = useCallback(() => {
    if (!projection || !ready || !active) return;
    const target = nextPending(projection);
    setProgress({ ...current, started: true, revealed: target ? new Set([...current.revealed, target.key]) : current.revealed,
      focused: target?.key || '', focusedParticipant: target?.name || '', announcement: target ? `Revealed ${target.name}, ${target.hack ? 'hack on' : 'problem'} ${target.problem}.` : incomplete ? '' : 'Reveal complete.' });
  }, [projection, ready, active, current, incomplete]);
  useEffect(() => {
    if (!current.auto || complete || !active || !ready || !projection || !nextPending(projection)) return;
    const timer = window.setTimeout(next, 1500);
    return () => window.clearTimeout(timer);
  }, [current.auto, complete, active, ready, next, projection]);
  return {
    ...config, active, revealed: current.revealed, projection: display, focused: active ? current.focused : '', focusedParticipant: active ? current.focusedParticipant : '', announcement: complete ? 'Reveal complete' : current.announcement,
    state: config.unfrozen ? 'unfrozen' : !active ? 'scheduled' : complete ? 'revealed' : current.started ? 'revealing' : 'frozen',
    auto: current.auto && !complete, finished: ready, next,
    provisional: current.forced && !finalReady,
    waitingForJudging: Boolean(readiness.waitingForJudging) && !current.forced,
    canOverride: active && Boolean(readiness.canOverride) && !ready,
    revealAnyway: () => setProgress({ ...current, forced: true, started: true, announcement: 'Revealing available results.' }),
    start: () => { if (ready) setProgress({ ...current, started: true }); },
    toggleAuto: () => setProgress({ ...current, auto: !current.auto }),
    unfreeze: () => router.replace({ pathname: router.pathname, query: { ...router.query, ...readiness.unfreezeQuery, freezeView: 'unfrozen' } }, undefined, { shallow: true }),
  };
}
