import { hasScoreFilter, type HistoryFilter, type SittingsScoreAnalysis } from '@poker/contracts';
import { scoreCandidates, sittingHands, type DecisionScores } from '@poker/research';
import type { FrozenEvaluationInput } from './analysis.js';
import { captureEvaluation } from './capture-evaluation.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';
import type { createScoreFilteredHistory } from './score-filtered-history.js';
import type { TrainerConfigurations } from './trainer-configuration.js';

/** One table a Sittings read covers: the table as read, and the numbers of its Sittings whose Hands the read lists or counts. */
export interface GatedTable { readonly table: ReadableTable; readonly sittings: () => readonly number[] }
/** A read's hand filters with their score ranges gated: what to report, and the scores to filter with once decided. */
export interface ScoreGated {
  /** Only with a score range: how far the analysis the range waits on has got. */
  readonly scoreAnalysis?: SittingsScoreAnalysis;
  /**
   * The scores to pass to Research's Sitting reads (`tableSittings`, `sittingHands`, `admittedHand`) at a table: given
   * only once every analysis has succeeded, so until then the score ranges are ignored and the other filters apply alone.
   */
  scoresAt(tableSessionId: string): DecisionScores | undefined;
}
/** The gate, as the Sittings reads use it. */
export type ScoreGate = ReturnType<typeof createScoreGate>;

/**
 * The one rule every Sittings read applies its hand filters by (ADR-0042, keeping ADR-0041's): the recorded-fact
 * filters apply at once, and a Decision Score or Action Rank Score range only once every analysis of the decisions the
 * other filters admit in the Sittings the read covers has succeeded. Those decisions are frozen for analysis under the
 * User's Reference Strategy now, and followed as one score-filtered request of Overall History's kind
 * (`createScoreFilteredHistory`'s gate), reused for as long as the set stays the same. A read calls `gate` with the
 * tables and Sittings it covers, then passes `scoresAt` to Research and reports `scoreAnalysis`.
 */
export function createScoreGate({ scoredHistory, trainerConfigurations }: { readonly scoredHistory: Pick<ReturnType<typeof createScoreFilteredHistory>, 'gate' | 'retryGate'>; readonly trainerConfigurations: Pick<TrainerConfigurations, 'studyStrategy'> }) {
  return {
    async gate(userId: string, filter: HistoryFilter, tables: readonly GatedTable[]): Promise<ScoreGated> {
      if (!hasScoreFilter(filter)) return { scoresAt: () => undefined };
      const referenceStrategy = await trainerConfigurations.studyStrategy(userId);
      const members: FrozenEvaluationInput[] = [];
      for (const { table, sittings } of tables) {
        const hands = completedHands(table), viewer = historyViewer(table), current = table.game.forParticipant(table.participantId).getView();
        for (const number of sittings()) {
          for (const decisionId of scoreCandidates(sittingHands(hands, viewer, number, filter) ?? [])) {
            const input = captureEvaluation(table, table.participantId, decisionId, referenceStrategy, current);
            if (input?.acceptedAction) members.push(input);
          }
        }
      }
      const { state, scores } = scoredHistory.gate({ userId, referenceStrategy, members });
      return { scoreAnalysis: state, scoresAt: tableSessionId => scores && (decisionId => scores(tableSessionId, decisionId)) };
    },
    /** Retries the failed analyses of a gate of the User's; undefined when it is not theirs, or not known. */
    retry: (requestId: string, userId: string): SittingsScoreAnalysis | undefined => scoredHistory.retryGate(requestId, userId),
  };
}
