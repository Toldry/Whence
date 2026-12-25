import type {
  FareSource, InboundQuery, InboundResponse, NearbyAirport, OutboundQuery, OutboundResponse, PlaceSuggestion,
  TripQuery,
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
    nearbyAirports(lat: number, lon: number, radiusKm: number, signal?: AbortSignal): Promise<NearbyAirport[]> {
      const params = new URLSearchParams({ lat: String(lat), lon: String(lon), radius_km: String(radiusKm) });
      return getJson<NearbyAirport[]>(`${root}/api/airports/near?${params}`, signal);
    },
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

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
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
