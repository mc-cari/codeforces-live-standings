import type { Party, Standings, Submission } from '../../../shared/domain/contest.ts';
import getName from '../../../shared/domain/party.ts';
import { participantIdentity } from '../../../shared/domain/participantHandles.ts';
import { addMissingParticipantRows, observedWrongAttemptPenalty } from '../../../shared/domain/standings.ts';

export type LiveProjection = {
  standings: Standings;
  localStandings: Map<string, number>;
  submissions: Submission[];
  newSubmissionCount: number;
  isFinished: boolean;
};

const hasSelectedMember = (party: Party, selected: Set<string>) => (
  selected.has(participantIdentity(party.teamName || ''))
  || party.members.some((member) => selected.has(participantIdentity(member.handle)))
);

const calculateLocalStandings = (
  standings: Standings,
  handles: string[],
  authoritative: boolean,
) => {
  const positions = new Map(handles.map((handle) => [handle, handles.length]));
  let previousPoints = Number.NaN;
  let previousPenalty = Number.NaN;
  let previousPosition = 0;
  let previousRank = -1;
  const positioned = new Set<string>();

  standings.rows.forEach((row, index) => {
    const tied = authoritative
      ? row.rank > 0 && row.rank === previousRank
      : row.points === previousPoints && row.penalty === previousPenalty;
    const derivedPosition = tied ? previousPosition : index + 1;
    const position = authoritative && row.party.rank > 0 ? row.party.rank : derivedPosition;
    const name = getName(row.party);
    const identity = participantIdentity(name);
    if (!positioned.has(identity)) {
      positions.set(name, position);
      positioned.add(identity);
    }
    previousPoints = row.points;
    previousPenalty = row.penalty;
    previousPosition = position;
    previousRank = row.rank;
  });
  return positions;
};

export const projectLiveUpdate = (
  officialStandings: Standings,
  remoteSubmissions: Submission[],
  previousSubmissions: Submission[],
  selectedHandles: string[],
  authoritative = false,
): LiveProjection => {
  const selected = new Set(selectedHandles.map(participantIdentity));
  const selectedRemote = remoteSubmissions.filter((submission) => (
    hasSelectedMember(submission.author, selected)
  ));
  const penalty = !authoritative && officialStandings.contest.type === 'ICPC'
    ? observedWrongAttemptPenalty(officialStandings)
    : undefined;
  const filteredStandings: Standings = {
    ...officialStandings,
    ...(penalty !== undefined ? { icpcPenaltyRule: { minutes: penalty, source: 'observed' } } : {}),
    rows: officialStandings.rows.filter((row) => hasSelectedMember(row.party, selected)),
  };
  const retained = new Map(previousSubmissions.map((submission) => [submission.id, submission]));
  selectedRemote.forEach((submission) => retained.set(submission.id, submission));
