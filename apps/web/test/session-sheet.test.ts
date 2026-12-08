import { describe, expect, it } from 'vitest';
import type { SavedTable, Session, SessionHand } from '@poker/contracts';
import { boardSeen, handRow, ledgerPath, moreHands, openedSession, sheetOfSearch, sheetRow, sessionParam, withSession, modePageSearch } from '../src/session-sheet.js';
import { withSessionFilter } from '../src/session-filters.js';

const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
const table = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10';
const at = (hour: number, minute: number) => new Date(2026, 10, 28, hour, minute).getTime();
const session = (number: number, extra: Partial<Session> = {}): Session =>
  ({ tableId: table, mode: 'practice', seatCount: 6, stakes, number, startedAt: at(19, 5), endedAt: at(21, 20), handCount: 14, matchingHandCount: 14, net: 190, latest: false, ...extra });
const hand = (extra: Partial<SessionHand> = {}): SessionHand => ({
  handId: 'hand-12', handNumber: 12, completedAt: at(19, 7), position: 'BTN', holeCards: ['As', 'Kd'], board: ['2c', '7h', 'Td', 'Qs', '3d'], net: 190,
  decisions: [
    { decisionId: 'hand-12/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5, matches: true },
    { decisionId: 'hand-12/decision-4', step: 'decision-4', street: 'flop', action: { type: 'bet', betTo: 100 }, pot: 370, potBigBlinds: 18.5, matches: true },
    { decisionId: 'hand-12/decision-6', step: 'decision-6', street: 'river', action: { type: 'check' }, pot: 370, potBigBlinds: 18.5, matches: true },
  ],
  ...extra,
});

describe("the open Session in the page's address", () => {
  it('round-trips: a Session is its table and its number there, written as one parameter', () => {
    expect(sessionParam({ tableId: table, number: 3 })).toBe(`${table}:3`);
    expect(openedSession(sheetOfSearch({ session: `${table}:3` }))).toEqual({ tableId: table, number: 3 });
    expect(openedSession(sheetOfSearch({ session: sessionParam({ tableId: table, number: 12 }) }))).toEqual({ tableId: table, number: 12 });
  });

  it('keeps nothing of an address that does not name a Session', () => {
    for (const session of [undefined, '', 'nope', `${table}:`, `${table}:0`, `${table}:-1`, `${table}:1.5`, `${table}:x`, `:3`, `${table}:3:4`, 7, ['a:1']]) expect(sheetOfSearch({ session })).toEqual({});
  });

  it('is written into, and cleared from, the search the page already holds', () => {
    expect(withSession({}, { tableId: table, number: 2 })).toEqual({ session: `${table}:2` });
    expect(withSession({ session: `${table}:2` }, { tableId: table, number: 5 })).toEqual({ session: `${table}:5` });
    expect(withSession({ session: `${table}:2` }, undefined)).toEqual({});
    // Summarize this Session is one Session's: another Session (or none) starts without it and its breakdown, while Summarize all stays.
    const summarized = { session: `${table}:2`, summarize: 'all,session', breakdown: 'table', sessionBreakdown: 'street' } as const;
    expect(withSession(summarized, { tableId: table, number: 5 })).toEqual({ session: `${table}:5`, summarize: 'all', breakdown: 'table' });
    expect(withSession(summarized, undefined)).toEqual({ summarize: 'all', breakdown: 'table' });
  });

  it('writes the address of a mode’s page with a Session open, commas and colons left readable', () => {
    expect(ledgerPath('practice')).toBe('/practice');
    expect(ledgerPath('online', { tableId: table, number: 4 })).toBe(`/online?session=${table}:4`);
  });
});

describe('the sheet of a Session', () => {
  const saved: SavedTable[] = [{ tableId: table, mode: 'practice', seatCount: 6, stakes }];
  const now = at(22, 0);

  it('describes the latest Session by its row of the ledger: table, number, when, blinds, status, result and the table action', () => {
    expect(sheetRow(saved, session(2, { latest: true }), 'practice', now)).toMatchObject({
      row: 'session', key: `${table}/2`, name: '6-max Hold’em', session: 'Session 2', blinds: '10 / 20', status: 'Practice', action: 'Continue', actionShows: 'always',
      played: { day: 'Today', span: '19:05–21:20 · 2 h 15 min' }, result: '+9.5 BB', history: `/practice/${table}/history`,
    });
  });

  it('gives an earlier Session no status, and shows no table action on it', () => {
    const row = sheetRow(saved, session(1), 'practice', now);
    expect(row).not.toHaveProperty('status');
    expect(row).toMatchObject({ session: 'Session 1', latest: false, actionShows: 'on-hover-or-focus' });
  });

  it('is nothing while its table is not among the saved tables, or belongs to the other mode', () => {
    expect(sheetRow([], session(1), 'practice', now)).toBeUndefined();
    expect(sheetRow(saved, session(1), 'online', now)).toBeUndefined();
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

describe('the mode page address (#138 with the Session filters of #139)', () => {
  it('keeps the filters and the open Session through a round trip, and drops anything else', () => {
    const address = { tables: 't2,t1', result: 'lost', windowFrom: '5', session: `${table}:3`, junk: '4' };
    const validated = modePageSearch(address);
    expect(validated).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5, session: `${table}:3` });
    expect(openedSession(validated)).toEqual({ tableId: table, number: 3 });
    // Changing a filter keeps the Session; opening another Session keeps the filters.
    expect(modePageSearch(withSessionFilter(validated, { result: 'won' }))).toEqual({ result: 'won', session: `${table}:3` });
    expect(modePageSearch(withSession(validated, { tableId: table, number: 4 }))).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5, session: `${table}:4` });
    expect(modePageSearch(withSession(validated, undefined))).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5 });
  });
});
