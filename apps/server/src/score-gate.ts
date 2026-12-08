import { hasScoreFilter, type HistoryFilter, type SessionsScoreAnalysis } from '@poker/contracts';
import { scoreCandidates, sessionHands, type DecisionScores } from '@poker/research';
import type { FrozenEvaluationInput } from './analysis.js';
import { captureEvaluation } from './capture-evaluation.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';
import type { createScoreGateRequests } from './score-gate-requests.js';
import type { TrainerConfigurations } from './trainer-configuration.js';

/** One table a Sessions read covers: the table as read, and the numbers of its Sessions whose Hands the read lists or counts. */
export interface GatedTable { readonly table: ReadableTable; readonly sessions: () => readonly number[] }
/** A read's hand filters with their score ranges gated: what to report, and the scores to filter with once decided. */
export interface ScoreGated {
  /** Only with a score range: how far the analysis the range waits on has got. */
  readonly scoreAnalysis?: SessionsScoreAnalysis;
  /**
   * The scores to pass to Research's Session reads (`tableSessions`, `sessionHands`, `admittedHand`) at a table: given
   * only once every analysis has succeeded, so until then the score ranges are ignored and the other filters apply alone.
   */
  scoresAt(tableId: string): DecisionScores | undefined;
}
/** What a read reports of its gate: the score analysis its range waits on, when it has one. */
export const scoreAnalysisOf = (gated: ScoreGated): { readonly scoreAnalysis?: SessionsScoreAnalysis } => gated.scoreAnalysis ? { scoreAnalysis: gated.scoreAnalysis } : {};
/** The gate, as the Sessions reads use it. */
export type ScoreGate = ReturnType<typeof createScoreGate>;

/**
 * The one rule every Sessions read applies its hand filters by (ADR-0042, keeping ADR-0041's): the recorded-fact
 * filters apply at once, and a Decision Score or Action Rank Score range only once every analysis of the decisions the
 * other filters admit in the Sessions the read covers has succeeded. Those decisions are frozen for analysis under the
 * User's Reference Strategy now, and followed as one score analysis request
 * (`createScoreGateRequests`'s gate), reused for as long as the set stays the same. A read calls `gate` with the
 * tables and Sessions it covers, then passes `scoresAt` to Research and reports `scoreAnalysis`.
 */
export function createScoreGate({ scoreRequests, trainerConfigurations }: { readonly scoreRequests: Pick<ReturnType<typeof createScoreGateRequests>, 'gate'>; readonly trainerConfigurations: Pick<TrainerConfigurations, 'studyStrategy'> }) {
  return {
    async gate(userId: string, filter: HistoryFilter, tables: readonly GatedTable[]): Promise<ScoreGated> {
      if (!hasScoreFilter(filter)) return { scoresAt: () => undefined };
      const referenceStrategy = await trainerConfigurations.studyStrategy(userId);
      const members: FrozenEvaluationInput[] = [];
      for (const { table, sessions } of tables) {
        const hands = completedHands(table), viewer = historyViewer(table), current = table.game.forParticipant(table.participantId).getView();
        for (const number of sessions()) {
          for (const decisionId of scoreCandidates(sessionHands(hands, viewer, number, filter) ?? [])) {
            const input = captureEvaluation(table, table.participantId, decisionId, referenceStrategy, current);
            if (input?.acceptedAction) members.push(input);
          }
        }
      }
      const { state, scores } = scoreRequests.gate({ userId, referenceStrategy, members });
      return { scoreAnalysis: state, scoresAt: tableId => scores && (decisionId => scores(tableId, decisionId)) };
    },
  };
}
