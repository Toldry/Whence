import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baggageOf, combineBaggage, parseFareKey } from '../src/providers/baggage.ts';

const linkWith = (key: string) =>
  `/search/SVQ2002LIS1?t=abc&search_date=24122026&static_fare_key=${encodeURIComponent(key)}&itinerary_key=x`;

test('parseFareKey reads cabin and checked bags from a live link', () => {
  // As prices_for_dates sends it: pipes percent-encoded.
  const live = '/search/RAK0202LIS1?t=FR1&static_fare_key=TY%7CP1%7CH0%7CL0%7CCH0%7CR0%7CTBC0&itinerary_key=pd';
  assert.deepEqual(parseFareKey(live), { cabinBag: false, checkedBag: false, checkedPieces: null, checkedKg: null });
  assert.deepEqual(parseFareKey(linkWith('TY|P0|H1|L1_2_46|CH0|R0|TBC1')),
    { cabinBag: true, checkedBag: true, checkedPieces: 2, checkedKg: 23 });
  assert.deepEqual(parseFareKey(linkWith('TY|P1_JW|H1|L1_1_0|CH1|R0|TBC1')),
    { cabinBag: true, checkedBag: true, checkedPieces: 1, checkedKg: null });
});

test('parseFareKey gives null without a usable key', () => {
  assert.equal(parseFareKey(undefined), null);
  assert.equal(parseFareKey('/search/SVQ2002LIS1?t=abc'), null);
  assert.equal(parseFareKey(linkWith('TY|P1|CH0')), null);
});

test('a low-cost fare without bags gets both fees, doubled on a round trip', () => {
  const bags = baggageOf({ link: linkWith('TY|P1|H0|L0|CH0|R0'), airline: 'FR', km: 1200, flights: 2, currency: 'EUR' });
  assert.deepEqual(bags, {
    cabin_bag: false, checked_bag: false, checked_bag_pieces: null, checked_bag_kg: null,
    cabin_bag_fee: 40, checked_bag_fee: 70,
  });
});

test('full-service airlines always include a cabin bag, even when the key says H0', () => {
  const short = baggageOf({ link: linkWith('TY|P1|H0|L0|CH0|R0'), airline: 'LH', km: 1500, flights: 1, currency: 'EUR' })!;
  assert.equal(short.cabin_bag, true);
  assert.equal(short.cabin_bag_fee, 0);
  assert.equal(short.checked_bag_fee, 40);
  const long = baggageOf({ link: linkWith('TY|P1|H0|L0|CH0|R0'), airline: 'LH', km: 6000, flights: 1, currency: 'EUR' })!;
  assert.equal(long.checked_bag_fee, 70);
});

test('included bags cost nothing; unknown airlines get no fee estimate', () => {
  const included = baggageOf({ link: linkWith('TY|P0|H1|L1_1_23'), airline: 'EK', km: 5000, flights: 2, currency: 'EUR' })!;
  assert.equal(included.checked_bag, true);
  assert.equal(included.checked_bag_fee, 0);
  assert.equal(included.checked_bag_kg, 23);
  const unknown = baggageOf({ link: linkWith('TY|P1|H0|L0'), airline: 'ZZ', km: 900, flights: 1, currency: 'EUR' })!;
  assert.equal(unknown.cabin_bag, null, 'H0 on an airline we do not know may just mean "not stated"');
  assert.equal(unknown.checked_bag, false);
  assert.equal(unknown.cabin_bag_fee, null);
  assert.equal(unknown.checked_bag_fee, null);
});

test('fees are left out in currencies other than EUR, and where a bag cannot be bought', () => {
  const usd = baggageOf({ link: linkWith('TY|P1|H0|L0'), airline: 'FR', km: 900, flights: 1, currency: 'USD' })!;
  assert.equal(usd.cabin_bag, false);
  assert.equal(usd.cabin_bag_fee, null);
  assert.equal(usd.checked_bag_fee, null);
  const united = baggageOf({ link: linkWith('TY|P1|H0|L0'), airline: 'UA', km: 1500, flights: 1, currency: 'EUR' })!;
  assert.equal(united.cabin_bag_fee, null);
  assert.equal(united.checked_bag_fee, 33);
});

test('combineBaggage: separate tickets include a bag only if both do, and fees add up', () => {
  const lowCost = baggageOf({ link: linkWith('TY|P1|H0|L0'), airline: 'W6', km: 900, flights: 1, currency: 'EUR' });
  const legacy = baggageOf({ link: linkWith('TY|P1|H1|L1_1_23'), airline: 'TP', km: 5000, flights: 1, currency: 'EUR' });
  assert.deepEqual(combineBaggage([lowCost, legacy]), {
    cabin_bag: false, checked_bag: false, checked_bag_pieces: null, checked_bag_kg: null,
    cabin_bag_fee: 18, checked_bag_fee: 28,
  });
  assert.deepEqual(combineBaggage([legacy, legacy]), {
    cabin_bag: true, checked_bag: true, checked_bag_pieces: 1, checked_bag_kg: 23,
    cabin_bag_fee: 0, checked_bag_fee: 0,
  });
  assert.equal(combineBaggage([legacy, null]), null);
});
