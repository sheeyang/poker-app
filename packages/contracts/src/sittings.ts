import type { Card, ChipAmount, ConcreteAction, DecisionId, HandId, HistoryFilter, Position, Stakes, Street, TableMode, TableSessionId } from './index.js';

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
  /**
   * How many of its Hands the read's hand filters admit, zero included: the ledger's "3 / 14". With no hand filter, every
   * Hand (`handCount`).
   */
  readonly matchingHandCount: number;
  /** The User's net result over its Hands, in chips (each Hand's `viewerNet`); below zero when they lost chips. */
  readonly net: ChipAmount;
  /** Whether it is the table's latest Sitting, the only one that carries the table's status and its way back to play. */
  readonly latest: boolean;
}

/**
 * `GET /api/sittings?mode=…`, optionally with the Sitting filters in the History filter's flat encoding
 * (`historyFilterParams`): `tables`, `windowFrom`/`windowTo` and `result`. They choose which Sittings are listed, before
 * paging; `total` and `hands` follow them, and `tableSessionIds` does not, so the Table filter always offers every table.
 * The hand filters, in the same encoding (`street`, `position`, `action`, `potMin`/`potMax`), list no fewer Sittings:
 * each Sitting counts the Hands they admit (`matchingHandCount`) and `matchingHands` sums them.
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
  /** How many of those Hands the hand filters admit, over every page: the count line's "46 of 136 hands"; `hands` with none set. */
  readonly matchingHands: number;
  readonly offset: number;
  readonly sittings: readonly Sitting[];
  /** Every table of the mode with at least one Sitting, whatever the page and the filters: the others have no Hands yet. */
  readonly tableSessionIds: readonly TableSessionId[];
}
/** How many Sittings the ledger shows at a time. */
export const sittingsPageSize = 10;

/** How many Hands a Sitting's sheet reads at a time. */
export const sittingHandsPageSize = 50;

/** One of the viewer's own decisions in a Hand of a Sitting. Opening it is `step` of its Hand's Replay (`/history/{handId}`). */
export interface SittingDecision {
  readonly decisionId: DecisionId;
  /** The Replay Step the decision opens at: `decision-N`. */
  readonly step: string;
  readonly street: Street;
  readonly action: ConcreteAction;
  /** The pot as faced, in chips and in big blinds at the table's big blind. */
  readonly pot: ChipAmount;
  readonly potBigBlinds: number;
  /** Whether it passes every decision-level hand filter of the read (street, action, pot); with none set, every decision does. */
  readonly matches: boolean;
}

/**
 * One Hand of a Sitting, as its sheet lists it: a Hand the viewer was dealt into, with a Hand in which they made no
 * decision (a walk) listed too, its `decisions` empty. The cards are the viewer's own hole cards and the Hand's final
 * board; a decision's street says how much of the board was out when they decided.
 */
export interface SittingHand {
  readonly handId: HandId;
  /** The table-wide Hand number. */
  readonly handNumber: number;
  readonly completedAt: number;
  readonly position: Position;
  readonly holeCards: readonly Card[];
  readonly board: readonly Card[];
  /** Every decision of the viewer's in the Hand, in the order they made them. */
  readonly decisions: readonly SittingDecision[];
  /** The viewer's net result in the Hand, in chips (`TableHistoryHand.viewerNet`). */
  readonly net: ChipAmount;
}

/**
 * `GET /api/table-sessions/{id}/sittings/{number}/hands`, optionally with the hand filters in the History filter's flat
 * encoding (`street`, `position`, `action`, `potMin`/`potMax`; the Sitting filters and mode are ignored), lists the Hands
 * they admit (`HandFilter`): a page (`limit`, 1–50, default `sittingHandsPageSize`; `offset`)
 * of one of the User's Sittings' Hands, the most recently completed first. Anyone who was ever a Participant reads
 * their own Sittings there; a Sitting that is not the User's, or that does not exist, is `not-found`.
 */
export interface SittingHands {
  /** The Sitting, as the ledger lists it: its facts and totals cover every Hand, whatever the page. */
  readonly sitting: Sitting;
  /** How many Hands it lists, over every page: those the hand filters admit, `sitting.matchingHandCount`. */
  readonly total: number;
  readonly offset: number;
  readonly hands: readonly SittingHand[];
}

/**
 * The hand filters (ADR-0042): the part of the History filter that chooses which of a Sitting's Hands show. A Hand passes
 * when its Position passes and, if any decision-level filter (street, action, pot) is set, at least one of the viewer's
 * decisions passes them all; any decision-level filter drops a Hand with no decision. The score ranges join them in #141.
 */
export type HandFilter = Pick<HistoryFilter, 'street' | 'position' | 'action' | 'pot'>;
/** Whether a filter sets a decision-level hand filter, one a Hand passes only through a decision of the viewer's. */
export const hasDecisionFilter = (filter: HistoryFilter): boolean => !!filter.street?.length || !!filter.action?.length || filter.pot !== undefined;
/** Whether a filter sets any hand filter. */
export const hasHandFilter = (filter: HistoryFilter): boolean => !!filter.position?.length || hasDecisionFilter(filter);
