import type { PartyNameSource } from './party.ts';

export type Hack = {
  id: number;
  creationTimeSeconds: number;
  hacker: PartyNameSource;
  defender: PartyNameSource;
  problem: { index: string };
  verdict: string;
};

// Keep only public event metadata; never retain tests or judge protocols.
export const sanitizeHack = (hack: Hack): Hack => ({
  id: hack.id, creationTimeSeconds: hack.creationTimeSeconds,
  hacker: { members: hack.hacker.members.map(({ handle }) => ({ handle })),
    teamId: hack.hacker.teamId, teamName: hack.hacker.teamName, participantType: hack.hacker.participantType },
  defender: { members: hack.defender.members.map(({ handle }) => ({ handle })),
    teamId: hack.defender.teamId, teamName: hack.defender.teamName, participantType: hack.defender.participantType },
  problem: { index: hack.problem.index }, verdict: hack.verdict || 'TESTING',
});

export const mergeHacks = (previous: Hack[], incoming: Hack[]) =>
  [...new Map([...previous, ...incoming].map((hack) => [hack.id, sanitizeHack(hack)])).values()];

export const selectsParty = (party: PartyNameSource, handles: string[]) => {
  const selected = new Set(handles.map((handle) => handle.toLowerCase()));
  return selected.has(party.teamName?.toLowerCase() || '')
    || party.members.some(({ handle }) => selected.has(handle.toLowerCase()));
};
export const selectsHack = (hack: Hack, handles: string[]) =>
  selectsParty(hack.hacker, handles) || selectsParty(hack.defender, handles);

export const sameParty = (first: PartyNameSource, second: PartyNameSource) =>
  first.participantType === second.participantType && (first.teamId && second.teamId ? first.teamId === second.teamId : (
    Boolean(first.teamName && second.teamName && first.teamName.toLowerCase() === second.teamName.toLowerCase())
    || first.members.some((member) => second.members.some((other) => member.handle.toLowerCase() === other.handle.toLowerCase()))
  ));

export const hackPoints = (type: string, verdict: string) => type !== 'CF' ? 0
  : verdict === 'HACK_SUCCESSFUL' ? 100 : verdict === 'HACK_UNSUCCESSFUL' ? -50 : 0;

const partyKey = (party: PartyNameSource) => {
  const members = party.members.map(({ handle }) => handle.toLowerCase()).sort();
  const identity = party.teamId || (members.length ? members.join(';') : party.teamName?.toLowerCase());
  return JSON.stringify([party.participantType, identity]);
};

export const hackCoverageIncomplete = (standings: {
  contest: { phase: string };
  rows: Array<{ party: PartyNameSource; successfulHackCount: number; unsuccessfulHackCount: number }>;
}, hacks: Hack[], loaded: boolean) => {
  if (!loaded || standings.contest.phase !== 'FINISHED') return true;
  const totals = new Map<string, { wins: number; losses: number }>();
  for (const hack of mergeHacks([], hacks)) {
    if (hack.verdict === 'TESTING') return true;
    const key = partyKey(hack.hacker);
    const count = totals.get(key) ?? { wins: 0, losses: 0 };
    count.wins += Number(hack.verdict === 'HACK_SUCCESSFUL');
    count.losses += Number(hack.verdict === 'HACK_UNSUCCESSFUL');
    totals.set(key, count);
  }
  return standings.rows.some((row) => {
    const count = totals.get(partyKey(row.party));
    return (count?.wins ?? 0) !== (row.successfulHackCount || 0)
      || (count?.losses ?? 0) !== (row.unsuccessfulHackCount || 0);
  });
};
