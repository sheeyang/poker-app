import { describe, expect, it } from 'vitest';
import type { SavedTable, Sitting, SittingHand, Sittings } from '@poker/contracts';
import { clearedHandFilter, handFilterChip, handFilterLabels, handFilterOfSearch, handFilterParams, handFilterSize, handsSearchOf, matchCount, toggledHand, withHandFilter, withPot } from '../src/hand-filters.js';
import { countLine, sittingFilterOfSearch, sittingsPath, withSittingFilter } from '../src/sitting-filters.js';
import { ledgerRows } from '../src/sittings-ledger.js';
import { handRow, modePageSearch, openedSitting, sheetOfSearch, withSitting } from '../src/sitting-sheet.js';

const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
const table = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10';
const now = new Date(2026, 10, 28, 22).getTime();
const saved = (tableSessionId: string): SavedTable => ({ tableSessionId, mode: 'practice', seatCount: 6, stakes });
const sitting = (number: number, handCount: number, matchingHandCount: number): Sitting =>
  ({ tableSessionId: table, mode: 'practice', seatCount: 6, stakes, number, startedAt: now - 3_600_000, endedAt: now - 60_000, handCount, matchingHandCount, net: 0, latest: number === 2 });
const list = (sittings: Sitting[]): Sittings => ({
  mode: 'practice', total: sittings.length, offset: 0, sittings, tableSessionIds: [table],
  hands: sittings.reduce((hands, s) => hands + s.handCount, 0), matchingHands: sittings.reduce((hands, s) => hands + s.matchingHandCount, 0),
});

describe('the hand filters in the address', () => {
  const hands = { street: ['turn', 'river'], position: ['BTN'], action: ['call'], pot: { min: 10, max: 40.5 } } as const;

  it("use Overall History's one encoding, and reading it back gives the same filter", () => {
    const search = handsSearchOf(hands);
    expect(search).toEqual({ street: 'turn,river', position: 'BTN', action: 'call', potMin: 10, potMax: 40.5 });
    expect(handFilterOfSearch(search)).toEqual(hands);
    expect(handFilterParams(hands)).toEqual({ street: 'turn,river', position: 'BTN', action: 'call', potMin: '10', potMax: '40.5' });
  });

  it('round-trip beside the Sitting filters and the open Sitting, each read by its own parser', () => {
    const address = modePageSearch({ tables: `${table},t2`, windowFrom: '5', result: 'won', street: 'river,flop', position: 'BTN,nope', action: 'call', potMin: '2', sitting: `${table}:3`, mode: 'online', decisionScoreMin: '0.5', completedFrom: '4' });
    expect(address).toEqual({ tables: `${table},t2`, result: 'won', windowFrom: 5, street: 'flop,river', position: 'BTN', action: 'call', potMin: 2, sitting: `${table}:3` });
    expect(sittingFilterOfSearch(address)).toEqual({ tables: [table, 't2'], window: { min: 5 }, result: 'won' });
    expect(handFilterOfSearch(address)).toEqual({ street: ['flop', 'river'], position: ['BTN'], action: ['call'], pot: { min: 2 } });
    expect(openedSitting(sheetOfSearch(address))).toEqual({ tableSessionId: table, number: 3 });
    expect(modePageSearch(address)).toEqual(address);
  });

  it('change on their own: setting the hand filters keeps the Sitting filters and the open Sitting, and the other way round', () => {
    const address = { tables: table, result: 'lost', sitting: `${table}:2`, street: 'flop' };
    expect(withHandFilter(address, { action: ['raise'], pot: { max: 8 } })).toEqual({ tables: table, result: 'lost', sitting: `${table}:2`, action: 'raise', potMax: 8 });
    expect(withHandFilter(address, clearedHandFilter())).toEqual({ tables: table, result: 'lost', sitting: `${table}:2` });
    expect(withSittingFilter(address, {})).toEqual({ sitting: `${table}:2`, street: 'flop' });
    // Opening another Sitting keeps them: they carry between Sittings.
    expect(withSitting(address, { tableSessionId: table, number: 1 })).toEqual({ ...address, sitting: `${table}:1` });
  });

  it('write one readable path with both filter sets', () => {
    expect(sittingsPath('practice', { result: 'won', street: ['river'], action: ['call', 'raise'] })).toBe('/practice?street=river&action=call,raise&result=won');
  });
});

describe('choosing the hand filters', () => {
  it('chooses and unchooses streets, Positions and actions, in their declared order', () => {
    const river = toggledHand({}, 'street', 'river');
    expect(toggledHand(river, 'street', 'preflop')).toEqual({ street: ['preflop', 'river'] });
    expect(toggledHand(river, 'street', 'river')).toEqual({});
    expect(toggledHand(toggledHand({}, 'position', 'BB'), 'action', 'call')).toEqual({ position: ['BB'], action: ['call'] });
  });

  it('sets Pot faced in big blinds, either edge, and drops it when both are cleared', () => {
    const from = withPot({}, 'min', '2.5');
    expect(from).toEqual({ pot: { min: 2.5 } });
    expect(withPot(from, 'max', '20')).toEqual({ pot: { min: 2.5, max: 20 } });
    expect(withPot(from, 'min', '')).toEqual({});
    expect(withPot(from, 'max', 'abc')).toEqual(from);
  });

  it('labels each button by what it holds, and counts every choice for the chip above the ledger', () => {
    expect(handFilterLabels({})).toEqual({ street: 'Street', position: 'Position', action: 'Action', more: 'More' });
    expect(handFilterLabels({ street: ['river'], position: ['BTN', 'CO'], action: ['call'], pot: { min: 5 } })).toEqual({ street: 'River', position: 'Position · 2', action: 'Call', more: 'More · 1' });
    const filter = { street: ['river'], position: ['BTN', 'CO'], pot: { min: 5 } } as const;
    expect(handFilterSize(filter)).toBe(4);
    expect(handFilterChip(filter)).toBe('Hand filters · 4');
    expect(handFilterChip({})).toBeUndefined();
  });
});

describe('the hand filters reflected in the ledger and the sheet', () => {
  it('counts each Sitting\'s matching Hands as "3 / 14", and dims a Sitting with none rather than hiding it', () => {
    const rows = ledgerRows([saved(table)], list([sitting(2, 14, 3), sitting(1, 9, 0)]), 'practice', now);
    expect(rows.map(row => row.row === 'sitting' && [row.hands, row.noMatch])).toEqual([['3 / 14', undefined], ['0 / 9', true]]);
    // Every Hand matching reads as the plain count.
    const all = ledgerRows([saved(table)], list([sitting(2, 14, 14)]), 'practice', now);
    expect(all.map(row => row.row === 'sitting' && [row.hands, row.noMatch])).toEqual([['14', undefined]]);
  });

  it('reads "n of m hands" on the count line, and plain counts when every Hand matches', () => {
    expect(countLine({ total: 12, hands: 200, matchingHands: 46 }, false)).toEqual({ text: '12 Sittings · 46 of 200 hands', empty: false });
    expect(countLine({ total: 12, hands: 200, matchingHands: 0 }, true)).toEqual({ text: '12 Sittings · 0 of 200 hands', empty: false });
    expect(countLine({ total: 2, hands: 23, matchingHands: 23 }, false).text).toBe('2 Sittings · 23 hands');
  });

  it('says how many of the Sitting\'s Hands the sheet shows', () => {
    expect(matchCount(3, 14)).toBe('3 of 14 hands');
    expect(matchCount(0, 1)).toBe('0 of 1 hand');
    expect(matchCount(14, 14)).toBe('14 hands');
    expect(matchCount(1, 1)).toBe('1 hand');
  });

  it('dims the decisions of a listed Hand that did not match', () => {
    const hand: SittingHand = {
      handId: 'hand-12', handNumber: 12, completedAt: now, position: 'BTN', holeCards: ['As', 'Kd'], board: ['2c', '7h', 'Td'], net: 190,
      decisions: [
        { decisionId: 'hand-12/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5, matches: false },
        { decisionId: 'hand-12/decision-4', step: 'decision-4', street: 'flop', action: { type: 'bet', betTo: 100 }, pot: 370, potBigBlinds: 18.5, matches: true },
      ],
    };
    expect(handRow(hand, 20).decisions.map(decision => decision.dimmed)).toEqual([true, undefined]);
  });
});
