import type { HistoryFilter, TableMode } from '@poker/contracts';
import { sittingAdmitted, tableSittings } from '@poker/research';
import { TableSessionRestorationError } from './mutations.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';

/** Where the Sittings reads and the Sittings summaries find a User's tables: those of a mode, and how a User may read one. */
export interface TableSources {
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableSessionId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
}

/**
 * Every table of `mode` the User may read, one at a time, each through `readableTable`, the one rule for reading a
 * table's history. A saved table whose record cannot be restored is skipped: it adds no Sitting.
 */
export async function* readableTablesOf({ participationsIn, readableTable }: TableSources, userId: string, mode: TableMode): AsyncGenerator<ReadableTable> {
  for (const { tableSessionId } of await participationsIn(userId, mode)) {
    let table: ReadableTable | undefined;
    try { table = await readableTable(tableSessionId, userId); } catch (error) { if (error instanceof TableSessionRestorationError) continue; throw error; }
    if (table) yield table;
  }
}

/** The Sittings at `table` that the Sitting filters of `filter` admit: those the ledger lists. */
export function admittedSittings(table: ReadableTable, filter: HistoryFilter) {
  const viewer = historyViewer(table);
  return tableSittings(completedHands(table), viewer).filter(sitting => sittingAdmitted({ tableSessionId: viewer.tableSessionId, ...sitting }, filter));
}
