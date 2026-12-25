import type {
  FareSource, LiveResult, LiveSource, LiveStatus, LiveTrip, InboundQuery, InboundResponse, OutboundQuery, OutboundResponse, PlaceSuggestion, TripQuery,
} from './types';

/** Calls GET {baseUrl}/api/inbound and /api/outbound as described in the API contract. */
export function createHttpFareSource(baseUrl: string): FareSource {
  const root = baseUrl.replace(/\/+$/, '');
  return {
    searchInbound(query: InboundQuery, signal?: AbortSignal): Promise<InboundResponse> {
      const params = tripParams(query);
      params.set('destination', query.destination);
      return getJson<InboundResponse>(`${root}/api/inbound?${params}`, signal);
    },
    searchOutbound(query: OutboundQuery, signal?: AbortSignal): Promise<OutboundResponse> {
      const params = tripParams(query);
      params.set('origin', query.origin);
      return getJson<OutboundResponse>(`${root}/api/outbound?${params}`, signal);
    },
    searchPlaces(text: string, signal?: AbortSignal): Promise<PlaceSuggestion[]> {
      return getJson<PlaceSuggestion[]>(`${root}/api/places?${new URLSearchParams({ q: text })}`, signal);
    },
  };
}

/** The header a live check carries its passphrase in (see backend/src/routes.ts). */
export const LIVE_KEY_HEADER = 'X-Whence-Live-Key';

/** A live check refused because the passphrase is wrong (HTTP 401). */
export class BadPassphraseError extends Error {
  override name = 'BadPassphraseError';
}

/** Calls /api/live/status, /lookup and /check. */
export function createHttpLiveSource(baseUrl: string): LiveSource {
  const root = baseUrl.replace(/\/+$/, '');
  const post = <T>(path: string, trips: LiveTrip[], headers: Record<string, string>, signal?: AbortSignal) =>
    getJson<T>(`${root}${path}`, signal, {
      method: 'POST', body: JSON.stringify({ trips }), headers: { 'Content-Type': 'application/json', ...headers },
    });
  return {
    status: signal => getJson<LiveStatus>(`${root}/api/live/status`, signal),
    lookup: async (trips, signal) => (await post<{ results: LiveResult[] }>('/api/live/lookup', trips, {}, signal)).results,
    check: (trips, passphrase, signal) =>
      post<{ results: LiveResult[]; status: LiveStatus }>('/api/live/check', trips, { [LIVE_KEY_HEADER]: passphrase }, signal),
  };
}

/** The trip shape and dates, which both directions send the same way. */
function tripParams(query: TripQuery): URLSearchParams {
  const params = new URLSearchParams({ trip: query.trip, date_mode: query.dateMode });
  if (query.dateMode === 'flex') {
    params.set('month', query.month);
    params.set('flex_kind', query.flexKind);
    if (query.flexKind === 'custom') params.set('length', String(query.length));
    if (query.departFrom) params.set('depart_from', query.departFrom);
    if (query.departTo) params.set('depart_to', query.departTo);
  } else {
    params.set('depart', query.depart);
    if (query.trip === 'round') params.set('return', query.returnDate);
  }
  return params;
}

async function getJson<T>(url: string, signal?: AbortSignal, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal });
  if (response.status === 401) throw new BadPassphraseError('The live-price passphrase is wrong.');
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      if (body?.error?.message) message = body.error.message;
    } catch {
      /* body was not JSON */
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}
