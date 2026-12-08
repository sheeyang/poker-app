import { describe, expect, it } from 'vitest';
import { baselinePlayingStrategy, decodeHistoryFilter, highestProbabilityPlayingStrategy, strategyToken, type HistoryScoreSummary, type Session, type SessionHand, type SessionsSummary } from '@poker/contracts';
import { followedSessionsSummary, scoredDecisions, summaryBreakdowns, summaryBucketLabel, summaryFilter, summaryOfSearch, summarySearch, withSummaryBreakdown, withSummaryCompare, withSummaryOpen } from '../src/session-summaries.js';
import { handRow, modePageSearch } from '../src/session-sheet.js';

const table = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10', other = '0c4e1b77-9a2d-4c3e-8f10-5b6a7d8e9f01';
const compared = [baselinePlayingStrategy, highestProbabilityPlayingStrategy];

describe("the Score Summaries in the page's address", () => {
  it('round-trips which summaries are open, each one’s breakdown and the compared Strategies', () => {
    let search = withSummaryOpen({}, 'all', true);
    search = withSummaryOpen(search, 'session', true);
    search = withSummaryBreakdown(search, 'all', 'table');
    search = withSummaryBreakdown(search, 'session', 'street');
    search = withSummaryCompare(search, compared);
    expect(search).toEqual({ summarize: 'all,session', breakdown: 'table', sessionBreakdown: 'street', compare: compared.map(strategyToken).join(',') });
    // What the route keeps of it, read back.
    expect(summaryOfSearch(summarySearch(search))).toEqual({ all: { open: true, breakdown: 'table' }, session: { open: true, breakdown: 'street' }, compared });
  });

  it('closes a summary and clears a breakdown or the compared Strategies, keeping the rest', () => {
    const search = { summarize: 'all,session', breakdown: 'action', sessionBreakdown: 'position', compare: strategyToken(baselinePlayingStrategy), session: `${table}:2` } as const;
    expect(withSummaryOpen(search, 'all', false)).toEqual({ summarize: 'session', breakdown: 'action', sessionBreakdown: 'position', compare: strategyToken(baselinePlayingStrategy), session: `${table}:2` });
    expect(withSummaryOpen(withSummaryOpen(search, 'all', false), 'session', false)).not.toHaveProperty('summarize');
    expect(withSummaryBreakdown(search, 'session', undefined)).not.toHaveProperty('sessionBreakdown');
    expect(withSummaryCompare(search, [])).not.toHaveProperty('compare');
  });

  it('keeps nothing it does not offer: Mode, a Table breakdown of one Session, unknown Strategies and summaries', () => {
    expect(summarySearch({ summarize: 'every,all', breakdown: 'mode', sessionBreakdown: 'table', compare: 'nope' })).toEqual({ summarize: 'all' });
    expect(summaryOfSearch({ breakdown: 'mode' })).toEqual({ all: { open: false }, session: { open: false }, compared: [] });
    expect(withSummaryBreakdown({}, 'session', 'table')).toEqual({});
  });

  it('is kept by the mode pages beside the Session filters and the open Session', () => {
    const search = { tables: table, result: 'won', session: `${table}:2`, summarize: 'all', breakdown: 'table', sessionBreakdown: 'action', compare: strategyToken(baselinePlayingStrategy), junk: 1 };
    expect(modePageSearch(search)).toEqual({ tables: table, result: 'won', session: `${table}:2`, summarize: 'all', breakdown: 'table', sessionBreakdown: 'action', compare: strategyToken(baselinePlayingStrategy) });
  });

  it('is kept by the mode pages with the hand filters too: one address round-trips the Session filters, hand filters, summaries and open Session', () => {
    const address = modePageSearch({ tables: table, result: 'won', street: 'flop,river', position: 'BTN', action: 'call', potMin: '2', potMax: '40', session: `${table}:2`, summarize: 'all', sessionBreakdown: 'street', junk: 1 });
    expect(address).toEqual({ tables: table, result: 'won', street: 'flop,river', position: 'BTN', action: 'call', potMin: 2, potMax: 40, session: `${table}:2`, summarize: 'all', sessionBreakdown: 'street' });
    expect(modePageSearch(address)).toEqual(address);
    expect(summaryFilter(decodeHistoryFilter(address))).toMatchObject({ tables: [table], result: 'won', street: ['flop', 'river'], position: ['BTN'], action: ['call'], pot: { min: 2, max: 40 } });
  });
});

describe('what a Sessions summary covers and shows', () => {
  it('offers Street, Position, Action and Table for Summarize all, and no Table for one Session', () => {
    expect(summaryBreakdowns('all')).toEqual([{ value: 'street', label: 'Street' }, { value: 'position', label: 'Position' }, { value: 'action', label: 'Action' }, { value: 'table', label: 'Table' }]);
    expect(summaryBreakdowns('session').map(each => each.label)).toEqual(['Street', 'Position', 'Action']);
  });

  it('names each bucket as the filters do, and a table bucket by its table', () => {
    const names = new Map([[table, '6-max Hold’em · 10 / 20']]);
    const tableName = (id: string) => names.get(id);
    expect(summaryBucketLabel('table', table, tableName)).toBe('6-max Hold’em · 10 / 20');
    expect(summaryBucketLabel('table', other, tableName)).toBe('Table');
    expect(summaryBucketLabel('street', 'preflop', tableName)).toBe('Preflop');
    expect(summaryBucketLabel('action', 'raise', tableName)).toBe('Raise');
    expect(summaryBucketLabel('position', 'BTN/SB', tableName)).toBe('BTN/SB');
  });

  const session = { tableId: table, startedAt: 1_000, endedAt: 9_000 } as Session;
  it('asks Summarize all for the listed Sessions with the hand filters, and Summarize this Session for its table and span with the hand filters', () => {
    const filter = { tables: [table, other], window: { min: 0, max: 50_000 }, result: 'lost' as const, street: ['river' as const], action: ['call' as const], pot: { min: 10 } };
    expect(summaryFilter(filter)).toEqual(filter);
    expect(summaryFilter(filter, session)).toEqual({ street: ['river'], action: ['call'], pot: { min: 10 }, tables: [table], window: { min: 1_000, max: 9_000 } });
    expect(summaryFilter({}, session)).toEqual({ tables: [table], window: { min: 1_000, max: 9_000 } });
  });
});

const summary = (status: HistoryScoreSummary['status'], decisions?: SessionsSummary['decisions']): SessionsSummary => ({
  ok: true, requestId: 'r', attemptId: 'a', mode: 'practice', filter: {}, referenceStrategy: highestProbabilityPlayingStrategy,
  summary: (status === 'complete' ? { status, decisionCount: 2, progress: { succeeded: 2, total: 2 }, averages: { decisionScore: 0.5, actionRankScore: 0.5 } } : status === 'error' ? { status, progress: { succeeded: 1, total: 2 }, error: { code: 'failed', message: 'x' } } : { status, progress: { succeeded: 1, total: 2 } }) as HistoryScoreSummary,
  ...(decisions ? { decisions } : {}),
});
const hand: SessionHand = {
  handId: 'hand-12', handNumber: 12, completedAt: new Date(2026, 10, 28, 19, 7).getTime(), position: 'BTN', holeCards: ['As', 'Kd'], board: ['2c', '7h', 'Td'], net: 30,
  decisions: [
    { decisionId: 'hand-12/decision-1', step: 'decision-1', street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5 },
    { decisionId: 'hand-12/decision-4', step: 'decision-4', street: 'flop', action: { type: 'bet', betTo: 100 }, pot: 150, potBigBlinds: 7.5 },
  ],
};

describe("a decision's Decision Score in the sheet", () => {
  it('shows beside each decision a finished summary covers, out of 100, and nowhere else', () => {
    const scored = scoredDecisions([
      summary('complete', [{ tableId: table, decisionId: 'hand-12/decision-1', decisionScore: 0.916, actionRankScore: 1 }, { tableId: other, decisionId: 'hand-12/decision-4', decisionScore: 0.2, actionRankScore: 0.2 }]),
      undefined,
    ]);
    const row = handRow(hand, 20, scored(table));
    expect(row.decisions.map(decision => decision.score)).toEqual(['92', undefined]);
    expect(row.decisions[0]!.scoreLabel).toBe('Decision Score 92 out of 100');
  });

  it('shows nothing until a summary has finished, and a later summary adds the decisions it covers', () => {
    expect(handRow(hand, 20, scoredDecisions([summary('pending'), summary('error')])(table)).decisions.map(decision => decision.score)).toEqual([undefined, undefined]);
    const scored = scoredDecisions([
      summary('complete', [{ tableId: table, decisionId: 'hand-12/decision-1', decisionScore: 1, actionRankScore: 1 }]),
      summary('complete', [{ tableId: table, decisionId: 'hand-12/decision-4', decisionScore: 0, actionRankScore: 0 }]),
    ]);
    expect(handRow(hand, 20, scored(table)).decisions.map(decision => decision.score)).toEqual(['100', '0']);
    expect(handRow(hand, 20).decisions.map(decision => decision.score)).toEqual([undefined, undefined]);
  });
});

describe('a Sessions summary on the user channel', () => {
  it('is followed as the sessions-summary resource, its count moving while the whole set is Analyzing', () => {
    expect(followedSessionsSummary.resource).toBe('sessions-summary');
    expect(followedSessionsSummary.pending(summary('pending'))).toBe(true);
    expect(followedSessionsSummary.settled(summary('complete', []))).toBe(true);
    expect(followedSessionsSummary.withCount(summary('pending'), { succeeded: 2, total: 2 }).summary.progress).toEqual({ succeeded: 2, total: 2 });
  });
});
