import type { FoundHands, SavedTable, TableMode } from '@poker/contracts';
import type { LiveDetails } from './saved-tables.js';
import { chips } from './table-model.js';
import { handRow, sheetRow, type HandRow, type SittingRef } from './sitting-sheet.js';
import { matchCount } from './hand-filters.js';

/**
 * Find hands (ADR-0042, prototype B3a), pure: every Hand of the Sittings the ledger lists, newest first, grouped under
 * the Sitting each was played in. The sheet's words and its groups are made here; the address that holds it open lives
 * with the Sitting's sheet (`find=hands`), and the Hands come from `GET /api/sittings/hands`.
 */

const plural = (count: number, one: string) => `${chips(count)} ${count === 1 ? one : one + 's'}`;

/** What follows the sheet's name: the Sittings the ledger shows, "in 3 Sittings shown". */
export const foundHandsTitle = (listedSittings: number): string => `in ${plural(listedSittings, 'Sitting')} shown`;
/** The size of what was found, "12 hands in 3 Sittings": the Hands the hand filters admit and the Sittings they are in. */
export const foundHandsCount = (hands: number, sittings: number): string => `${plural(hands, 'hand')} in ${plural(sittings, 'Sitting')}`;
/** Which Sittings it covers: all of them, or only those the Sitting filters (Table, Played, Result) list. */
export const foundHandsNote = (sittingFiltered: boolean): string =>
  sittingFiltered ? 'Only the Sittings your Table, Played and Result filters list.' : 'Every Sitting. Table, Played and Result on the ledger narrow which.';
/** What paging in more found Hands says: all that are left; nothing once every found Hand is loaded. */
export const moreFoundHands = (total: number, loaded: number): string | undefined => total > loaded ? `Show the remaining ${chips(total - loaded)}` : undefined;

/** One Sitting's group of found Hands: its header, which opens that Sitting, and its Hands. */
export interface FoundGroup {
  readonly key: string;
  /** The Sitting the header opens. */
  readonly ref: SittingRef;
  readonly tableSessionId: string;
  readonly bigBlind: number;
  /** The table's name, "6-max Hold’em". */
  readonly name: string;
  /** "Sitting 3". */
  readonly sitting: string;
  /** The day it was played, "Today", and its span, "19:05–21:20 · 2 h 15 min". */
  readonly played: string;
  readonly span: string;
  /** How many of its Hands were found, of all it has: "3 of 14 hands", or "14 hands" when every one was. */
  readonly found: string;
  readonly label: string;
  readonly rows: readonly HandRow[];
}

/**
 * The groups of the pages loaded so far, in the order the server gave them: a Sitting the page break split is one group
 * with the Hands of both pages. A Sitting whose table is not among the saved tables is left out, as the ledger leaves it.
 * `score` gives a decision's Decision Score (0 to 1) at a table once a finished summary covers it.
 */
export function foundGroups(
  pages: readonly FoundHands[], saved: readonly SavedTable[], mode: TableMode, now: number, live?: LiveDetails,
  score: (tableSessionId: string) => (decisionId: string) => number | undefined = () => () => undefined,
): FoundGroup[] {
  const groups = new Map<string, FoundGroup>();
  for (const { groups: page } of pages) for (const { sitting, hands } of page) {
    const row = sheetRow(saved, sitting, mode, now, live);
    if (!row) continue;
    const key = `${sitting.tableSessionId}/${sitting.number}`, rows = hands.map(hand => handRow(hand, sitting.stakes.bigBlind, score(sitting.tableSessionId)));
    const earlier = groups.get(key);
    groups.set(key, earlier ? { ...earlier, rows: [...earlier.rows, ...rows] } : {
      key, ref: { tableSessionId: sitting.tableSessionId, number: sitting.number }, tableSessionId: sitting.tableSessionId, bigBlind: sitting.stakes.bigBlind,
      name: row.name, sitting: row.sitting, played: row.played.day, span: row.played.span, found: matchCount(sitting.matchingHandCount, sitting.handCount),
      label: `${row.name}, ${row.sitting}`, rows,
    });
  }
  return [...groups.values()];
}
