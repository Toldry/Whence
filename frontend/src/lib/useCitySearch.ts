import { useEffect, useState } from 'react';
import { fareSource } from '../api';
import { HOMES, type HomeCity } from '../data/places';

/** Same city twice (a preset and a search hit, or a city and its airport) shows once. */
export const homeKey = (h: HomeCity) => `${h.name}|${h.country}`.toLowerCase();

/**
 * Home cities matching `query`: the presets first, then any city the back end knows
 * (every city with an airport), looked up as you type. `current` leads an empty query.
 */
export function useCitySearch(query: string, enabled: boolean, current?: HomeCity): {
  homes: HomeCity[]; searching: boolean; needle: string;
} {
  const [found, setFound] = useState<HomeCity[]>([]);
  const [searching, setSearching] = useState(false);
  const needle = query.trim().toLowerCase();

  useEffect(() => {
    if (!enabled || needle.length < 2) { setFound([]); setSearching(false); return; }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      fareSource.searchPlaces(needle, controller.signal)
        .then(list => setFound(list.map(p => ({ name: p.city, iata: p.iata, country: p.country, lat: p.lat, lon: p.lon }))))
        .catch(() => { if (!controller.signal.aborted) setFound([]); })
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [needle, enabled]);

  const presets = HOMES.filter(h => !needle || h.name.toLowerCase().includes(needle));
  const seen = new Set<string>();
  const homes = [...(needle || !current ? [] : [current]), ...presets, ...found]
    .filter(h => !seen.has(homeKey(h)) && seen.add(homeKey(h)))
    .slice(0, 40);
  return { homes, searching, needle };
}
