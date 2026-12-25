import { createHttpFareSource, createHttpLiveSource } from './httpFareSource';
import { createMockFareSource } from './mockFareSource';
import type { FareSource, LiveSource } from './types';

export * from './types';

const apiBase = (import.meta.env.VITE_API_BASE as string | undefined)?.trim();

/** The app's fare source: the real back end when VITE_API_BASE is set, otherwise the mock. */
export const fareSource: FareSource = apiBase ? createHttpFareSource(apiBase) : createMockFareSource();
export const usingMockData = !apiBase;
/** Live prices need the real back end; null with the mock. */
export const liveSource: LiveSource | null = apiBase ? createHttpLiveSource(apiBase) : null;
export { BadPassphraseError } from './httpFareSource';
export { searchAcrossMonths, searchOutboundAcrossMonths } from './acrossMonths';
