import { sanitizeHack, type Hack } from '@/src/shared/domain/hacks';
import { createHash, randomBytes } from 'crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { Agent, fetch as undiciFetch } from 'undici';
import getName from '@/src/shared/domain/party';
import {
  selectParticipantHandles,
  type ParticipantSelection,
} from '@/src/contexts/contest-setup/domain/participantSelection';
import type {
  CodeforcesApiResponse,
  CodeforcesContestDto,
  CodeforcesStandingsDto,
  CodeforcesSubmissionDto,
} from '../contracts';
import ExpiringCache from './expiringCache';
import RequestCoordinator, { CodeforcesRequestFailure, RequestQueueCapacityError, codeforcesErrorContext } from './requestCoordinator';
import { getResponseCacheDuration, isSuccessfulCodeforcesResponse } from './responseCachePolicy';

const DEFAULT_CODEFORCES_API_URL = 'https://codeforces.com/api/';
const configuredCodeforcesApiUrl = process.env.CF_API_BASE_URL;
const CODEFORCES_API_URL = (() => {
  if (!configuredCodeforcesApiUrl) return DEFAULT_CODEFORCES_API_URL;
  const parsedUrl = new URL(configuredCodeforcesApiUrl);
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('CF_API_BASE_URL must use HTTPS');
  }
  return configuredCodeforcesApiUrl;
})();
const DEFAULT_CODEFORCES_REQUEST_TIMEOUT_MILLISECONDS = 290 * 1000;
const configuredRequestTimeout = Number(process.env.CF_REQUEST_TIMEOUT_MS);
const CODEFORCES_REQUEST_TIMEOUT_MILLISECONDS = Number.isFinite(configuredRequestTimeout)
  && configuredRequestTimeout > 0
  ? configuredRequestTimeout
  : DEFAULT_CODEFORCES_REQUEST_TIMEOUT_MILLISECONDS;

const allowedParameters: Record<string, Set<string>> = {
  'contest.list': new Set(['gym']),
  'contest.info': new Set(['contestId']),
  'contest.standings': new Set(['contestId']),
  'contest.hacks': new Set(['contestId']),
  'contest.status': new Set(['contestId', 'handles', 'participantTypes']),
  'participant.import': new Set(['contestId', 'count', 'selection']),
  'user.info': new Set(['handles']),
};

const anonymousMethods = new Set(['contest.list', 'contest.standings', 'contest.hacks']);
const freshConnectionMethods = new Set(['contest.standings', 'contest.status']);

type CachedResponse = { body: string; status: number };

const responseCache = new ExpiringCache<CachedResponse>(Date.now, {
  maximumWeight: 100 * 1024 * 1024,
  getWeight: (response) => Buffer.byteLength(response.body, 'utf8'),
});
const requestCoordinator = new RequestCoordinator();

const cacheDuration = (method: string): number => {
  if (method === 'contest.hacks') return 30 * 1000;
  if (method === 'user.info') return 60 * 60 * 1000;
  if (method === 'contest.standings') return 10 * 1000;
  if (method === 'contest.list') return 5 * 60 * 1000;
  return 2 * 1000;
};

const getSingleQueryValue = (value: string | string[] | undefined): string | undefined => {
  if (Array.isArray(value)) return undefined;
  return value;
};

const toCodeforcesQuery = (parameters: URLSearchParams): string => (
  parameters.toString().replace(/%3B/gi, ';')
);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null
);

const parseCodeforcesResponse = <Result>(body: string): CodeforcesApiResponse<Result> => {
  const parsed: unknown = JSON.parse(body);
  if (!isRecord(parsed)
    || (parsed.status !== 'OK' && parsed.status !== 'FAILED')
    || (parsed.status === 'OK' && parsed.result === undefined)) {
    throw new Error('Invalid response from Codeforces');
  }
  return parsed as CodeforcesApiResponse<Result>;
};

export const createServerSignature = (method: string, parameters: URLSearchParams): string => {
  const apiKey = process.env.CF_API_KEY;
  const apiSecret = process.env.CF_API_SECRET;

  if (!apiKey || !apiSecret) throw new Error('Codeforces API credentials are not configured');

  parameters.set('apiKey', apiKey);
  parameters.set('time', Math.floor(Date.now() / 1000).toString());
  parameters.sort();

  const randomPrefix = randomBytes(3).toString('hex');
  const signatureSource = `${randomPrefix}/${method}?${toCodeforcesQuery(parameters)}#${apiSecret}`;
  const digest = createHash('sha512').update(signatureSource).digest('hex');
  return `${randomPrefix}${digest}`;
};

const filterSubmissions = (
  body: string,
  handles: string | null,
  participantTypes: string | null,
): string => {
  if (!handles && !participantTypes) return body;

  const selectedHandles = handles ? new Set(handles.split(';').map((handle) => handle.toLowerCase())) : null;
  const selectedParticipantTypes = participantTypes ? new Set(participantTypes.split(',')) : null;
  const response = parseCodeforcesResponse<CodeforcesSubmissionDto[]>(body);
  if (!Array.isArray(response.result)) return body;

  return JSON.stringify({
    ...response,
    result: response.result.filter((submission) => (
      (!selectedHandles
        || selectedHandles.has(submission.author.teamName?.toLowerCase() || '')
        || submission.author.members.some((member) => selectedHandles.has(member.handle.toLowerCase())))
      && (!selectedParticipantTypes
        || selectedParticipantTypes.has(submission.author.participantType))
    )),
  });
};

const fetchCodeforces = async (method: string, parameters: URLSearchParams) => {
  let query = toCodeforcesQuery(parameters);
  if (!anonymousMethods.has(method)) {
    const apiSignature = createServerSignature(method, parameters);
    query = `${toCodeforcesQuery(parameters)}&apiSig=${apiSignature}`;
  }

  const url = `${CODEFORCES_API_URL}${method}?${query}`;
  const signal = AbortSignal.timeout(CODEFORCES_REQUEST_TIMEOUT_MILLISECONDS);
  if (!freshConnectionMethods.has(method)) {
    const response = await fetch(url, { signal, redirect: 'error' });
    return { body: await response.text(), status: response.status };
  }

  const dispatcher = new Agent({ connections: 1, pipelining: 0 });
  try {
    const response = await undiciFetch(url, { dispatcher, signal, redirect: 'error' });
    return { body: await response.text(), status: response.status };
  } finally {
    await dispatcher.close();
  }
};

const getCodeforcesResponse = async (method: string, parameters: URLSearchParams) => {
  const cacheKey = `${method}?${toCodeforcesQuery(parameters)}`;
  const cachedResponse = responseCache.get(cacheKey);
  if (cachedResponse) return cachedResponse;

  return requestCoordinator.run(cacheKey, async () => {
    const response = await fetchCodeforces(method, new URLSearchParams(parameters));
    if (method === 'contest.hacks' && isSuccessfulCodeforcesResponse(response)) {
      const payload = parseCodeforcesResponse<Hack[]>(response.body);
      response.body = JSON.stringify({ ...payload, result: payload.result?.map(sanitizeHack) });
    }
    const duration = getResponseCacheDuration(cacheDuration(method), response);
    if (duration !== undefined) responseCache.set(cacheKey, response, duration);
    return response;
  });
};

export const codeforcesApiHandler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ status: 'FAILED', comment: 'Method not allowed' });
    return;
  }

  const method = getSingleQueryValue(req.query.method);
  if (!method || !allowedParameters[method]) {
    res.status(400).json({ status: 'FAILED', comment: 'Unsupported Codeforces API method' });
    return;
  }
  const parameters = new URLSearchParams();
  allowedParameters[method].forEach((parameter) => {
    const value = getSingleQueryValue(req.query[parameter]);
    if (value) parameters.set(parameter, value);
  });

  if (!parameters.get('contestId')
    && ((method.startsWith('contest.') && method !== 'contest.list')
      || method === 'participant.import')) {
    res.status(400).json({ status: 'FAILED', comment: 'contestId is required' });
    return;
  }
  if (method === 'user.info' && !parameters.get('handles')) {
    res.status(400).json({ status: 'FAILED', comment: 'handles is required' });
    return;
  }
  if (method === 'contest.status' && !parameters.get('handles') && !parameters.get('participantTypes')) {
    res.status(400).json({ status: 'FAILED', comment: 'handles or participantTypes is required' });
    return;
  }

  try {
    if (method === 'participant.import') {
      const count = Number(parameters.get('count'));
      const selection = parameters.get('selection');
      if (!Number.isSafeInteger(count) || count <= 0) {
        res.status(400).json({ status: 'FAILED', comment: 'count must be a positive integer' });
        return;
      }
      if (selection !== 'top' && selection !== 'random') {
        res.status(400).json({ status: 'FAILED', comment: 'selection must be top or random' });
        return;
      }

      const standingsParameters = new URLSearchParams({
        contestId: parameters.get('contestId') as string,
      });
      const { body, status } = await getCodeforcesResponse('contest.standings', standingsParameters);
      if (status !== 200) {
        res.status(status).send(body);
        return;
      }

      const standingsResponse = parseCodeforcesResponse<CodeforcesStandingsDto>(body);
      const participantRows = standingsResponse.result?.rows.map(({ party }) => ({
        party: {
          members: party.members.map(({ handle }) => ({ handle })),
          participantType: party.participantType,
          teamName: party.teamName,
        },
      })) || [];
      const handles = selectParticipantHandles(
        participantRows,
        count,
        selection as ParticipantSelection,
        getName,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ status: 'OK', result: handles });
      return;
    }

    if (method === 'contest.info') {
      const contestId = Number(parameters.get('contestId'));
      const listParameters = new URLSearchParams({ gym: String(contestId >= 100_000) });
      const { body, status } = await getCodeforcesResponse('contest.list', listParameters);
      if (status !== 200) {
        res.status(status).send(body);
        return;
      }
      const listResponse = parseCodeforcesResponse<CodeforcesContestDto[]>(body);
      const contest = listResponse.result?.find((candidate) => candidate.id === contestId);
      res.setHeader('Cache-Control', 'no-store');
      if (!contest) {
        res.status(404).json({ status: 'FAILED', comment: 'Contest not found' });
        return;
      }
      res.status(200).json({ status: 'OK', result: contest });
      return;
    }

    const handles = method === 'contest.status' ? parameters.get('handles') : null;
    const participantTypes = method === 'contest.status' ? parameters.get('participantTypes') : null;
    if (method === 'contest.status') {
      parameters.delete('handles');
      parameters.delete('participantTypes');
    }
    const { body, status } = await getCodeforcesResponse(method, parameters);

    if (method === 'contest.list' && isSuccessfulCodeforcesResponse({ body, status })) {
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.status(status).send(
      method === 'contest.status' ? filterSubmissions(body, handles, participantTypes) : body,
    );
  } catch (error) {
    if (error instanceof RequestQueueCapacityError) {
      res.status(503).json({ status: 'FAILED', comment: 'Codeforces request capacity is temporarily full' });
      return;
    }
    if (!(error instanceof CodeforcesRequestFailure)) {
      console.error('Codeforces API handler failed.', { method, ...codeforcesErrorContext(error) });
    }
    res.status(502).json({ status: 'FAILED', comment: 'Unable to contact Codeforces' });
  }
};
