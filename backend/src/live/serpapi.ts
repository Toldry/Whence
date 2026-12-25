import { UpstreamError } from '../types.ts';
import type { LiveClient, LiveOffer, LiveQuote, LiveTrip } from './types.ts';

export interface SerpApiOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

/** The parts of a Google Flights response (https://serpapi.com/google-flights-api) that Whence reads. */
interface SerpFlightLeg {
  airline?: string;
  departure_airport?: { id?: string; time?: string };
}
interface SerpItinerary {
  price?: number;
  total_duration?: number;
  flights?: SerpFlightLeg[];
}
export interface SerpFlightsResponse {
  error?: string;
  search_metadata?: { google_flights_url?: string };
  best_flights?: SerpItinerary[];
  other_flights?: SerpItinerary[];
}

/** SerpApi's message when Google Flights lists nothing for the route and day. */
const NO_RESULTS = /hasn.t returned any results/i;

/** Google Flights through SerpApi: one search per trip, cheapest economy fare for 1 adult. */
export class SerpApiClient implements LiveClient {
  private readonly options: Required<SerpApiOptions>;

  constructor(options: SerpApiOptions) {
    this.options = {
      baseUrl: 'https://serpapi.com/search.json', timeoutMs: 30_000, now: () => new Date(),
      fetchImpl: (input, init) => fetch(input, init), ...options,
    };
  }

  async quote(trip: LiveTrip, currency: string, signal?: AbortSignal): Promise<LiveQuote> {
    const params = new URLSearchParams({
      engine: 'google_flights',
      departure_id: trip.origin,
      arrival_id: trip.destination,
      outbound_date: trip.depart,
      // 1 = round trip, 2 = one way.
      type: trip.return ? '1' : '2',
      travel_class: '1',
      adults: '1',
      currency: currency.toUpperCase(),
      hl: 'en',
      api_key: this.options.apiKey,
    });
    if (trip.return) params.set('return_date', trip.return);
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    let response: Response;
    try {
      response = await this.options.fetchImpl(`${this.options.baseUrl}?${params}`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      throw new UpstreamError(`SerpApi request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const body = (await response.json().catch(() => ({}))) as SerpFlightsResponse;
    if (body.error && !NO_RESULTS.test(body.error)) {
      // The message can echo the request, so the key is cut out before it is logged.
      throw new UpstreamError(`SerpApi ${response.status}: ${body.error.replaceAll(this.options.apiKey, '***')}`);
    }
    if (!response.ok && !body.error) throw new UpstreamError(`SerpApi answered HTTP ${response.status}`);
    return parseQuote(trip, currency, body, this.options.now());
  }
}

/** Reads the cheapest itinerary overall and the cheapest nonstop out of a response. */
export function parseQuote(trip: LiveTrip, currency: string, body: SerpFlightsResponse, now: Date): LiveQuote {
  const offers = [...(body.best_flights ?? []), ...(body.other_flights ?? [])]
    .map(toOffer)
    .filter((offer): offer is LiveOffer => offer !== null)
    .sort((a, b) => a.price - b.price);
  return {
    ...trip,
    currency: currency.toUpperCase(),
    checked_at: now.toISOString(),
    cheapest: offers[0] ?? null,
    nonstop: offers.find((offer) => offer.transfers === 0) ?? null,
    link: body.search_metadata?.google_flights_url ?? null,
  };
}

function toOffer(itinerary: SerpItinerary): LiveOffer | null {
  if (typeof itinerary.price !== 'number' || !(itinerary.price > 0)) return null;
  const legs = itinerary.flights ?? [];
  const airlines = [...new Set(legs.map((leg) => leg.airline).filter((name): name is string => !!name))];
  return {
    price: itinerary.price,
    transfers: Math.max(0, legs.length - 1),
    airlines,
    duration_minutes: typeof itinerary.total_duration === 'number' ? itinerary.total_duration : null,
    departure_at: legs[0]?.departure_airport?.time ?? null,
  };
}
