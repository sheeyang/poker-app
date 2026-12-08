import type { HistoryFilter, TableMode } from '@poker/contracts';
import { sessionAdmitted, tableSessions } from '@poker/research';
import { TableRestorationError } from './mutations.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';

/** Where the Sessions reads and the Sessions summaries find a User's tables: those of a mode, and how a User may read one. */
export interface TableSources {
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
}

/**
 * Every table of `mode` the User may read, one at a time, each through `readableTable`, the one rule for reading a
 * table's history. A saved table whose record cannot be restored is skipped: it adds no Session.
 */
export async function* readableTablesOf({ participationsIn, readableTable }: TableSources, userId: string, mode: TableMode): AsyncGenerator<ReadableTable> {
  for (const { tableId } of await participationsIn(userId, mode)) {
    let table: ReadableTable | undefined;
    try { table = await readableTable(tableId, userId); } catch (error) { if (error instanceof TableRestorationError) continue; throw error; }
    if (table) yield table;
  }
}

/** The Sessions at `table` that the Session filters of `filter` admit: those the ledger lists. */
export function admittedSessions(table: ReadableTable, filter: HistoryFilter) {
  const viewer = historyViewer(table);
  return tableSessions(completedHands(table), viewer).filter(session => sessionAdmitted({ tableId: viewer.tableId, ...session }, filter));
}
