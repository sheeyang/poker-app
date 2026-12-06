import { describe, expect, it } from 'vitest';
import type { SavedTable, Sitting, SittingHand } from '@poker/contracts';
import { boardSeen, handRow, ledgerPath, moreHands, openedSitting, sheetOfSearch, sheetRow, sittingParam, withSitting, modePageSearch } from '../src/sitting-sheet.js';
import { withSittingFilter } from '../src/sitting-filters.js';

const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
const table = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10';
const at = (hour: number, minute: number) => new Date(2026, 10, 28, hour, minute).getTime();
const sitting = (number: number, extra: Partial<Sitting> = {}): Sitting =>
  ({ tableSessionId: table, mode: 'practice', seatCount: 6, stakes, number, startedAt: at(19, 5), endedAt: at(21, 20), handCount: 14, matchingHandCount: 14, net: 190, latest: false, ...extra });
const hand = (extra: Partial<SittingHand> = {}): SittingHand => ({
  handId: 'hand-12', handNumber: 12, completedAt: at(19, 7), position: 'BTN', holeCards: ['As', 'Kd'], board: ['2c', '7h', 'Td', 'Qs', '3d'], net: 190,
  decisions: [
    { decisionId: 'hand-12/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5, matches: true },
    { decisionId: 'hand-12/decision-4', step: 'decision-4', street: 'flop', action: { type: 'bet', betTo: 100 }, pot: 370, potBigBlinds: 18.5, matches: true },
    { decisionId: 'hand-12/decision-6', step: 'decision-6', street: 'river', action: { type: 'check' }, pot: 370, potBigBlinds: 18.5, matches: true },
  ],
  ...extra,
});

describe("the open Sitting in the page's address", () => {
  it('round-trips: a Sitting is its table and its number there, written as one parameter', () => {
    expect(sittingParam({ tableSessionId: table, number: 3 })).toBe(`${table}:3`);
    expect(openedSitting(sheetOfSearch({ sitting: `${table}:3` }))).toEqual({ tableSessionId: table, number: 3 });
    expect(openedSitting(sheetOfSearch({ sitting: sittingParam({ tableSessionId: table, number: 12 }) }))).toEqual({ tableSessionId: table, number: 12 });
  });

  it('keeps nothing of an address that does not name a Sitting', () => {
    for (const sitting of [undefined, '', 'nope', `${table}:`, `${table}:0`, `${table}:-1`, `${table}:1.5`, `${table}:x`, `:3`, `${table}:3:4`, 7, ['a:1']]) expect(sheetOfSearch({ sitting })).toEqual({});
  });

  it('is written into, and cleared from, the search the page already holds', () => {
    expect(withSitting({}, { tableSessionId: table, number: 2 })).toEqual({ sitting: `${table}:2` });
    expect(withSitting({ sitting: `${table}:2` }, { tableSessionId: table, number: 5 })).toEqual({ sitting: `${table}:5` });
    expect(withSitting({ sitting: `${table}:2` }, undefined)).toEqual({});
    // Summarize this Sitting is one Sitting's: another Sitting (or none) starts without it and its breakdown, while Summarize all stays.
    const summarized = { sitting: `${table}:2`, summarize: 'all,sitting', breakdown: 'table', sittingBreakdown: 'street' } as const;
    expect(withSitting(summarized, { tableSessionId: table, number: 5 })).toEqual({ sitting: `${table}:5`, summarize: 'all', breakdown: 'table' });
    expect(withSitting(summarized, undefined)).toEqual({ summarize: 'all', breakdown: 'table' });
  });

  it('writes the address of a mode’s page with a Sitting open, commas and colons left readable', () => {
    expect(ledgerPath('practice')).toBe('/practice');
    expect(ledgerPath('online', { tableSessionId: table, number: 4 })).toBe(`/online?sitting=${table}:4`);
  });
});

describe('the sheet of a Sitting', () => {
  const saved: SavedTable[] = [{ tableSessionId: table, mode: 'practice', seatCount: 6, stakes }];
  const now = at(22, 0);

  it('describes the latest Sitting by its row of the ledger: table, number, when, blinds, status, result and the table action', () => {
    expect(sheetRow(saved, sitting(2, { latest: true }), 'practice', now)).toMatchObject({
      row: 'sitting', key: `${table}/2`, name: '6-max Hold’em', sitting: 'Sitting 2', blinds: '10 / 20', status: 'Practice', action: 'Continue', actionShows: 'always',
      played: { day: 'Today', span: '19:05–21:20 · 2 h 15 min' }, result: '+9.5 BB', history: `/practice/${table}/history`,
    });
  });

  it('gives an earlier Sitting no status, and shows no table action on it', () => {
    const row = sheetRow(saved, sitting(1), 'practice', now);
    expect(row).not.toHaveProperty('status');
    expect(row).toMatchObject({ sitting: 'Sitting 1', latest: false, actionShows: 'on-hover-or-focus' });
  });

  it('is nothing while its table is not among the saved tables, or belongs to the other mode', () => {
    expect(sheetRow([], sitting(1), 'practice', now)).toBeUndefined();
    expect(sheetRow(saved, sitting(1), 'online', now)).toBeUndefined();
  });
});

describe('a Hand of the sheet', () => {
  it('shows its number and when it completed, the Position, the cards and the result in big blinds', () => {
    expect(handRow(hand(), 20)).toMatchObject({
      key: 'hand-12', label: 'Hand 12', time: '19:07', position: 'BTN', holeCards: ['As', 'Kd'], board: ['2c', '7h', 'Td', 'Qs', '3d'], result: '+9.5 BB', handId: 'hand-12',
    });
    expect(handRow(hand({ net: -10 }), 20).result).toBe('−0.5 BB');
  });

  it('lists every decision with its street, the action, the pot it faced and how much of the board was out, each opening the Replay of its Hand at its step', () => {
    expect(handRow(hand(), 20).decisions).toEqual([
      { key: 'hand-12/decision-1', street: 'Preflop', action: 'Raise-to 60', step: 'decision-1', pot: '1.5 BB', boardSeen: 0 },
      { key: 'hand-12/decision-4', street: 'Flop', action: 'Bet-to 100', step: 'decision-4', pot: '18.5 BB', boardSeen: 3 },
      { key: 'hand-12/decision-6', street: 'River', action: 'Check', step: 'decision-6', pot: '18.5 BB', boardSeen: 5 },
    ]);
  });

  it('knows how much of the board was out at each street, so the cards still to come can be dimmed', () => {
    expect(['preflop', 'flop', 'turn', 'river'].map(street => boardSeen(street as 'preflop'))).toEqual([0, 3, 4, 5]);
  });

  it('gives a decision its Decision Score out of 100 once a finished summary covers it, and dims one the hand filters do not pass', () => {
    const [first, second] = handRow(hand({ decisions: [
      { decisionId: 'hand-12/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'call' }, pot: 30, potBigBlinds: 1.5, matches: true },
      { decisionId: 'hand-12/decision-4', step: 'decision-4', street: 'flop', action: { type: 'check' }, pot: 60, potBigBlinds: 3, matches: false },
    ] }), 20, id => id === 'hand-12/decision-1' ? .734 : undefined).decisions;
    expect(first).toMatchObject({ score: '73', scoreLabel: 'Decision Score 73 out of 100' });
    expect(first).not.toHaveProperty('dimmed');
    expect(second).toMatchObject({ dimmed: true });
    expect(second).not.toHaveProperty('score');
  });

  it('says No decision for a Hand the User only watched, a walk', () => {
    expect(handRow(hand({ decisions: [], board: [], net: 10 }), 20)).toMatchObject({ decisions: [], noDecision: 'No decision', board: [], result: '+0.5 BB' });
    expect(handRow(hand(), 20)).not.toHaveProperty('noDecision');
  });
});

describe('Show the remaining Hands', () => {
  it('offers the Hands not yet loaded, and nothing once every Hand is', () => {
    expect(moreHands(52, 50)).toBe('Show the remaining 2');
    expect(moreHands(1_200, 50)).toBe('Show the remaining 1,150');
    expect(moreHands(50, 50)).toBeUndefined();
    expect(moreHands(0, 0)).toBeUndefined();
  });
});

describe('the mode page address (#138 with the Sitting filters of #139)', () => {
  it('keeps the filters and the open Sitting through a round trip, and drops anything else', () => {
    const address = { tables: 't2,t1', result: 'lost', windowFrom: '5', sitting: `${table}:3`, junk: '4' };
    const validated = modePageSearch(address);
    expect(validated).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5, sitting: `${table}:3` });
    expect(openedSitting(validated)).toEqual({ tableSessionId: table, number: 3 });
    // Changing a filter keeps the Sitting; opening another Sitting keeps the filters.
    expect(modePageSearch(withSittingFilter(validated, { result: 'won' }))).toEqual({ result: 'won', sitting: `${table}:3` });
    expect(modePageSearch(withSitting(validated, { tableSessionId: table, number: 4 }))).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5, sitting: `${table}:4` });
    expect(modePageSearch(withSitting(validated, undefined))).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5 });
  });
});
