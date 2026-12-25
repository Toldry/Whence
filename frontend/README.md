# Whence (front end)

Pick where you want to go; see every airport you could fly *from*, priced on a map,
optionally including the cost of getting from your home city to each airport.

Stack: Vite, React 19, TypeScript, Leaflet. The basemap is a bundled vector layer of
country outlines (Natural Earth via `world-atlas`), so no tile server is needed.

## Run

```sh
npm install
npm run dev          # http://localhost:5173, uses the built-in mock fare source
```

To use the back end (see [`../backend/`](../backend/), serves `http://localhost:8787`):

```sh
VITE_API_BASE=http://localhost:8787 npm run dev
```

PowerShell:

```powershell
$env:VITE_API_BASE="http://localhost:8787"; npm run dev
```

Other scripts: `npm run build`, `npm test`, `npm run typecheck`.

The ⇄ button between From and To picks which end of the trip is fixed. By default To is one
place and From is an area (anywhere, regions, countries or near a city): every origin flying
to one destination. Swapping makes From one place and To an area, so "Anywhere → Lisbon"
becomes "Lisbon → Anywhere": every destination you can reach from one origin
(`GET /api/outbound`). The place and the area move across with the swap, and the
getting-to-the-airport estimate then runs from home to that origin.

The area pickers list every country with an airport, grouped by UN geoscheme (M49)
subregion. That list lives in `src/data/countries.generated.ts`; after refreshing the back
end's reference data (`npm run build:reference` in `backend/`), regenerate it with
`npm run build:countries`.

Demo the edge states with the mock: `?mock=error`, `?mock=empty`, `?mock=slow`.

## Layout

| Path | What it is |
|------|------------|
| `src/api/types.ts` | The API contract (`/api/inbound`, `/api/outbound`, `/api/places`), Travelpayouts-style field names |
| `src/api/mockFareSource.ts` | In-browser mock that returns the exact response shape |
| `src/api/httpFareSource.ts` | Real client; selected when `VITE_API_BASE` is set |
| `src/lib/results.ts` | Pure logic: filters, cheapest per origin (or per destination), ground cost, price tiers |
| `src/lib/useFareSearch.ts` | Runs either direction's search, one request per month in the span |
| `src/data/geo.ts` | Distance, flight-time and ground-transport estimates |
| `src/components/` | Search panel, filter bar, results list, map panel, Leaflet controller |

The contract lives in [`docs/inbound-api.md`](../docs/inbound-api.md) (v0.3).

## Known estimates

Cabin and group prices are scaled from the 1-adult economy fare. Ground costs are rough
distance-based estimates. Currency conversion uses fixed placeholder rates.
