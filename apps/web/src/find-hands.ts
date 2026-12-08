import type { FoundHands, SavedTable, TableMode } from '@poker/contracts';
import type { LiveDetails } from './saved-tables.js';
import { plural } from './table-model.js';
import { handRow, sheetRow, type HandRow, type SessionRef } from './session-sheet.js';
import { matchCount } from './hand-filters.js';

/**
 * Find hands (ADR-0042, prototype B3a), pure: every Hand of the Sessions the ledger lists, newest first, grouped under
 * the Session each was played in. The sheet's words and its groups are made here; the address that holds it open lives
 * with the Session's sheet (`find=hands`), and the Hands come from `GET /api/sessions/hands`.
 */


/** What follows the sheet's name: the Sessions the ledger shows, "in 3 Sessions shown". */
export const foundHandsTitle = (listedSessions: number): string => `in ${plural(listedSessions, 'session')} shown`;
/** The size of what was found, "12 hands in 3 Sessions": the Hands the hand filters admit and the Sessions they are in. */
export const foundHandsCount = (hands: number, sessions: number): string => `${plural(hands, 'hand')} in ${plural(sessions, 'session')}`;
/** Which Sessions it covers: all of them, or only those the Session filters (Table, Played, Result) list. */
export const foundHandsNote = (sessionFiltered: boolean): string =>
  sessionFiltered ? 'Only the sessions your Table, Played and Result filters list.' : 'Every session. Table, Played and Result on the ledger narrow which.';

/** One Session's group of found Hands: its header, which opens that Session, and its Hands. */
export interface FoundGroup {
  readonly key: string;
  /** The Session the header opens. */
  readonly ref: SessionRef;
  readonly tableId: string;
  readonly bigBlind: number;
  /** The table's name, "6-max Hold’em". */
  readonly name: string;
  /** "Session 3". */
  readonly session: string;
  /** The day it was played, "Today", and its span, "19:05–21:20 · 2 h 15 min". */
  readonly played: string;
  readonly span: string;
  /** How many of its Hands were found, of all it has: "3 of 14 hands", or "14 hands" when every one was. */
  readonly found: string;
  readonly label: string;
  readonly rows: readonly HandRow[];
}

/**
 * The groups of the pages loaded so far, in the order the server gave them: a Session the page break split is one group
 * with the Hands of both pages. A Session whose table is not among the saved tables is left out, as the ledger leaves it.
 * `score` gives a decision's Decision Score (0 to 1) at a table once a finished summary covers it.
 */
export function foundGroups(
  pages: readonly FoundHands[], saved: readonly SavedTable[], mode: TableMode, now: number, live?: LiveDetails,
  score: (tableId: string) => (decisionId: string) => number | undefined = () => () => undefined,
): FoundGroup[] {
  const groups = new Map<string, FoundGroup>();
  for (const { groups: page } of pages) for (const { session, hands } of page) {
    const row = sheetRow(saved, session, mode, now, live);
    if (!row) continue;
    const key = `${session.tableId}/${session.number}`, rows = hands.map(hand => handRow(hand, session.stakes.bigBlind, score(session.tableId)));
    const earlier = groups.get(key);
    groups.set(key, earlier ? { ...earlier, rows: [...earlier.rows, ...rows] } : {
      key, ref: { tableId: session.tableId, number: session.number }, tableId: session.tableId, bigBlind: session.stakes.bigBlind,
      name: row.name, session: row.session, played: row.played.day, span: row.played.span, found: matchCount(session.matchingHandCount, session.handCount),
      label: `${row.name}, ${row.session}`, rows,
    });
  }
  return [...groups.values()];
}
