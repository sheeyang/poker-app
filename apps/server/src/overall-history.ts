import { normalizeHistoryFilter, type HistoryBreakdown, type HistoryFilter, type OverallHistoryDecision, type SittingBreakdown, type StrategyDescriptor, type TableMode } from '@poker/contracts';
import { filteredDecisions, inListOrder, newestFirst, ownDecisions, sittingAdmitted, summarySets, tableSittings } from '@poker/research';
import { immutableData } from '@poker/strategies';
import type { TrainerConfigurations } from './trainer-configuration.js';
import type { FrozenHistorySummary, FrozenSittingsSummary } from './overall-history-summaries.js';
import type { FrozenScoredHistory, StudiedDecision } from './score-filtered-history.js';
import { captureEvaluation } from './capture-evaluation.js';
import { TableSessionRestorationError } from './mutations.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';

/** What Overall History capture reads: the User's tables, how a User may read one, and their Trainer Configuration. */
export interface OverallHistorySources {
  /** The tables the User has ever been a Participant at, in any status. */
  participations(userId: string): Promise<readonly { readonly tableSessionId: string }[]>;
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableSessionId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
  trainerConfigurations: Pick<TrainerConfigurations, 'studyStrategy'>;
}

/**
 * Overall History's capture (ADR-0041): the User's own decisions across every table they may read, listed, and frozen
 * for a summary request or a score-filtered list. Each table is read through `readableTable`, so nothing is loaded.
 */
export function createOverallHistory({ participations, participationsIn, readableTable, trainerConfigurations }: OverallHistorySources) {
  /**
   * Every table the User may read, with their own decisions there: the one walk behind the list and the summaries.
   * Each table is read through `readableTable`, the one rule for reading a table's history, so it loads nothing.
   */
  async function* ownDecisionsAtTables(userId: string): AsyncGenerator<{ readonly table: ReadableTable; readonly decisions: OverallHistoryDecision[] }> {
    for (const { tableSessionId } of await participations(userId)) {
      const table = await readableTable(tableSessionId, userId);
      if (table) yield { table, decisions: ownDecisions(completedHands(table), historyViewer(table)) };
    }
  }
  /**
   * The User-scoped Overall History (ADR-0041): every decision the User made, in a Hand they were dealt into, at any table
   * they may read, passing the non-score restrictions of `filter`, the newest Hand first. The tables are those of the
   * membership index in any status, and each is read through `readableTable`, the one rule for reading a table's history,
   * so it never loads a table and shows no decision of anyone else's.
   */
  async function readOverallHistory(userId: string, filter: HistoryFilter): Promise<OverallHistoryDecision[]> {
    const decisions: OverallHistoryDecision[] = [];
    for await (const own of ownDecisionsAtTables(userId)) decisions.push(...own.decisions);
    return newestFirst(filteredDecisions(decisions, filter));
  }
  /**
   * An Overall History Score Summary request, frozen (ADR-0041): the decisions `readOverallHistory` lists for `filter`,
   * each frozen for analysis under the User's Reference Strategy now, or under the supported `strategy` named instead,
   * and with `breakdown` the same decisions in one set per bucket. Each table is read as its history is, so it loads
   * nothing.
   */
  async function studiedDecisions(userId: string, filter: HistoryFilter, referenceStrategy: StrategyDescriptor, tables: AsyncIterable<{ readonly table: ReadableTable; readonly decisions: OverallHistoryDecision[] }> = ownDecisionsAtTables(userId)): Promise<StudiedDecision[]> {
    const decisions: StudiedDecision[] = [];
    for await (const { table, decisions: own } of tables) {
      const current = table.game.forParticipant(table.participantId).getView();
      for (const decision of filteredDecisions(own, filter)) {
        const input = captureEvaluation(table, table.participantId, decision.decisionId, referenceStrategy, current);
        if (input?.acceptedAction) decisions.push({ decision, input });
      }
    }
    return decisions;
  }
  /**
   * The User's own decisions in the Sittings of `mode` the Sitting filters of `filter` admit (ADR-0042): those the
   * ledger lists. A table whose saved record cannot be restored lists no Sitting, so it adds no decision either.
   */
  async function* sittingDecisionsAtTables(userId: string, mode: TableMode, filter: HistoryFilter): AsyncGenerator<{ readonly table: ReadableTable; readonly decisions: OverallHistoryDecision[] }> {
    for (const { tableSessionId } of await participationsIn(userId, mode)) {
      let table: ReadableTable | undefined;
      try { table = await readableTable(tableSessionId, userId); } catch (error) { if (error instanceof TableSessionRestorationError) continue; throw error; }
      if (!table) continue;
      const hands = completedHands(table);
      // Sittings at one table never overlap, so a decision belongs to the admitted Sitting whose span holds its Hand.
      const viewer = historyViewer(table), admitted = tableSittings(hands, viewer).filter(sitting => sittingAdmitted({ tableSessionId, ...sitting }, filter));
      const decisions = ownDecisions(hands, viewer).filter(decision => admitted.some(sitting => sitting.startedAt <= decision.completedAt && decision.completedAt <= sitting.endedAt));
      if (decisions.length) yield { table, decisions };
    }
  }
  /**
   * A Sittings Score Summary request, frozen (ADR-0042): the User's decisions in the Sittings of `mode` that the
   * Sitting filters admit, narrowed by the hand filters, each frozen for analysis as Overall History's are, and with
   * `breakdown` one set per bucket. The page is one mode, so `filter`'s mode plays no part.
   */
  async function captureSittingsSummary(userId: string, mode: TableMode, filter: HistoryFilter, breakdown?: SittingBreakdown, strategy?: StrategyDescriptor): Promise<FrozenSittingsSummary> {
    const { mode: _mode, ...declared } = normalizeHistoryFilter(filter);
    const referenceStrategy = await trainerConfigurations.studyStrategy(userId, strategy);
    const decisions = await studiedDecisions(userId, declared, referenceStrategy, sittingDecisionsAtTables(userId, mode, declared));
    return immutableData({ userId, mode, filter: declared, ...(breakdown ? { breakdown } : {}), referenceStrategy, ...summarySets(decisions, breakdown) });
  }
  async function captureOverallHistorySummary(userId: string, filter: HistoryFilter, breakdown?: HistoryBreakdown, strategy?: StrategyDescriptor): Promise<FrozenHistorySummary> {
    const referenceStrategy = await trainerConfigurations.studyStrategy(userId, strategy);
    const decisions = await studiedDecisions(userId, filter, referenceStrategy);
    return immutableData({ userId, filter: normalizeHistoryFilter(filter), ...(breakdown ? { breakdown } : {}), referenceStrategy, ...summarySets(decisions, breakdown) });
  }
  /**
   * A score-filtered Overall History request, frozen: every decision the non-score restrictions of `filter` admit, in the
   * list's order, each frozen for analysis under the User's Reference Strategy now (or the supported `strategy`). The
   * score ranges are applied afterwards, to the finished analyses, by the coordinator.
   */
  async function captureScoredHistory(userId: string, filter: HistoryFilter, strategy?: StrategyDescriptor): Promise<FrozenScoredHistory> {
    const referenceStrategy = await trainerConfigurations.studyStrategy(userId, strategy);
    const decisions = await studiedDecisions(userId, filter, referenceStrategy);
    return immutableData({ userId, filter: normalizeHistoryFilter(filter), referenceStrategy, decisions: inListOrder(decisions) });
  }
  return { readOverallHistory, captureOverallHistorySummary, captureScoredHistory, captureSittingsSummary };
}
