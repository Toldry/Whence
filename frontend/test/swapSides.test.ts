import { describe, expect, it } from 'vitest';
import { initialState, swapSides, type AppState } from '../src/state';
import { DESTINATION_BY_IATA } from '../src/data/places';

describe('swapSides', () => {
  const lisbon = DESTINATION_BY_IATA.LIS;
  const portugalOrSpain = { ...initialState().from, type: 'country' as const, countries: ['PT', 'ES'] };
  const inbound: AppState = { ...initialState(), destination: lisbon, from: portugalOrSpain, selectedId: 'LYS' };

  it('turns "Portugal or Spain → Lisbon" into "Lisbon → Portugal or Spain"', () => {
    const swapped = { ...inbound, ...swapSides(inbound) };
    expect(swapped.direction).toBe('outbound');
    expect(swapped.origin).toEqual(lisbon);
    expect(swapped.toArea).toEqual(portugalOrSpain);
    // The old selection named a row on the other side.
    expect(swapped.selectedId).toBeNull();
  });

  it('swaps back to where it started', () => {
    const swapped = { ...inbound, ...swapSides(inbound) };
    const back = { ...swapped, ...swapSides(swapped) };
    expect(back.direction).toBe('inbound');
    expect(back.destination).toEqual(lisbon);
    expect(back.from).toEqual(portugalOrSpain);
  });

  it('carries an empty side across as empty', () => {
    const empty: AppState = { ...initialState(), destination: null };
    expect(swapSides(empty).origin).toBeNull();
  });
});
