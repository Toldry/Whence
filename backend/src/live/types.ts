// Live prices: one Google Flights search (through SerpApi) per trip, on request.

/** One route and date to price live. Dates are the airport's local day, YYYY-MM-DD. */
export interface LiveTrip {
  origin: string;
  destination: string;
  depart: string;
  /** Null for one-way trips. */
  return: string | null;
}

/** The cheapest itinerary of one kind that a live search found. */
export interface LiveOffer {
  /** 1 adult, economy, in the quote's currency; the whole trip on round trips. */
  price: number;
  /** Stops on the way out. */
  transfers: number;
  airlines: string[];
  /** The way out, door to door at the airports. */
  duration_minutes: number | null;
  /** Local departure time as Google Flights gives it, e.g. "2026-12-31 13:08". */
  departure_at: string | null;
}

/** What one live search found, kept so later searches can reuse it. */
export interface LiveQuote extends LiveTrip {
  currency: string;
  /** When the search ran, ISO 8601 UTC. */
  checked_at: string;
  /** Null when Google Flights listed no flights. */
  cheapest: LiveOffer | null;
  /** The cheapest nonstop, or null when there is none. */
  nonstop: LiveOffer | null;
  /** The same search on Google Flights, for the traveller to open. */
  link: string | null;
}

/** Fetches one live quote. Implementations: SerpApiClient, and fakes in tests. */
export interface LiveClient {
  quote(trip: LiveTrip, currency: string, signal?: AbortSignal): Promise<LiveQuote>;
}

/** Where quotes and the monthly search count are kept (Workers KV, or memory in Node). */
export interface LiveStore {
  get(key: string): Promise<LiveQuote | null>;
  put(key: string, quote: LiveQuote): Promise<void>;
  /** Searches spent in a month (YYYY-MM). */
  usage(month: string): Promise<number>;
  /** Adds to a month's count and returns the new total. */
  addUsage(month: string, count: number): Promise<number>;
}

/** One trip's answer from /api/live/lookup or /api/live/check. */
export interface LiveResult {
  trip: LiveTrip;
  /** The newest quote known for the trip, or null. */
  quote: LiveQuote | null;
  /** fresh: searched just now. stored: an earlier search, reused at no cost. none: nothing known. */
  source: 'fresh' | 'stored' | 'none';
  /** Why a check did not search: the month's budget ran out, or the search failed. */
  error?: 'budget' | 'upstream';
}
