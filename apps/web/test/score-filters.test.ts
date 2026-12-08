import { describe, expect, it } from 'vitest';
import { highestProbabilityPlayingStrategy, type SessionsScoreAnalysis, historyFilterParams } from '@poker/contracts';
import { handFilterLabels, handFilterOfSearch, handFilterSize, handsSearchOf, scoreText, withHandFilter, withScore } from '../src/hand-filters.js';
import { followedScoreAnalysis, scoreAnalysisLine } from '../src/score-analysis.js';
import { afterProgress } from '../src/request-progress.js';
import { modePageSearch } from '../src/session-sheet.js';

// The Decision Score and Action Rank Score ranges in a Session's sheet (ADR-0042, keeping ADR-0041's rule).
const table = '6b0f2a54-3c1e-4f0a-9d57-2f8f1d7a9c10';
const analysis = (status: 'pending' | 'complete', succeeded: number, total: number): SessionsScoreAnalysis =>
  ({ requestId: 'r1', attemptId: 'a1', referenceStrategy: highestProbabilityPlayingStrategy, status, progress: { succeeded, total } });

describe('the score ranges in the address', () => {
  it("use the history filter's address keys, on a 0 to 1 scale, and reading them back gives the same filter", () => {
    const filter = { street: ['river'], decisionScore: { min: 0.5 }, actionRankScore: { min: 0.2, max: 0.8 } } as const;
    expect(handsSearchOf(filter)).toEqual({ street: 'river', decisionScoreMin: 0.5, actionRankScoreMin: 0.2, actionRankScoreMax: 0.8 });
    expect(handFilterOfSearch(handsSearchOf(filter))).toEqual(filter);
    expect(historyFilterParams(filter)).toEqual({ street: 'river', decisionScoreMin: '0.5', actionRankScoreMin: '0.2', actionRankScoreMax: '0.8' });
  });

  it('round-trip in the mode page address beside the Session filters and the open Session, and clear with the hand filters', () => {
    const address = modePageSearch({ tables: table, session: `${table}:2`, decisionScoreMin: '0.5', decisionScoreMax: '0.9', actionRankScoreMax: '0.3', potMin: '2' });
    expect(address).toEqual({ tables: table, session: `${table}:2`, potMin: 2, decisionScoreMin: 0.5, decisionScoreMax: 0.9, actionRankScoreMax: 0.3 });
    expect(modePageSearch(address)).toEqual(address);
    expect(handFilterOfSearch(address)).toEqual({ pot: { min: 2 }, decisionScore: { min: 0.5, max: 0.9 }, actionRankScore: { max: 0.3 } });
    expect(withHandFilter(address, {})).toEqual({ tables: table, session: `${table}:2` });
  });
});

describe('choosing a score range', () => {
  it('sets either edge from a field out of 100, keeps it within 0 to 100, and drops the range when both edges are cleared', () => {
    const from = withScore({}, 'decisionScore', 'min', '50');
    expect(from).toEqual({ decisionScore: { min: 0.5 } });
    expect(withScore(from, 'decisionScore', 'max', '150')).toEqual({ decisionScore: { min: 0.5, max: 1 } });
    expect(withScore(from, 'actionRankScore', 'max', '33.3')).toEqual({ decisionScore: { min: 0.5 }, actionRankScore: { max: 0.333 } });
    expect(withScore(from, 'decisionScore', 'max', 'abc')).toEqual(from);
    expect(withScore(from, 'decisionScore', 'min', '-5')).toEqual(from);
    expect(withScore(from, 'decisionScore', 'min', '')).toEqual({});
  });

  it('shows each edge as a number out of 100, and nothing for an open edge', () => {
    const filter = { decisionScore: { min: 0.505 }, actionRankScore: { max: 1 } };
    expect([scoreText(filter, 'decisionScore', 'min'), scoreText(filter, 'decisionScore', 'max'), scoreText(filter, 'actionRankScore', 'max')]).toEqual(['50.5', '', '100']);
  });

  it('counts each range as one choice, on More and on the chip above the ledger', () => {
    expect(handFilterLabels({ pot: { min: 1 }, decisionScore: { min: 0.5 } }).more).toBe('More · 2');
    expect(handFilterLabels({ actionRankScore: { max: 0.5 } }).more).toBe('More · 1');
    expect(handFilterSize({ street: ['river'], decisionScore: { min: 0.5 }, actionRankScore: { max: 0.5 } })).toBe(3);
  });
});

describe('a score range waiting for analysis', () => {
  it('says Analyzing n / total and that the range has not applied yet, with the fraction done', () => {
    expect(scoreAnalysisLine(analysis('pending', 340, 2000))).toEqual({ state: 'Analyzing 340 / 2,000', note: 'Your score range applies once every analysis has finished.', fraction: 0.17, retry: false });
    expect(scoreAnalysisLine(analysis('pending', 0, 0))).toMatchObject({ state: 'Analyzing 0 / 0', fraction: 0 });
  });

  it('says Error with Retry once an analysis has failed, and nothing once every analysis has succeeded', () => {
    const failed: SessionsScoreAnalysis = { ...analysis('pending', 5, 6), status: 'error', error: { code: 'failed', message: 'The strategy failed.' } };
    expect(scoreAnalysisLine(failed)).toEqual({ state: 'Error', note: 'Some analyses failed, so your score range hasn’t applied. Trying again analyzes only those.', retry: true });
    expect(scoreAnalysisLine(analysis('complete', 6, 6))).toBeUndefined();
    expect(scoreAnalysisLine(undefined)).toBeUndefined();
  });

  it('takes a higher count from the user channel while Analyzing, and none once decided', () => {
    const update = (succeeded: number) => ({ type: 'progress' as const, progress: [{ resource: 'sessions-scored' as const, requestId: 'r1', succeeded, total: 6 }] });
    expect(afterProgress(followedScoreAnalysis, analysis('pending', 2, 6), update(4))?.progress).toEqual({ succeeded: 4, total: 6 });
    expect(afterProgress(followedScoreAnalysis, analysis('pending', 4, 6), update(3))?.progress).toEqual({ succeeded: 4, total: 6 });
    expect(afterProgress(followedScoreAnalysis, analysis('complete', 6, 6), update(5))?.progress).toEqual({ succeeded: 6, total: 6 });
    expect(afterProgress(followedScoreAnalysis, analysis('pending', 2, 6), { type: 'progress', progress: [{ resource: 'sessions-summary', requestId: 'r1', succeeded: 5, total: 6 }] })?.progress).toEqual({ succeeded: 2, total: 6 });
  });
});
