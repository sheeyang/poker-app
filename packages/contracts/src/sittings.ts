import type { ChipAmount, Stakes, TableMode, TableSessionId } from './index.js';

/**
 * Sittings (ADR-0042): a User's history on the Practice and Online pages, grouped by when and where they played. A
 * Sitting is their continuous run of completed Hands they were dealt into at one Table Session, split wherever
 * `sittingGapMs` or more passes between consecutive Hands. Leaving and rejoining does not split it; only the gap does.
 * The server works them out, so the browser never reads every Table History to group them.
 */

/** The gap between two of a User's consecutive Hands at a table that starts a new Sitting: 30 minutes or more. */
export const sittingGapMs = 30 * 60_000;

/** One Sitting, as the ledger lists it. */
export interface Sitting {
  readonly tableSessionId: TableSessionId;
  readonly mode: TableMode;
  readonly seatCount: number;
  readonly stakes: Stakes;
  /** Its number at its table, the oldest Sitting there 1. */
  readonly number: number;
  /** When its first completed Hand completed, by the server's clock. */
  readonly startedAt: number;
  /** When its last completed Hand completed: a Sitting still being played runs to the last Hand that completed. */
  readonly endedAt: number;
  /** How many Hands it has: every Hand the User was dealt into, a Hand without a decision of theirs included. */
  readonly handCount: number;
  /** The User's net result over its Hands, in chips (each Hand's `viewerNet`); below zero when they lost chips. */
  readonly net: ChipAmount;
  /** Whether it is the table's latest Sitting, the only one that carries the table's status and its way back to play. */
  readonly latest: boolean;
}

/**
 * `GET /api/sittings?mode=…`, optionally with the Sitting filters in the History filter's flat encoding
 * (`historyFilterParams`): `tables`, `windowFrom`/`windowTo` and `result`. They choose which Sittings are listed, before
 * paging; `total` and `hands` follow them, and `tableSessionIds` does not, so the Table filter always offers every table.
 * One mode's Sittings for the User, newest first (the latest `endedAt` first), a page of
 * them (`limit`, 1–50, default `sittingsPageSize`; `offset`). Every table the User has ever been a Participant at
 * counts, a Closed Table and one they left included.
 */
export interface Sittings {
  readonly mode: TableMode;
  /** How many Sittings there are, over every page. */
  readonly total: number;
  /** How many Hands the listed Sittings have between them, over every page: the count line's "136 hands". */
  readonly hands: number;
  readonly offset: number;
  readonly sittings: readonly Sitting[];
  /** Every table of the mode with at least one Sitting, whatever the page and the filters: the others have no Hands yet. */
  readonly tableSessionIds: readonly TableSessionId[];
}
/** How many Sittings the ledger shows at a time. */
export const sittingsPageSize = 10;
