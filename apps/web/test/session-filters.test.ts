import { describe, expect, it } from 'vitest';
import type { SavedTable, Session, Sessions } from '@poker/contracts';
import { countLine, sessionFilterOfSearch, sessionFilterSize, sessionsPath, sessionsSearchOf, sessionsSearch, toggledTable, withPlayedDay, playedDay, withResult, filterLabels, withSessionFilter } from '../src/session-filters.js';
import { ledgerRows } from '../src/sessions-ledger.js';

describe('the address of the Session filters', () => {
  const filter = { tables: ['t1', 't2'], window: { min: 1763769600000, max: 1763855999999 }, result: 'won' } as const;

  it('holds the filters in the one encoding the server reads, and reading it back gives the same filter', () => {
    const search = sessionsSearchOf(filter);
    expect(search).toEqual({ tables: 't1,t2', result: 'won', windowFrom: 1763769600000, windowTo: 1763855999999 });
    expect(sessionFilterOfSearch(search)).toEqual(filter);
    expect(sessionsSearchOf({})).toEqual({});
    expect(sessionFilterOfSearch({})).toEqual({});
  });

  it('reads whatever the router hands over, keeping the Session filters only and dropping what is not valid', () => {
    expect(sessionsSearch({ tables: 't2,t1,t2', result: 'lost', windowFrom: '5', windowTo: 'nope', street: 'flop', junk: 4, session: 'x' })).toEqual({ tables: 't2,t1', result: 'lost', windowFrom: 5 });
    expect(sessionsSearch({ result: 'even' })).toEqual({});
  });

  it('writes a path that opens to the same place after a reload, with commas left readable', () => {
    expect(sessionsPath('practice', {})).toBe('/practice');
    expect(sessionsPath('online', filter)).toBe('/online?tables=t1,t2&result=won&windowFrom=1763769600000&windowTo=1763855999999');
  });
});

describe('choosing the filters', () => {
  it('chooses and unchooses tables, any number, and drops the dimension when none is left', () => {
    const one = toggledTable({}, 't1');
    expect(toggledTable(one, 't2')).toEqual({ tables: ['t1', 't2'] });
    expect(toggledTable(one, 't1')).toEqual({});
  });

  it("sets Played from the User's own calendar days: the first millisecond of the first day to the last of the last", () => {
    const from = withPlayedDay({}, 'min', '2026-11-22'), both = withPlayedDay(from, 'max', '2026-11-24');
    expect(both.window).toEqual({ min: new Date(2026, 10, 22).getTime(), max: new Date(2026, 10, 25).getTime() - 1 });
    expect([playedDay(both, 'min'), playedDay(both, 'max')]).toEqual(['2026-11-22', '2026-11-24']);
    // A single day is a range of its own; clearing an edge opens it, and clearing both removes Played.
    expect(withPlayedDay({}, 'max', '2026-11-24').window).toEqual({ max: new Date(2026, 10, 25).getTime() - 1 });
    expect(withPlayedDay(both, 'min', '')).toEqual({ window: { max: both.window!.max } });
    expect(withPlayedDay(withPlayedDay(both, 'min', ''), 'max', '')).toEqual({});
    expect(withPlayedDay({}, 'min', 'not a day')).toEqual({});
  });

  it('chooses Won or Lost, and Any removes it', () => {
    expect(withResult({}, 'won')).toEqual({ result: 'won' });
    expect(withResult({ result: 'won' }, 'lost')).toEqual({ result: 'lost' });
    expect(withResult({ result: 'won', tables: ['t1'] }, undefined)).toEqual({ tables: ['t1'] });
  });

  it('counts the dimensions set, and Clear restores none', () => {
    const filter = withResult(withPlayedDay(toggledTable({}, 't1'), 'min', '2026-11-22'), 'won');
    expect(sessionFilterSize(filter)).toBe(3);
    expect(sessionFilterSize({})).toBe(0);
  });

  it('labels each filter button by what it holds', () => {
    const names = new Map([['t1', '6-max Hold’em · 10 / 20'], ['t2', 'Heads-up Hold’em · 5 / 10']]);
    expect(filterLabels({}, id => names.get(id)!)).toEqual({ table: 'Table', played: 'Played', result: 'Result' });
    expect(filterLabels({ tables: ['t1'], result: 'lost', window: { min: 1 } }, id => names.get(id)!)).toEqual({ table: '6-max Hold’em · 10 / 20', played: 'Played · dates', result: 'Lost' });
    expect(filterLabels({ tables: ['t1', 't2'], result: 'won' }, id => names.get(id)!)).toMatchObject({ table: 'Table · 2', result: 'Won' });
  });
});

describe('the count line', () => {
  it('follows the filters: Sessions and the hands they hold', () => {
    expect(countLine({ total: 12, hands: 136 }, false)).toEqual({ text: '12 sessions · 136 hands', empty: false });
    expect(countLine({ total: 1, hands: 1 }, true)).toEqual({ text: '1 session · 1 hand', empty: false });
    expect(countLine({ total: 1204, hands: 12000 }, true).text).toBe('1,204 sessions · 12,000 hands');
  });

  it('says No hands match, with Clear, when the filters pass nothing, and has nothing to say with no filters and no Sessions', () => {
    expect(countLine({ total: 0, hands: 0 }, true)).toEqual({ text: 'No hands match', empty: true });
    expect(countLine({ total: 0, hands: 0 }, false)).toEqual({ text: '0 sessions · 0 hands', empty: false });
  });
});

describe('the ledger under Session filters', () => {
  const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
  const saved = (tableId: string): SavedTable => ({ tableId, mode: 'practice', seatCount: 6, stakes });
  const session = (tableId: string): Session => ({ tableId, mode: 'practice', seatCount: 6, stakes, number: 1, startedAt: 1, endedAt: 2, handCount: 3, matchingHandCount: 3, net: 40, latest: true });
  const list = (sessions: Session[]): Sessions => ({ mode: 'practice', total: sessions.length, hands: 3 * sessions.length, offset: 0, sessions, tableIds: ['played', 'other'] });

  it('lists tables with no Hands only while no Session filter is set', () => {
    const tables = [saved('played'), saved('other'), saved('empty')];
    const keys = (filtered: boolean) => ledgerRows(tables, list([session('played')]), 'practice', 5, undefined, filtered).map(row => row.key);
    expect(keys(false)).toEqual(['empty', 'played/1']);
    expect(keys(true)).toEqual(['played/1']);
  });
});

describe('the address keeps whatever else it holds', () => {
  it('replaces the Session filters and leaves the other parameters alone', () => {
    expect(withSessionFilter({ tables: 'old', windowFrom: 1, session: 'x/2', other: 1 }, { result: 'lost' })).toEqual({ session: 'x/2', other: 1, result: 'lost' });
    expect(withSessionFilter({ result: 'won' }, {})).toEqual({});
  });
});
