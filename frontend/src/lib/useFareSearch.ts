import { useCallback, useEffect, useState } from 'react';
import {
  fareSource, searchAcrossMonths, searchOutboundAcrossMonths,
  type InboundQuery, type NearbyAirport, type OutboundQuery, type TripQuery,
} from '../api';
import type { HomeCity } from '../data/places';
import type { FareSet } from './results';

export interface SearchStatus {
  response: FareSet | null;
  loading: boolean;
  error: Error | null;
  retry(): void;
}

/** What either direction searches: one destination, or a trip from a set of airports. */
export type FareSearch =
  | { direction: 'inbound'; query: InboundQuery }
  | { direction: 'outbound'; origins: string[]; trip: TripQuery };

/** Re-runs the search whenever it changes; stale responses are dropped via AbortController. */
export function useFareSearch(search: FareSearch | null): SearchStatus {
  const [response, setResponse] = useState<FareSet | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = search ? JSON.stringify(search) : '';

  useEffect(() => {
    if (!search) {
      setResponse(null);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const request = search.direction === 'inbound'
      ? searchAcrossMonths(fareSource, search.query, controller.signal)
      : searchFromAirports(search.origins, search.trip, controller.signal);
    request
      .then(result => { setResponse(result); setLoading(false); })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setResponse(null);
        setError(reason instanceof Error ? reason : new Error(String(reason)));
        setLoading(false);
      });
    return () => controller.abort();
    // `key` captures every field of `search`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return { response, loading, error, retry };
}

/**
 * One outbound search per airport, joined. An airport whose search fails is left out,
 * so one small airport's hiccup doesn't hide the others; if every one fails, so does this.
 */
async function searchFromAirports(origins: string[], trip: TripQuery, signal: AbortSignal): Promise<FareSet> {
  const settled = await Promise.allSettled(origins.map(origin => {
    const query: OutboundQuery = { ...trip, origin };
    return searchOutboundAcrossMonths(fareSource, query, signal);
  }));
  const answered = settled.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []));
  if (!answered.length) {
    const failure = settled.find(result => result.status === 'rejected');
    throw failure?.reason ?? new Error('No airports to search from');
  }
  return {
    fares: answered.flatMap(response => response.fares),
    airports: Object.assign({}, ...answered.map(response => response.airports)),
    meta: { stale: answered.some(response => response.meta?.stale) },
  };
}

export interface NearbyStatus {
  /** Airports near home, nearest first; empty until loaded. */
  airports: NearbyAirport[];
  loading: boolean;
  failed: boolean;
}

/** How far around home the picker looks; airportsKm picks a circle inside it. */
export const NEARBY_SEARCH_KM = 400;

/** Airports around a home city, for an outbound search. Pass null to skip the lookup. */
export function useNearbyAirports(home: HomeCity | null): NearbyStatus {
  const [state, setState] = useState<NearbyStatus & { key: string }>(
    { airports: [], loading: false, failed: false, key: '' },
  );
  const key = home ? `${home.lat},${home.lon}` : '';

  useEffect(() => {
    if (!home) return;
    const controller = new AbortController();
    setState(prev => ({ ...prev, loading: true, failed: false }));
    fareSource.nearbyAirports(home.lat, home.lon, NEARBY_SEARCH_KM, controller.signal)
      .then(airports => setState({ airports, loading: false, failed: false, key }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ airports: [], loading: false, failed: true, key });
      });
    return () => controller.abort();
    // `key` captures the home's position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Until the new home's answer arrives, the old home's airports are not shown.
  const current = state.key === key;
  return {
    airports: current ? state.airports : [],
    loading: !!home && (state.loading || !current),
    failed: current && state.failed,
  };
}

/**
 * The airports an outbound search leaves from: those within `radiusKm` of home, and
 * always the nearest one, minus any the user left out.
 */
export function departureAirports(nearby: NearbyAirport[], radiusKm: number, off: string[]): NearbyAirport[] {
  return nearby
    .filter((airport, index) => (index === 0 || airport.km <= radiusKm) && !off.includes(airport.iata))
    .slice(0, MAX_DEPARTURES);
}

/** Each airport is a search of its own, so a big city's ring of airports is capped. */
export const MAX_DEPARTURES = 8;

/** Airports shown in the picker: the same circle, ticked or not. */
export function airportsInReach(nearby: NearbyAirport[], radiusKm: number): NearbyAirport[] {
  return nearby.filter((airport, index) => index === 0 || airport.km <= radiusKm);
}
