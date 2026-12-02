import { describe, expect, it } from 'vitest';
import { baselinePlayingStrategy, defaultConfiguration, defaultTrainerConfiguration, type ObservableTableSession, type TableHistoryHand, type TableSchedule } from '@poker/contracts';
import { completedLabel, handRows, historyPageSize, historyStanding, neighbourHands, pagedRows, returnBar, scopedRows } from '../src/table-history.js';
import { summaryFigures } from '../src/summary-figures.js';

const hand = (change: Partial<TableHistoryHand> = {}): TableHistoryHand => ({
  handId: 'hand-37', handNumber: 37, completedAt: Date.UTC(2026, 10, 22, 14, 5), viewerDealtIn: true, showdown: true, board: ['As', 'Kd', '7c', '2h', 'Tc'],
  dealtIn: [{ participantId: 'you', name: 'Alex', holeCards: ['Ah', 'Qs'] }, { participantId: 'rex', name: 'Rex', holeCards: ['9d', '9s'] }],
  payouts: [{ participantId: 'you', amount: 140 }], ...change,
});

describe('the Table History ledger rows', () => {
  it('number each Hand with the table-wide number and list the newest first', () => {
    const rows = handRows([hand({ handId: 'hand-36', handNumber: 36 }), hand()], 'you', 20);
    expect(rows.map(row => [row.key, row.label])).toEqual([['hand-37', 'Hand 37'], ['hand-36', 'Hand 36']]);
  });
  it('give the viewer’s own cards, count who was dealt in, and set a showdown’s cards beside the winner who showed them', () => {
    const [row] = handRows([hand({ dealtIn: [{ participantId: 'you', name: 'Alex', holeCards: ['Ah', 'Qs'] }, { participantId: 'rex', name: 'Rex', holeCards: ['9d', '9s'] }, { participantId: 'mo', name: 'Mo' }], payouts: [{ participantId: 'rex', amount: 140 }] })], 'you', 20);
    expect(row).toMatchObject({ players: 3, holeCards: ['Ah', 'Qs'], winners: [{ participantId: 'rex', name: 'Rex', amount: '7 BB', cards: ['9d', '9s'] }], alsoShown: [] });
  });
  it('list the cards a showdown revealed of anyone else who did not win, and never the viewer’s own as shown', () => {
    const [row] = handRows([hand({ dealtIn: [{ participantId: 'you', name: 'Alex', holeCards: ['Ah', 'Qs'] }, { participantId: 'rex', name: 'Rex', holeCards: ['9d', '9s'] }, { participantId: 'mo', name: 'Mo', holeCards: ['2c', '2d'] }] })], 'you', 20);
    expect(row!.winners).toEqual([{ participantId: 'you', name: 'You', amount: '7 BB' }]);
    expect(row!.alsoShown).toEqual([{ participantId: 'rex', name: 'Rex', cards: ['9d', '9s'] }, { participantId: 'mo', name: 'Mo', cards: ['2c', '2d'] }]);
  });
  it('name each winner once, the viewer as "You", with their share in big blinds', () => {
    const [row] = handRows([hand({ showdown: false, dealtIn: [{ participantId: 'you', name: 'Alex', holeCards: ['Ah', 'Qs'] }, { participantId: 'rex', name: 'Rex' }], payouts: [{ participantId: 'rex', amount: 60 }, { participantId: 'rex', amount: 20 }, { participantId: 'you', amount: 30 }] })], 'you', 20);
    expect(row!.winners).toEqual([{ participantId: 'rex', name: 'Rex', amount: '4 BB' }, { participantId: 'you', name: 'You', amount: '1.5 BB' }]);
    expect(row!.ending).toBe('No showdown');
  });
  it('give the viewer’s net result in signed big blinds, as the Sittings ledger does', () => {
    expect(handRows([hand({ viewerNet: 70 })], 'you', 20)[0]!.result).toBe('+3.5 BB');
    expect(handRows([hand({ viewerNet: -40 })], 'you', 20)[0]!.result).toBe('−2 BB');
    expect(handRows([hand({ viewerNet: 0 })], 'you', 20)[0]!.result).toBe('0 BB');
  });
  it('give a Watched Hand no cards of the viewer’s and no result', () => {
    const [row] = handRows([hand({ viewerDealtIn: false, dealtIn: [{ participantId: 'rex', name: 'Rex', holeCards: ['9d', '9s'] }, { participantId: 'mo', name: 'Mo', holeCards: ['2c', '2d'] }], payouts: [{ participantId: 'rex', amount: 70 }, { participantId: 'mo', amount: 70 }] })], 'you', 20);
    expect(row).toMatchObject({ dealtIn: false, holeCards: undefined, result: undefined, ending: 'Showdown', alsoShown: [] });
    expect(row!.winners.map(winner => `${winner.name} ${winner.amount} ${winner.cards?.join(' ')}`)).toEqual(['Rex 3.5 BB 9d 9s', 'Mo 3.5 BB 2c 2d']);
  });
});

describe('the Table History row of the Hand being replayed', () => {
  const before = (concealed: string | undefined) => handRows([hand({ handId: 'hand-36', handNumber: 36 }), hand({ viewerNet: 70 })], 'you', 20, concealed);
  it('shows only its number, completion time, how many were dealt in and the viewer’s own cards until its result step: no board, winners, shown cards or result', () => {
    const [selected] = before('hand-37');
    expect(selected).toEqual({ key: 'hand-37', handNumber: 37, label: 'Hand 37', completed: completedLabel(Date.UTC(2026, 10, 22, 14, 5)), players: 2, dealtIn: true, concealed: true,
      holeCards: ['Ah', 'Qs'], board: undefined, winners: [], alsoShown: [], ending: undefined, result: undefined });
  });
  it('shows its board, winners, shown cards and result at the result step', () => {
    const [selected] = before(undefined);
    expect(selected).toMatchObject({ concealed: false, holeCards: ['Ah', 'Qs'], board: ['As', 'Kd', '7c', '2h', 'Tc'], ending: 'Showdown', result: '+3.5 BB' });
    expect(selected!.winners).toEqual([{ participantId: 'you', name: 'You', amount: '7 BB' }]);
    expect(selected!.alsoShown).toEqual([{ participantId: 'rex', name: 'Rex', cards: ['9d', '9s'] }]);
  });
  it('leaves every other Hand’s row as it is, whether or not one is concealed', () => {
    expect(before('hand-37')[1]).toEqual(before(undefined)[1]);
    expect(before('hand-37')[1]).toMatchObject({ concealed: false, board: ['As', 'Kd', '7c', '2h', 'Tc'], ending: 'Showdown' });
  });
});

describe('which Hands the Table History ledger lists', () => {
  const rows = handRows([hand({ handId: 'hand-35', handNumber: 35 }), hand({ handId: 'hand-36', handNumber: 36, viewerDealtIn: false }), hand()], 'you', 20);
  it('lists every Hand, or only those the viewer was dealt into', () => {
    expect(scopedRows(rows, 'all', undefined).map(row => row.handNumber)).toEqual([37, 36, 35]);
    expect(scopedRows(rows, 'dealt-in', undefined).map(row => row.handNumber)).toEqual([37, 35]);
  });
  it('keeps a Watched Hand that is open in the replay, so choosing "Dealt in" never closes it', () => {
    expect(scopedRows(rows, 'dealt-in', 'hand-36').map(row => row.handNumber)).toEqual([37, 36, 35]);
  });
});

describe('the Table History ledger’s pages', () => {
  const many = handRows(Array.from({ length: 120 }, (_, index) => hand({ handId: `hand-${index + 1}`, handNumber: index + 1 })), 'you', 20);
  it('draws the newest fifty first, and says how many "Show earlier hands" draws next', () => {
    const page = pagedRows(many, historyPageSize, undefined);
    expect(page.rows.map(row => row.handNumber).slice(0, 2)).toEqual([120, 119]);
    expect(page.rows).toHaveLength(50);
    expect(page.earlier).toBe(50);
    expect(pagedRows(many, 100, undefined).earlier).toBe(20);
    expect(pagedRows(many, 150, undefined)).toMatchObject({ earlier: 0 });
  });
  it('always draws as far back as the open Hand, wherever it is', () => {
    const page = pagedRows(many, historyPageSize, 'hand-3');
    expect(page.rows.at(-1)!.handNumber).toBe(3);
    expect(page.earlier).toBe(2);
  });
});

describe('previous and next Hand', () => {
  const rows = handRows([hand({ handId: 'hand-35', handNumber: 35 }), hand({ handId: 'hand-36', handNumber: 36 }), hand()], 'you', 20);
  it('go to the Hand played before and after the open one', () => {
    const { previous, next } = neighbourHands(rows, 'hand-36');
    expect([previous?.handNumber, next?.handNumber]).toEqual([35, 37]);
  });
  it('stop at the first and the latest Hand, and go nowhere when the ledger does not list the open Hand', () => {
    expect(neighbourHands(rows, 'hand-35')).toEqual({ next: rows[1] });
    expect(neighbourHands(rows, 'hand-37')).toEqual({ previous: rows[1] });
    expect(neighbourHands(rows, 'hand-99')).toEqual({});
    expect(neighbourHands(rows, undefined)).toEqual({});
  });
  it('step over the Watched Hands the ledger does not list', () => {
    const listed = scopedRows(handRows([hand({ handId: 'hand-35', handNumber: 35 }), hand({ handId: 'hand-36', handNumber: 36, viewerDealtIn: false }), hand()], 'you', 20), 'dealt-in', 'hand-37');
    expect(neighbourHands(listed, 'hand-37').previous?.handNumber).toBe(35);
  });
});

describe('why a viewer of Table History cannot play there', () => {
  const list = { tableSessionId: 't', viewerParticipantId: 'you', mode: 'online' as const, seatCount: 6, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, hands: [] };
  it('says nothing to a Participant still at the table', () => {
    expect(historyStanding(list)).toBeUndefined();
  });
  it('tells a former Participant that every Hand stays readable, those after they left included, and the Join Link returns them', () => {
    expect(historyStanding({ ...list, left: true })).toEqual({ kind: 'left', title: 'You’re no longer at this table.', detail: 'Every hand stays here for you, including hands played after you left. Its Join Link returns you to play.' });
  });
  it('makes clear that nobody can join or play at a Closed Table', () => {
    expect(historyStanding({ ...list, left: true, closed: true })).toEqual({ kind: 'closed', title: 'This table is closed.', detail: 'Nobody can join or play here again. Its hands stay here for everyone who played.' });
  });
});

describe('a Hand’s completion time', () => {
  it('reads as a date and time in the given zone', () => {
    expect(completedLabel(Date.UTC(2026, 10, 22, 14, 5), 'UTC')).toBe('Nov 22, 2:05 PM');
  });
});

const now = 1_000_000;
function table(change: { window?: TableSchedule['actionWindow']; seat?: number | null } = {}): ObservableTableSession {
  const seat = change.seat === undefined ? 2 : change.seat;
  return {
    tableSessionId: 't1', mode: 'online', options: { actionTimeLimitSeconds: 30, allowLiveAnalysis: true }, viewerParticipantId: 'you', ownerParticipantId: 'sam',
    pokerRevision: 1, sessionRevision: 1, trainerConfiguration: defaultTrainerConfiguration, inspection: { adminMode: false, completedHands: [] },
    schedule: { phases: [], actionWindow: change.window ?? null }, serverTime: now, pendingChanges: [], bindings: [],
    view: { configuration: defaultConfiguration, history: [], state: { status: 'active-hand', handId: 'hand-2', decisionId: 'hand-2/decision-1', buttonSeat: 1, board: [], pots: [], actorId: 'you', legalActions: [],
      participants: [{ participantId: 'you', seat, stack: 1000, sittingOut: false }] } },
  } as unknown as ObservableTableSession;
}
const window = (deadlineAt?: number): TableSchedule['actionWindow'] => ({ participantId: 'you', decisionId: 'hand-2/decision-1', opensAt: now - 1000, ...(deadlineAt !== undefined ? { deadlineAt } : {}) });

describe('the "Your turn — return" bar', () => {
  it('appears when the viewer’s Action Window is open, naming the table to return to and the seconds left to act', () => {
    expect(returnBar(table({ window: window(now + 12_300) }), now)).toEqual({ href: '/online/t1', countdown: 13 });
  });
  it('has no countdown where the decision has no Action Deadline, and never pauses one that has', () => {
    expect(returnBar(table({ window: window() }), now)).toEqual({ href: '/online/t1' });
    expect(returnBar(table({ window: window(now + 3000) }), now + 2000)).toEqual({ href: '/online/t1', countdown: 1 });
  });
  it('does not appear before the window opens, after its deadline, without a window, or for a Participant without a Seat', () => {
    expect(returnBar(table({ window: { ...window(now + 30_000)!, opensAt: now + 500 } }), now)).toBeUndefined();
    expect(returnBar(table({ window: window(now + 100) }), now + 200)).toBeUndefined();
    expect(returnBar(table(), now)).toBeUndefined();
    expect(returnBar(table({ window: window(), seat: null }), now)).toBeUndefined();
  });
});

describe('a table’s Score Summary figures', () => {
  const base = { ok: true, tableSessionId: 't', requestId: 'r', attemptId: 'a', capturedPokerRevision: 1, decisionIds: [], referenceStrategy: baselinePlayingStrategy, scope: 'table-session', progress: { succeeded: 0, total: 0 } } as const;
  it('gives both means out of 100 only once complete, and never a partial mean', () => {
    expect(summaryFigures({ ...base, progress: { succeeded: 4, total: 4 }, decisionCount: 4, status: 'complete', averages: { decisionScore: 0.325, actionRankScore: 0.375 } })).toEqual({ decisionScore: '32.5', actionRankScore: '37.5', count: '4 decisions', state: undefined });
    expect(summaryFigures({ ...base, progress: { succeeded: 0, total: 1 }, decisionCount: 1, status: 'pending' })).toEqual({ decisionScore: '—', actionRankScore: '—', count: '1 decision', state: 'Analyzing 0 / 1', fraction: 0 });
    expect(summaryFigures({ ...base, progress: { succeeded: 340, total: 2000 }, decisionCount: 2000, status: 'pending' })).toMatchObject({ state: 'Analyzing 340 / 2,000', fraction: 0.17 });
    expect(summaryFigures({ ...base, progress: { succeeded: 2, total: 3 }, decisionCount: 3, status: 'error', error: { code: 'failed', message: 'x' } })).toMatchObject({ decisionScore: '—', state: 'Error' });
    expect(summaryFigures({ ...base, decisionCount: 0, status: 'empty' })).toEqual({ decisionScore: '—', actionRankScore: '—', count: 'No decisions', state: undefined });
  });
});
