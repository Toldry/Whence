/**
 * A result row as the traveller makes the journey: getting to the airport first, then
 * each flight in the order it departs, with the chosen bags of each flight under it.
 */
import type { HomeCity } from '../data/places';
import type { GroundMode } from '../data/geo';
import {
  bagLinesFor, isEstimatedFlight, homeFlightBagLines, NO_BAGS,
  type BagChoice, type BagLine, type ResultRow, type Travellers,
} from './results';
import type { TripType } from '../api/types';

export interface TripLeg {
  /** ground: from the home city to the departure airport. flight: one leg of the fare. */
  kind: 'ground' | 'flight';
  /** How a ground leg is made; 'flight' for every flight leg. */
  mode: GroundMode;
  /** Home city name or IATA code. */
  from: string;
  /** IATA code, or the departure airport's city for an airport transfer. */
  to: string;
  /** Whole party, EUR, before bags. */
  cost: number;
  minutes: number | null;
  /** Local departure time, when known for this leg on its own. */
  departureAt: string | null;
  airlines: string[];
  /** One line per chosen bag; empty for ground legs that are not flights. */
  bags: BagLine[];
  /** The cost comes from the distance formula, not a fare: a flight from home with no cached price. */
  estimated: boolean;
}

export interface TripLegContext {
  home: HomeCity | null;
  /** Where the fare lands. */
  arrivalIata: string;
  bags: BagChoice;
  cabin: string;
  travellers: Travellers;
  trip: TripType;
}

export function tripLegs(row: ResultRow, ctx: TripLegContext): TripLeg[] {
  const bags = ctx.bags ?? NO_BAGS;
  const legs: TripLeg[] = [];
  if (row.ground && ctx.home) {
    const transfer = row.ground.mode === 'transfer';
    legs.push({
      kind: 'ground', mode: row.ground.mode,
      from: ctx.home.name,
      to: transfer ? row.departure.city : row.departure.iata,
      cost: row.groundCost, minutes: row.ground.minutes, departureAt: null, airlines: [],
      bags: homeFlightBagLines(row.ground, bags, ctx.cabin, ctx.travellers, ctx.trip),
      estimated: isEstimatedFlight(row.ground),
    });
  }
  const separate = row.via ? row.fare.self_transfer?.legs ?? [] : [];
  if (separate.length) {
    // Leg prices scaled like the fare (cabin and party).
    const scale = row.fare.price > 0 ? row.ticket / row.fare.price : 1;
    const ordered = [...separate].sort((a, b) => Date.parse(a.departure_at) - Date.parse(b.departure_at));
    for (const leg of ordered) {
      legs.push({
        kind: 'flight', mode: 'flight', from: leg.origin, to: leg.destination,
        cost: leg.price * scale, minutes: leg.duration_minutes, departureAt: leg.departure_at, airlines: leg.airlines,
        bags: bagLinesFor(leg.baggage, bags, ctx.cabin, ctx.travellers), estimated: false,
      });
    }
  } else {
    legs.push({
      kind: 'flight', mode: 'flight', from: row.departure.iata, to: ctx.arrivalIata,
      cost: row.ticket, minutes: row.durationMinutes, departureAt: null, airlines: row.fare.airlines,
      bags: bagLinesFor(row.fare.baggage, bags, ctx.cabin, ctx.travellers), estimated: false,
    });
  }
  return legs;
}

/** Sum of every leg and bag; equals row.total. */
export function legsTotal(legs: TripLeg[]): number {
  return legs.reduce((sum, leg) => sum + leg.cost + leg.bags.reduce((bagSum, bag) => bagSum + bag.cost, 0), 0);
}
