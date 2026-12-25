import { useCallback, useEffect, useRef, useState } from 'react';
import { BadPassphraseError, liveSource, type LiveQuote, type LiveResult, type LiveStatus, type LiveTrip } from '../api';
import { LIVE_LOOKUP_LIMIT, LIVE_TRIPS_PER_SEARCH, liveTripKey, liveTripsOf } from './live';
import type { FareSet } from './results';

const PASSPHRASE_KEY = 'whence.livePassphrase';

function readPassphrase(): string {
  try { return localStorage.getItem(PASSPHRASE_KEY) ?? ''; } catch { return ''; }
}
function writePassphrase(value: string): void {
  try {
    if (value) localStorage.setItem(PASSPHRASE_KEY, value);
    else localStorage.removeItem(PASSPHRASE_KEY);
  } catch { /* private mode: it lasts for this page only */ }
}

export interface LiveState {
  /** False with the mock, or until the back end says live prices are set up. */
  available: boolean;
  status: LiveStatus | null;
  /** The next search will check live prices. */
  armed: boolean;
  /** A check is running. */
  checking: boolean;
  passphrase: string;
  /** Trips an armed search checks. */
  tripsPerSearch: number;
  /** Every quote seen this visit, by liveTripKey. */
  quotes: ReadonlyMap<string, LiveQuote>;
  /** What the last check did, for the line beside the chip. */
  lastCheck: { checked: number; reused: number; failed: number; overBudget: number } | null;
  error: string | null;
  arm(): void;
  disarm(): void;
  setPassphrase(value: string): void;
  /** Checks the given response now instead of waiting for the next search. */
  checkNow(): void;
}

/**
 * The one-shot live-price switch. Armed, it waits for the next search's answer, checks
 * the cheapest trips in it and switches itself off. Stored quotes for any answer are
 * looked up for free, so a search somebody paid for once keeps helping.
 *
 * `candidates` are the fares to check, cheapest first (the rows as the list ranks them).
 */
export function useLive(response: FareSet | null, candidates: () => FareSet['fares']): LiveState {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [armed, setArmed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [passphrase, setPassphraseState] = useState(readPassphrase);
  const [quotes, setQuotes] = useState<ReadonlyMap<string, LiveQuote>>(new Map());
  const [lastCheck, setLastCheck] = useState<LiveState['lastCheck']>(null);
  const [error, setError] = useState<string | null>(null);
  // The answer on screen when the switch was armed: the check waits for a newer one.
  const armedOver = useRef<FareSet | null>(null);
  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;

  useEffect(() => {
    if (!liveSource) return;
    const controller = new AbortController();
    liveSource.status(controller.signal).then(setStatus).catch(() => setStatus({ configured: false }));
    return () => controller.abort();
  }, []);

  const remember = useCallback((results: LiveResult[]) => {
    const found = results.filter((r): r is LiveResult & { quote: LiveQuote } => !!r.quote);
    if (!found.length) return;
    setQuotes(previous => {
      const next = new Map(previous);
      for (const { quote } of found) {
        const key = liveTripKey(quote);
        const known = next.get(key);
        if (!known || known.checked_at < quote.checked_at) next.set(key, quote);
      }
      return next;
    });
  }, []);

  // Free: stored quotes for whatever the search found.
  useEffect(() => {
    if (!liveSource || !status?.configured || !response) return;
    const cheapestFirst = [...response.fares].sort((a, b) => a.price - b.price);
    const trips = liveTripsOf(cheapestFirst, LIVE_LOOKUP_LIMIT);
    if (!trips.length) return;
    const controller = new AbortController();
    liveSource.lookup(trips, controller.signal).then(remember).catch(() => { /* cached prices still show */ });
    return () => controller.abort();
  }, [response, status?.configured, remember]);

  const tripsPerSearch = Math.min(LIVE_TRIPS_PER_SEARCH, status?.max_per_check ?? LIVE_TRIPS_PER_SEARCH);

  const runCheck = useCallback((trips: LiveTrip[]) => {
    if (!liveSource || !trips.length) return;
    setArmed(false);
    setChecking(true);
    setError(null);
    liveSource.check(trips, passphrase)
      .then(({ results, status: next }) => {
        remember(results);
        setStatus(next);
        setLastCheck({
          checked: results.filter(r => r.source === 'fresh').length,
          reused: results.filter(r => r.source === 'stored' && !r.error).length,
          failed: results.filter(r => r.error === 'upstream').length,
          overBudget: results.filter(r => r.error === 'budget').length,
        });
      })
      .catch((reason: unknown) => {
        if (reason instanceof BadPassphraseError) {
          setPassphraseState('');
          writePassphrase('');
          setError('That passphrase was refused. Enter it again to arm live prices.');
        } else {
          setError('Live prices are not responding. The cached prices still stand.');
        }
      })
      .finally(() => setChecking(false));
  }, [passphrase, remember]);

  const tripsToCheck = useCallback(
    () => liveTripsOf(candidatesRef.current(), tripsPerSearch),
    [tripsPerSearch],
  );

  // Armed: the first answer that wasn't on screen when arming is the one to check.
  useEffect(() => {
    if (!armed || checking || !response || response === armedOver.current) return;
    runCheck(tripsToCheck());
  }, [armed, checking, response, runCheck, tripsToCheck]);

  const arm = useCallback(() => {
    armedOver.current = response;
    setError(null);
    setArmed(true);
  }, [response]);
  const disarm = useCallback(() => setArmed(false), []);
  const setPassphrase = useCallback((value: string) => {
    const trimmed = value.trim();
    setPassphraseState(trimmed);
    writePassphrase(trimmed);
  }, []);
  const checkNow = useCallback(() => runCheck(tripsToCheck()), [runCheck, tripsToCheck]);

  return {
    available: !!liveSource && !!status?.configured,
    status, armed, checking, passphrase, tripsPerSearch, quotes, lastCheck, error,
    arm, disarm, setPassphrase, checkNow,
  };
}
