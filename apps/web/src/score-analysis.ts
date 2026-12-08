import type { SessionsScoreAnalysis } from '@poker/contracts';
import type { Followed } from './request-progress.js';
import { progressFigures } from './summary-figures.js';

/**
 * A score range waiting for analysis on the Practice and Online pages (ADR-0042, keeping ADR-0041's rule), pure. The
 * Sessions reads apply the other filters at once and report `scoreAnalysis` while a Decision Score or Action Rank Score
 * range waits; the line under the filter row says so, and the counts and dimming tighten when it is complete.
 */

/** What the line under the filter row says while a score range has not applied: Analyzing with its fraction, or Error with Retry. */
export interface ScoreAnalysisLine {
  /** "Analyzing 340 / 2,000", or "Error". */
  readonly state: string;
  readonly note: string;
  /** How much of the analysis has succeeded, 0 to 1, while it runs. */
  readonly fraction?: number;
  /** Whether Retry is offered: only after a failure. */
  readonly retry: boolean;
}
/** The line for a read's score analysis; nothing with no score range, and nothing once the range has applied. */
export function scoreAnalysisLine(analysis: SessionsScoreAnalysis | undefined): ScoreAnalysisLine | undefined {
  if (!analysis || analysis.status === 'complete') return undefined;
  const { state, fraction } = progressFigures(analysis);
  return analysis.status === 'error'
    ? { state: state!, note: 'Some analyses failed, so your score range hasn’t applied. Trying again analyzes only those.', retry: true }
    : { state: state!, note: 'Your score range applies once every analysis has finished.', fraction: fraction!, retry: false };
}
/**
 * A read's score analysis as the Trainer follows it on the user channel (`sessions-scored`): its count rises with
 * `progress` while it is Analyzing, and its completion or failure notice has the read made again.
 */
export const followedScoreAnalysis: Followed<SessionsScoreAnalysis> = {
  resource: 'sessions-scored',
  pending: analysis => analysis.status === 'pending',
  settled: analysis => analysis.status !== 'pending',
  count: analysis => analysis.progress,
  withCount: (analysis, progress) => ({ ...analysis, progress }),
};
