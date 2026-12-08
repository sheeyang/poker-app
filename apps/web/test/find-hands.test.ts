import { describe, expect, it } from 'vitest';
import type { FoundHands, SavedTable, Session, SessionHand } from '@poker/contracts';
import { modePageSearch, openedSheet, sheetOfSearch, withFindHands, withSession } from '../src/session-sheet.js';
import { withSessionFilter } from '../src/session-filters.js';
import { withHandFilter } from '../src/hand-filters.js';
import { foundGroups, foundHandsCount, foundHandsNote, foundHandsTitle } from '../src/find-hands.js';

const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
const six = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10', nine = '9a1e3c77-5d2b-4e88-8c10-7e2f0b6d4a21';
const at = (hour: number, minute: number) => new Date(2026, 10, 28, hour, minute).getTime();
const saved: SavedTable[] = [{ tableId: six, mode: 'practice', seatCount: 6, stakes }, { tableId: nine, mode: 'practice', seatCount: 9, stakes }];
const session = (tableId: string, number: number, extra: Partial<Session> = {}): Session =>
  ({ tableId, mode: 'practice', seatCount: tableId === six ? 6 : 9, stakes, number, startedAt: at(19, 5), endedAt: at(21, 20), handCount: 14, matchingHandCount: 14, net: 190, latest: false, ...extra });
const hand = (handNumber: number, extra: Partial<SessionHand> = {}): SessionHand => ({
  handId: `hand-${handNumber}`, handNumber, completedAt: at(19, 7), position: 'BTN', holeCards: ['As', 'Kd'], board: [], net: 190,
  decisions: [{ decisionId: `hand-${handNumber}/decision-1`, step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5, matches: true }],
  ...extra,
});
const page = (offset: number, groups: FoundHands['groups'], extra: Partial<FoundHands> = {}): FoundHands => ({ mode: 'practice', listedSessions: 3, total: 5, sessions: 3, offset, groups, ...extra });
const now = at(22, 0);

describe('Find hands in the page address', () => {
  it('is open when the address says find=hands, and a Session beside it was opened from Find hands', () => {
    expect(openedSheet(sheetOfSearch({ find: 'hands' }))).toEqual({ kind: 'find' });
    expect(openedSheet(sheetOfSearch({ find: 'hands', session: `${six}:2` }))).toEqual({ kind: 'session', session: { tableId: six, number: 2 }, fromFind: true });
    expect(openedSheet(sheetOfSearch({ session: `${six}:2` }))).toEqual({ kind: 'session', session: { tableId: six, number: 2 }, fromFind: false });
    expect(openedSheet(sheetOfSearch({}))).toBeUndefined();
  });

  it('keeps nothing of an address whose find is anything but hands', () => {
    for (const find of [undefined, '', 'yes', 'Hands', 1, true, ['hands']]) expect(sheetOfSearch({ find })).toEqual({});
  });

  it('round-trips Find hands, and a Session opened from it, through the mode pages’ route validation', () => {
    const found = modePageSearch({ find: 'hands', tables: 't1', street: 'river', stray: 'x' });
    expect(found).toEqual({ find: 'hands', tables: 't1', street: 'river' });
    const opened = modePageSearch(withSession(found, { tableId: nine, number: 3 }, true));
    expect(opened).toEqual({ find: 'hands', tables: 't1', street: 'river', session: `${nine}:3` });
    expect(openedSheet(opened)).toEqual({ kind: 'session', session: { tableId: nine, number: 3 }, fromFind: true });
    // "Found hands" leads back: the Session closes, Find hands stays, and the filters with it.
    expect(modePageSearch(withFindHands(opened))).toEqual(found);
  });

  it('opening a Session from the ledger, or closing the sheet, leaves Find hands behind', () => {
    const found = modePageSearch({ find: 'hands', result: 'won' });
    expect(modePageSearch(withSession(found, { tableId: six, number: 1 }))).toEqual({ result: 'won', session: `${six}:1` });
    expect(modePageSearch(withSession(modePageSearch(withSession(found, { tableId: six, number: 1 }, true)), undefined))).toEqual({ result: 'won' });
    expect(modePageSearch(withFindHands({ result: 'won', session: `${six}:1` }))).toEqual({ result: 'won', find: 'hands' });
  });

  it('is kept as the Session filters and the hand filters change, which is how one set of hand filters serves Find hands, a Session’s sheet and the ledger', () => {
    const found = modePageSearch({ find: 'hands', session: `${six}:1` });
    expect(modePageSearch(withHandFilter(found, { street: ['river'], action: ['call'] }))).toEqual({ find: 'hands', session: `${six}:1`, street: 'river', action: 'call' });
    expect(modePageSearch(withSessionFilter(found, { result: 'lost' }))).toEqual({ find: 'hands', session: `${six}:1`, result: 'lost' });
    // Setting a hand filter anywhere is the same address, so the ledger, a Session's sheet and Find hands all read it.
    const fromFind = withHandFilter(modePageSearch({ find: 'hands' }), { position: ['BB'] });
    expect(modePageSearch(withSession(fromFind, { tableId: six, number: 2 }))).toMatchObject({ position: 'BB', session: `${six}:2` });
    const fromSheet = withHandFilter(modePageSearch({ session: `${six}:2` }), { position: ['BB'] });
    expect(modePageSearch(withFindHands(fromSheet))).toMatchObject({ position: 'BB', find: 'hands' });
    expect(modePageSearch(withSessionFilter(found, {}))).toEqual({ find: 'hands', session: `${six}:1` });
  });
});

describe('what Find hands says', () => {
  it('titles the sheet by how many Sessions the ledger shows', () => {
    expect(foundHandsTitle(3)).toBe('in 3 Sessions shown');
    expect(foundHandsTitle(1)).toBe('in 1 Session shown');
    expect(foundHandsTitle(0)).toBe('in 0 Sessions shown');
  });

  it('counts the Hands found and the Sessions they are in', () => {
    expect(foundHandsCount(12, 3)).toBe('12 hands in 3 Sessions');
    expect(foundHandsCount(1, 1)).toBe('1 hand in 1 Session');
    expect(foundHandsCount(1_204, 20)).toBe('1,204 hands in 20 Sessions');
    expect(foundHandsCount(0, 0)).toBe('0 hands in 0 Sessions');
  });

  it('says which Sessions it covers: all of them, or those the Table, Played and Result filters list', () => {
    expect(foundHandsNote(false)).toBe('Every Session. Table, Played and Result on the ledger narrow which.');
    expect(foundHandsNote(true)).toBe('Only the Sessions your Table, Played and Result filters list.');
  });

});

describe('the found Hands, grouped under their Sessions', () => {
  const first = page(0, [
    { session: session(six, 2, { latest: true, matchingHandCount: 2 }), hands: [hand(4), hand(3, { decisions: [], net: -10 })] },
    { session: session(nine, 1, { latest: true, matchingHandCount: 14 }), hands: [hand(9)] },
  ]);

  it('heads each group with its table, Session number, when and how many of its Hands were found, and opens that Session', () => {
    const groups = foundGroups([first], saved, 'practice', now);
    expect(groups.map(group => [group.name, group.session, group.ref, group.found])).toEqual([
      ['6-max Hold’em', 'Session 2', { tableId: six, number: 2 }, '2 of 14 hands'],
      ['Full ring Hold’em', 'Session 1', { tableId: nine, number: 1 }, '14 hands'],
    ]);
    expect(groups[0]!.played).toBe('Today');
    expect(groups[0]!.rows.map(row => [row.label, row.result, row.noDecision])).toEqual([['Hand 4', '+9.5 BB', undefined], ['Hand 3', '−0.5 BB', 'No decision']]);
    expect(groups[0]).toMatchObject({ tableId: six, bigBlind: 20 });
  });

  it('joins a Session the page break split, one group with the Hands of both pages in order', () => {
    const second = page(2, [{ session: session(nine, 1, { latest: true }), hands: [hand(8), hand(7)] }]);
    const groups = foundGroups([first, second], saved, 'practice', now);
    expect(groups.map(group => [group.session, group.rows.map(row => row.label)])).toEqual([['Session 2', ['Hand 4', 'Hand 3']], ['Session 1', ['Hand 9', 'Hand 8', 'Hand 7']]]);
  });

  it('leaves out a Hand’s Session whose table is not among the saved tables, which the ledger cannot name either', () => {
    expect(foundGroups([first], [saved[1]!], 'practice', now).map(group => group.session)).toEqual(['Session 1']);
  });

  it('gives a decision its Decision Score once a summary covering it has finished', () => {
    const groups = foundGroups([first], saved, 'practice', now, undefined, tableId => decisionId => tableId === six && decisionId === 'hand-4/decision-1' ? 0.92 : undefined);
    expect(groups[0]!.rows[0]!.decisions[0]).toMatchObject({ score: '92' });
    expect(groups[1]!.rows[0]!.decisions[0]).not.toHaveProperty('score');
  });
});
