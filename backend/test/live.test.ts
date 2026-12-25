import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, loadConfig } from '../src/config.ts';
import { LIVE_KEY_HEADER, handleRequest } from '../src/routes.ts';
import { parseQuote, SerpApiClient } from '../src/live/serpapi.ts';
import { LiveService, liveKey } from '../src/live/service.ts';
import { KvLiveStore, MemoryLiveStore } from '../src/live/store.ts';
import type { LiveClient, LiveQuote, LiveTrip } from '../src/live/types.ts';

const trip: LiveTrip = { origin: 'GUA', destination: 'JFK', depart: '2026-12-31', return: null };
const sample = {
  search_metadata: { google_flights_url: 'https://www.google.com/travel/flights?q=x' },
  best_flights: [
    { price: 322, total_duration: 275, flights: [{ airline: 'Avianca', departure_airport: { id: 'GUA', time: '2026-12-31 18:50' } }] },
  ],
  other_flights: [
    { price: 274, total_duration: 591, flights: [
      { airline: 'American', departure_airport: { id: 'GUA', time: '2026-12-31 13:08' } },
      { airline: 'American', departure_airport: { id: 'DFW', time: '2026-12-31 18:00' } },
    ] },
    { total_duration: 100, flights: [] },
  ],
};

/** A client that counts its searches and answers with `sample`. */
function fakeClient(fail = false): LiveClient & { calls: LiveTrip[] } {
  const calls: LiveTrip[] = [];
  return {
    calls,
    async quote(t: LiveTrip, currency: string): Promise<LiveQuote> {
      calls.push(t);
      if (fail) throw new Error('boom');
      return parseQuote(t, currency, sample, new Date('2026-12-25T12:00:00Z'));
    },
  };
}

const options = { monthlyCap: 3, maxPerCheck: 5, freshHours: 6, passphrase: 'open sesame', currency: 'EUR' };
const at = (iso: string) => () => new Date(iso);

test('parseQuote keeps the cheapest itinerary and the cheapest nonstop', () => {
  const quote = parseQuote(trip, 'eur', sample, new Date('2026-12-25T12:00:00Z'));
  assert.equal(quote.currency, 'EUR');
  assert.equal(quote.cheapest?.price, 274);
  assert.equal(quote.cheapest?.transfers, 1);
  assert.deepEqual(quote.cheapest?.airlines, ['American']);
  assert.equal(quote.nonstop?.price, 322);
  assert.equal(quote.nonstop?.departure_at, '2026-12-31 18:50');
  assert.equal(quote.link, 'https://www.google.com/travel/flights?q=x');
});

test('the SerpApi client asks for one adult in economy and keeps the key out of errors', async () => {
  let asked = '';
  const client = new SerpApiClient({
    apiKey: 'secret-key',
    fetchImpl: async (input) => {
      asked = String(input);
      return Response.json({ error: 'Invalid API key: secret-key' }, { status: 401 });
    },
  });
  await assert.rejects(client.quote({ ...trip, return: '2027-01-05' }, 'EUR'), (error: Error) => {
    assert.doesNotMatch(error.message, /secret-key/);
    return true;
  });
  const params = new URL(asked).searchParams;
  assert.equal(params.get('engine'), 'google_flights');
  assert.equal(params.get('type'), '1');
  assert.equal(params.get('return_date'), '2027-01-05');
  assert.equal(params.get('adults'), '1');
});

test('"no results" from Google Flights is a quote with no offers, not an error', async () => {
  const client = new SerpApiClient({
    apiKey: 'k', fetchImpl: async () => Response.json({ error: "Google Flights hasn't returned any results for this query." }),
  });
  const quote = await client.quote(trip, 'EUR');
  assert.equal(quote.cheapest, null);
});

test('a check searches once, stores the quote, and reuses it while fresh', async () => {
  const client = fakeClient();
  const store = new MemoryLiveStore();
  const live = new LiveService(client, store, { ...options, now: at('2026-12-25T12:00:00Z') });
  const first = await live.check([trip], 'open sesame');
  assert.equal(first.results[0].source, 'fresh');
  assert.equal(first.status.used, 1);
  const again = await live.check([trip], 'open sesame');
  assert.equal(again.results[0].source, 'stored');
  assert.equal(client.calls.length, 1);
  assert.equal(again.status.used, 1);
  // Anyone can read stored quotes for free.
  const [looked] = await live.lookup([trip, { ...trip, destination: 'EWR' }]);
  assert.equal(looked.quote?.cheapest?.price, 274);
  assert.equal((await live.lookup([{ ...trip, destination: 'EWR' }]))[0].source, 'none');
});

test('an old stored quote is searched again', async () => {
  const client = fakeClient();
  const store = new MemoryLiveStore();
  await store.put(liveKey(trip, 'EUR'), { ...parseQuote(trip, 'EUR', sample, new Date('2026-12-24T00:00:00Z')) });
  const live = new LiveService(client, store, { ...options, now: at('2026-12-25T12:00:00Z') });
  const { results } = await live.check([trip], 'open sesame');
  assert.equal(results[0].source, 'fresh');
  assert.equal(client.calls.length, 1);
});

test('the monthly cap stops searching and says so', async () => {
  const client = fakeClient();
  const store = new MemoryLiveStore();
  const live = new LiveService(client, store, { ...options, now: at('2026-12-25T12:00:00Z') });
  const trips = ['JFK', 'EWR', 'LGA', 'BOS'].map((destination) => ({ ...trip, destination }));
  const { results, status } = await live.check(trips, 'open sesame');
  assert.deepEqual(results.map((r) => r.error ?? r.source), ['fresh', 'fresh', 'fresh', 'budget']);
  assert.equal(client.calls.length, 3);
  assert.equal(status.remaining, 0);
  // A new month starts from zero.
  const january = new LiveService(client, store, { ...options, now: at('2027-01-01T00:00:00Z') });
  assert.equal((await january.status()).used, 0);
});

test('a failed search is counted but reported', async () => {
  const live = new LiveService(fakeClient(true), new MemoryLiveStore(), { ...options, now: at('2026-12-25T12:00:00Z') });
  const { results, status } = await live.check([trip], 'open sesame');
  assert.equal(results[0].error, 'upstream');
  assert.equal(status.used, 1);
});

test('a check needs the passphrase and a configured server', async () => {
  const live = new LiveService(fakeClient(), new MemoryLiveStore(), options);
  await assert.rejects(live.check([trip], 'wrong'), { code: 'bad_passphrase', status: 401 });
  await assert.rejects(live.check([trip], null), { code: 'bad_passphrase' });
  const noKey = new LiveService(null, new MemoryLiveStore(), options);
  await assert.rejects(noKey.check([trip], 'open sesame'), { code: 'live_unconfigured', status: 503 });
  const noPassphrase = new LiveService(fakeClient(), new MemoryLiveStore(), { ...options, passphrase: '' });
  assert.equal((await noPassphrase.status()).configured, false);
});

test('KV keeps quotes for the configured days and counts usage per month', async () => {
  const puts: { key: string; ttl?: number }[] = [];
  const data = new Map<string, string>();
  const kv = {
    async get(key: string) { const v = data.get(key); return v === undefined ? null : JSON.parse(v); },
    async put(key: string, value: string, opts?: { expirationTtl?: number }) { data.set(key, value); puts.push({ key, ttl: opts?.expirationTtl }); },
  };
  const store = new KvLiveStore({ kv, keepDays: 7 });
  await store.put('k', parseQuote(trip, 'EUR', sample, new Date()));
  assert.equal((await store.get('k'))?.cheapest?.price, 274);
  assert.equal(puts[0].ttl, 7 * 86_400);
  assert.equal(await store.addUsage('2026-12', 2), 2);
  assert.equal(await store.addUsage('2026-12', 1), 3);
  assert.equal(await store.usage('2027-01'), 0);
});

test('the live routes: status, lookup, check with the passphrase header, CORS preflight', async () => {
  const service = createService(loadConfig({}));
  const live = new LiveService(fakeClient(), new MemoryLiveStore(), options);
  const routeOptions = { corsOrigins: ['*'], live };
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => handleRequest(new Request(
    `https://api.example${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } },
  ), service, routeOptions);

  const status = await handleRequest(new Request('https://api.example/api/live/status'), service, routeOptions);
  assert.equal((await status.json()).configured, true);
  assert.equal((await post('/api/live/check', { trips: [trip] })).status, 401);
  const checked = await post('/api/live/check', { trips: [trip] }, { [LIVE_KEY_HEADER]: 'open sesame' });
  assert.equal(checked.status, 200);
  assert.equal((await checked.json()).results[0].quote.cheapest.price, 274);
  const looked = await post('/api/live/lookup', { trips: [trip] });
  assert.equal((await looked.json()).results[0].source, 'stored');
  assert.equal((await post('/api/live/lookup', { trips: [{ origin: 'x' }] })).status, 400);
  assert.equal((await post('/api/inbound', {})).status, 405);

  const preflight = await handleRequest(new Request('https://api.example/api/live/check', { method: 'OPTIONS' }), service, routeOptions);
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /X-Whence-Live-Key/);
  assert.match(preflight.headers.get('access-control-allow-methods') ?? '', /POST/);

  const off = await handleRequest(new Request('https://api.example/api/live/status'), service, { corsOrigins: ['*'] });
  assert.equal((await off.json()).configured, false);
});
