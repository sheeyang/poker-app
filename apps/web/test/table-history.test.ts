import { describe, expect, it } from 'vitest';
import { baselinePlayingStrategy, defaultConfiguration, defaultTrainerConfiguration, type ObservableTableSession, type TableHistoryHand, type TableSchedule } from '@poker/contracts';
import { completedLabel, handRows, historyGroups, historyPageSize, historyStanding, neighbourHands, pagedRows, returnBar, scopedRows } from '../src/table-history.js';
import { clockTime, playedLabel } from '../src/sittings-ledger.js';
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
  it('give the viewer’s own cards and set a showdown’s cards beside the winner who showed them', () => {
    const [row] = handRows([hand({ dealtIn: [{ participantId: 'you', name: 'Alex', holeCards: ['Ah', 'Qs'] }, { participantId: 'rex', name: 'Rex', holeCards: ['9d', '9s'] }, { participantId: 'mo', name: 'Mo' }], payouts: [{ participantId: 'rex', amount: 140 }] })], 'you', 20);
    expect(row).toMatchObject({ holeCards: ['Ah', 'Qs'], winners: [{ participantId: 'rex', name: 'Rex', amount: '7 BB', cards: ['9d', '9s'] }], alsoShown: [] });
  });
  it('give the time it completed, the viewer’s Position, their Sitting and their decisions, each opening the Replay at its step, as a Sitting’s sheet lists them', () => {
    const [row] = handRows([hand({ position: 'BTN', sitting: 2, decisions: [
      { decisionId: 'hand-37/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 } },
      { decisionId: 'hand-37/decision-4', step: 'decision-4', street: 'flop', action: { type: 'bet', betTo: 100 } },
    ] })], 'you', 20, undefined, id => id === 'hand-37/decision-1' ? .734 : undefined);
    expect(row).toMatchObject({ handId: 'hand-37', time: clockTime(new Date(Date.UTC(2026, 10, 22, 14, 5))), position: 'BTN', sitting: 2 });
    expect(row!.decisions.map(decision => [decision.street, decision.step, decision.score])).toEqual([['Pre', 'decision-1', '73'], ['Flop', 'decision-4', undefined]]);
    expect(row).not.toHaveProperty('noDecision');
  });
  it('say "No decision" of a Hand the viewer was dealt into without deciding, and nothing of a Watched Hand', () => {
    expect(handRows([hand({ decisions: [] })], 'you', 20)[0]).toMatchObject({ decisions: [], noDecision: 'No decision' });
    expect(handRows([hand({ viewerDealtIn: false })], 'you', 20)[0]).not.toHaveProperty('noDecision');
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
    expect(row).toMatchObject({ dealtIn: false, decisions: [], ending: 'Showdown', alsoShown: [] });
    for (const absent of ['holeCards', 'position', 'sitting', 'result']) expect(row).not.toHaveProperty(absent);
    expect(row!.winners.map(winner => `${winner.name} ${winner.amount} ${winner.cards?.join(' ')}`)).toEqual(['Rex 3.5 BB 9d 9s', 'Mo 3.5 BB 2c 2d']);
  });
});

describe('the Table History row of the Hand being replayed', () => {
  const decisions = [{ decisionId: 'hand-37/decision-1', step: 'decision-1', street: 'preflop' as const, action: { type: 'call' as const } }];
  const before = (concealed: string | undefined) => handRows([hand({ handId: 'hand-36', handNumber: 36 }), hand({ viewerNet: 70, position: 'BB', sitting: 1, decisions })], 'you', 20, concealed);
  it('shows only its number, time, the viewer’s Position and own cards until its result step: no board, decisions, winners, shown cards or result', () => {
    const [selected] = before('hand-37');
    const completedAt = Date.UTC(2026, 10, 22, 14, 5);
    expect(selected).toEqual({ key: 'hand-37', handId: 'hand-37', handNumber: 37, label: 'Hand 37', completedAt, time: clockTime(new Date(completedAt)), dealtIn: true, concealed: true,
      position: 'BB', holeCards: ['Ah', 'Qs'], sitting: 1, decisions: [], winners: [], alsoShown: [], ending: undefined });
  });
  it('shows its board, winners, shown cards and result at the result step', () => {
    const [selected] = before(undefined);
    expect(selected).toMatchObject({ concealed: false, holeCards: ['Ah', 'Qs'], board: ['As', 'Kd', '7c', '2h', 'Tc'], ending: 'Showdown', result: '+3.5 BB' });
    expect(selected!.decisions.map(decision => decision.step)).toEqual(['decision-1']);
    expect(selected!.winners).toEqual([{ participantId: 'you', name: 'You', amount: '7 BB' }]);
    expect(selected!.alsoShown).toEqual([{ participantId: 'rex', name: 'Rex', cards: ['9d', '9s'] }]);
  });
  it('leaves every other Hand’s row as it is, whether or not one is concealed', () => {
    expect(before('hand-37')[1]).toEqual(before(undefined)[1]);
    expect(before('hand-37')[1]).toMatchObject({ concealed: false, board: ['As', 'Kd', '7c', '2h', 'Tc'], ending: 'Showdown' });
  });
});

describe('the Table History ledger’s dividers', () => {
  const minute = 60_000, start = Date.UTC(2026, 10, 22, 14, 0), now = start + 60 * minute;
  const at = (number: number, minutes: number, change: Partial<TableHistoryHand> = {}) => hand({ handId: `hand-${number}`, handNumber: number, completedAt: start + minutes * minute, ...change });
  const watched = { viewerDealtIn: false, dealtIn: [{ participantId: 'rex', name: 'Rex' }] };
  // Newest first: two Watched Hands after the viewer left, Sitting 2 with a Watched Hand inside its span, then Sitting 1.
  const hands = [at(7, 50, watched), at(6, 48, watched), at(5, 40, { sitting: 2 }), at(4, 35, watched), at(3, 30, { sitting: 2 }), at(2, 2, { sitting: 1 }), at(1, 0, { sitting: 1 })];
  const sittings = [
    { number: 2, startedAt: start + 30 * minute, endedAt: start + 40 * minute, handCount: 2, net: 240 },
    { number: 1, startedAt: start, endedAt: start + 2 * minute, handCount: 2, net: -40 },
  ];
  const groups = historyGroups(handRows(hands, 'you', 20), sittings, 20, now);
  it('put each run of Hands under its Sitting, a Watched Hand within a Sitting’s span included, and Watched Hands outside every Sitting under a Watched divider', () => {
    expect(groups.map(group => [group.kind, group.rows.map(row => row.handNumber)])).toEqual([['watched', [7, 6]], ['sitting', [5, 4, 3]], ['sitting', [2, 1]]]);
  });
  it('count a Sitting’s own Hands and result from the Sitting, as the Sittings ledger does, not the Watched Hands within it', () => {
    expect(groups[1]).toMatchObject({ kind: 'sitting', number: 2, played: playedLabel(start + 30 * minute, start + 40 * minute, now), hands: '2 hands', result: '+12 BB' });
    expect(groups[2]).toMatchObject({ number: 1, hands: '2 hands', result: '−2 BB' });
  });
  it('give a Watched divider the span and count of the Hands under it', () => {
    expect(groups[0]).toMatchObject({ kind: 'watched', played: playedLabel(start + 48 * minute, start + 50 * minute, now), hands: '2 hands' });
  });
  it('give a ledger with no Sittings one Watched divider', () => {
    expect(historyGroups(handRows([at(2, 1, watched)], 'you', 20), [], 20, now).map(group => [group.kind, group.hands])).toEqual([['watched', '1 hand']]);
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
  const list = { tableSessionId: 't', viewerParticipantId: 'you', mode: 'online' as const, seatCount: 6, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, hands: [], sittings: [] };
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
