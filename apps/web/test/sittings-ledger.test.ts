import { describe, expect, it } from 'vitest';
import type { SavedTable, Sitting, Sittings, TableMode } from '@poker/contracts';
import { joinedPages, ledgerRows, playedLabel, resultLabel } from '../src/sittings-ledger.js';

const stakes = { smallBlind: 10, bigBlind: 20, ante: 0 };
const saved = (tableSessionId: string, mode: TableMode, extra: Partial<SavedTable> = {}): SavedTable => ({ tableSessionId, mode, seatCount: 6, stakes, ...extra });
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const now = at(28, 22);
const sitting = (tableSessionId: string, number: number, extra: Partial<Sitting> = {}): Sitting =>
  ({ tableSessionId, mode: 'practice', seatCount: 6, stakes, number, startedAt: at(28, 19, 5), endedAt: at(28, 21, 20), handCount: 14, matchingHandCount: 14, net: 190, latest: false, ...extra });
const list = (mode: TableMode, sittings: Sitting[]): Sittings => ({ mode, total: sittings.length, hands: sittings.reduce((hands, s) => hands + s.handCount, 0), matchingHands: sittings.reduce((hands, s) => hands + s.handCount, 0), offset: 0, sittings, tableSessionIds: [...new Set(sittings.map(s => s.tableSessionId))] });

describe('the ledger of Sittings', () => {
  it("gives a Practice Table's latest Sitting its status and Continue, always shown, and an earlier one only Continue, shown while its row is hovered or focused", () => {
    const rows = ledgerRows([saved('p', 'practice')], list('practice', [sitting('p', 2, { latest: true }), sitting('p', 1)]), 'practice', now);
    expect(rows).toEqual([
      {
        row: 'sitting', key: 'p/2', number: 2, kind: 'practice', tableSessionId: 'p', seatCount: 6, name: '6-max Hold’em', sitting: 'Session 2', blinds: '10 / 20',
        latest: true, status: 'Practice', action: 'Continue', actionShows: 'always', label: 'Continue: 6-max Hold’em, Session 2, 10 / 20 blinds',
        played: { day: 'Today', span: '19:05–21:20 · 2 h 15 min' }, hands: '14', result: '+9.5 BB', history: '/practice/p/history',
      },
      {
        row: 'sitting', key: 'p/1', number: 1, kind: 'practice', tableSessionId: 'p', seatCount: 6, name: '6-max Hold’em', sitting: 'Session 1', blinds: '10 / 20',
        latest: false, action: 'Continue', actionShows: 'on-hover-or-focus', label: 'Continue: 6-max Hold’em, Session 1, 10 / 20 blinds',
        played: { day: 'Today', span: '19:05–21:20 · 2 h 15 min' }, hands: '14', result: '+9.5 BB', history: '/practice/p/history',
      },
    ]);
  });

  it('opens the Current Table with Back to game, its live details only on its latest Sitting', () => {
    const live = { tableSessionId: 'now', handInProgress: true, stack: 2140 };
    const rows = ledgerRows([saved('now', 'online')], list('online', [sitting('now', 2, { mode: 'online', latest: true }), sitting('now', 1, { mode: 'online' })]), 'online', now, live);
    expect(rows[0]).toMatchObject({ kind: 'current', status: 'Current Table', action: 'Back to game', actionShows: 'always', live: { handInProgress: true, stack: 2140 } });
    expect(rows[1]).toMatchObject({ kind: 'current', action: 'Back to game', actionShows: 'on-hover-or-focus' });
    expect(rows[1]).not.toHaveProperty('live');
    expect(rows[1]).not.toHaveProperty('status');
  });

  it('returns the User to an Online Table they left, and opens a Closed Table into its Table History', () => {
    const rows = ledgerRows(
      [saved('away', 'online', { left: true }), saved('gone', 'online', { left: true, closed: true })],
      list('online', [sitting('away', 1, { mode: 'online', latest: true, endedAt: at(28, 21, 30) }), sitting('gone', 3, { mode: 'online', latest: true }), sitting('gone', 2, { mode: 'online' })]),
      'online', now,
    );
    expect(rows.map(row => row.row === 'sitting' && [row.kind, row.sitting, row.status, row.action, row.actionShows])).toEqual([
      ['away', 'Session 1', 'Not at this table', 'Return to table', 'always'],
      ['closed', 'Session 3', 'Closed', 'Table History', 'always'],
      ['closed', 'Session 2', undefined, 'Table History', 'on-hover-or-focus'],
    ]);
    expect(rows[1]).toMatchObject({ label: 'Table History: 6-max Hold’em, Session 3, 10 / 20 blinds, closed', history: '/online/gone/history' });
  });

  it('lists tables with no Hands yet first, then saved tables that could not be read, then the Sittings in the order given', () => {
    const rows = ledgerRows(
      [saved('played', 'practice', { openedAt: 300 }), saved('old', 'practice', { openedAt: 100 }), { tableSessionId: 'broken', mode: 'practice' }, saved('new', 'practice', { openedAt: 200 }), saved('online', 'online')],
      list('practice', [sitting('played', 1, { latest: true })]),
      'practice', now,
    );
    expect(rows.map(row => [row.row, row.key])).toEqual([['no-hands', 'new'], ['no-hands', 'old'], ['unreadable', 'broken'], ['sitting', 'played/1']]);
    expect(rows[0]).toMatchObject({ row: 'no-hands', kind: 'practice', name: '6-max Hold’em', status: 'Practice', action: 'Continue', label: 'Continue: 6-max Hold’em, 10 / 20 blinds, no hands yet' });
  });

  it('knows a table has Hands from the whole list, even when its Sittings are on a later page, and leaves out a Closed Table with none', () => {
    const later: Sittings = { ...list('practice', []), total: 11, tableSessionIds: ['far'] };
    expect(ledgerRows([saved('far', 'practice'), saved('shut', 'practice', { left: true, closed: true })], later, 'practice', now)).toEqual([]);
  });

  it('shows a table’s ante beside its blinds', () => {
    const [row] = ledgerRows([saved('a', 'practice', { stakes: { ...stakes, ante: 5 } })], list('practice', [sitting('a', 1, { latest: true })]), 'practice', now);
    expect(row).toMatchObject({ blinds: '10 / 20', ante: '5' });
  });
});

describe('the Played column', () => {
  it('gives the day, then the span from the first completed Hand to the last, and how long it lasted', () => {
    expect(playedLabel(at(28, 19, 5), at(28, 21, 20), now)).toEqual({ day: 'Today', span: '19:05–21:20 · 2 h 15 min' });
    expect(playedLabel(at(27, 9, 0), at(27, 9, 40), now)).toEqual({ day: 'Yesterday', span: '09:00–09:40 · 40 min' });
    expect(playedLabel(at(21, 20, 0), at(21, 22, 0), now)).toEqual({ day: 'Sat 21 Nov', span: '20:00–22:00 · 2 h' });
    expect(playedLabel(new Date(2025, 11, 31, 23, 50).getTime(), new Date(2026, 0, 1, 0, 30).getTime(), now)).toEqual({ day: 'Wed 31 Dec 2025', span: '23:50–00:30 · 40 min' });
  });

  it('gives a Sitting of one moment its time alone', () => {
    expect(playedLabel(at(28, 19, 5), at(28, 19, 5), now)).toEqual({ day: 'Today', span: '19:05' });
    expect(playedLabel(at(28, 19, 5), at(28, 19, 5) + 50_000, now)).toEqual({ day: 'Today', span: '19:05' });
  });
});

describe('the Result column', () => {
  it('gives the net result in big blinds at the table’s big blind, signed, the same whether up or down', () => {
    expect(resultLabel(190, 20)).toBe('+9.5 BB');
    expect(resultLabel(-10, 20)).toBe('−0.5 BB');
    expect(resultLabel(0, 20)).toBe('0 BB');
    expect(resultLabel(-25_000, 20)).toBe('−1,250 BB');
    expect(resultLabel(7, 3)).toBe('+2.3 BB');
    expect(resultLabel(-1, 100)).toBe('0 BB');
  });
});

describe('Show earlier Sittings', () => {
  it('joins the pages loaded so far into one list, the newest page saying how many there are', () => {
    const page = (offset: number, numbers: number[], total = 12): Sittings => ({ mode: 'practice', total, offset, sittings: numbers.map(n => sitting('p', n)), tableSessionIds: ['p'] });
    const joined = joinedPages([page(0, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]), page(10, [2, 1])]);
    expect(joined).toMatchObject({ total: 12, offset: 0, tableSessionIds: ['p'] });
    expect(joined.sittings.map(s => s.number)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });
});
