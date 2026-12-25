import { useCallback, useEffect, useState } from 'react';
import {
  fareSource, searchAcrossMonths, searchOutboundAcrossMonths, type InboundQuery, type OutboundQuery,
} from '../api';
import type { FareSet } from './results';

export interface SearchStatus {
  response: FareSet | null;
  loading: boolean;
  error: Error | null;
  retry(): void;
}

/** Either direction's search: every origin to one destination, or one origin to everywhere. */
export type FareSearch =
  | { direction: 'inbound'; query: InboundQuery }
  | { direction: 'outbound'; query: OutboundQuery };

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
    const request: Promise<FareSet> = search.direction === 'inbound'
      ? searchAcrossMonths(fareSource, search.query, controller.signal)
      : searchOutboundAcrossMonths(fareSource, search.query, controller.signal);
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
