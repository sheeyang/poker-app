import type { AnalysisFailureCode, Card, ChipAmount, ConcreteAction, DecisionId, HandId, Position, Stakes, StrategyDescriptor, Street, TableMode, TableSessionId } from './index.js';
import { decisionActionTypes, decisionStreets, positions, type HistoryFilter, type HistoryScoreSummary, type HistorySummaryProgress } from './history-filter.js';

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
 * The hand filters, in the same encoding (`street`, `position`, `action`, `potMin`/`potMax`, and the score ranges
 * `decisionScoreMin`/`decisionScoreMax` and `actionRankScoreMin`/`actionRankScoreMax`, once their `scoreAnalysis` is
 * complete), list no fewer Sittings:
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
  /**
   * Only with a score range: how far the analysis of the listed Sittings' decisions the other filters admit has got.
   * Until it is `complete` the counts follow the other filters alone.
   */
  readonly scoreAnalysis?: SittingsScoreAnalysis;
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
 * encoding (`street`, `position`, `action`, `potMin`/`potMax`, and the score ranges once their `scoreAnalysis` is
 * complete; the Sitting filters and mode are ignored), lists the Hands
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
  /**
   * Only with a score range: how far the analysis of this Sitting's decisions the other filters admit has got. Until
   * it is `complete` the Hands, their `matches` and the counts follow the other filters alone.
   */
  readonly scoreAnalysis?: SittingsScoreAnalysis;
}

/** One Sitting's share of a page of Find hands: the Sitting as the ledger lists it, and those of its Hands the page holds. */
export interface FoundSittingHands {
  /** The Sitting, with its facts and totals over every Hand (`matchingHandCount` of `handCount`: the header's "n of m hands"). */
  readonly sitting: Sitting;
  /** Its Hands on this page that the hand filters admit, newest first; a Sitting split by the page break is in both pages' groups. */
  readonly hands: readonly SittingHand[];
}

/**
 * `GET /api/sittings/hands?mode=…`, with the same Sitting filters as `GET /api/sittings` (`tables`, `windowFrom`/`windowTo`,
 * `result`) and the hand filters in the same flat encoding (`street`, `position`, `action`, `potMin`/`potMax`): Find hands
 * (ADR-0042). It reads the Hands of every Sitting the ledger lists under those Sitting filters that the hand filters
 * admit, newest first: the Sittings in the ledger's order, and within a Sitting its Hands newest first (`SittingHand`, as
 * a Sitting's own sheet lists them). A page (`limit`, 1–50, default `sittingHandsPageSize`; `offset`) counts Hands, not
 * Sittings, and `groups` places them under their Sittings. A Sitting none of whose Hands the hand filters admit has no group.
 */
export interface FoundHands {
  readonly mode: TableMode;
  /** How many Sittings the ledger lists under the Sitting filters, over every page: "in n Sittings shown". */
  readonly listedSittings: number;
  /** How many Hands those Sittings have that the hand filters admit, over every page: the "n hands" of "n hands in m Sittings". */
  readonly total: number;
  /** How many of the listed Sittings have at least one such Hand, over every page: the "m Sittings". */
  readonly sittings: number;
  readonly offset: number;
  readonly groups: readonly FoundSittingHands[];
  /** Only with a score range: how far the analysis of the listed Sittings' decisions the other filters admit has got; until `complete` the Hands and counts follow the other filters alone. */
  readonly scoreAnalysis?: SittingsScoreAnalysis;
}

/**
 * The score ranges on the Sittings reads (ADR-0042, keeping ADR-0041's rule). A Decision Score or Action Rank Score
 * range is decided by analysis under the User's Reference Strategy, so it narrows a read only once every analysis of
 * the decisions the other filters admit there has succeeded. Until then the read answers under the other filters
 * alone, reporting Analyzing (`pending`) with how many have succeeded, or Error once one has failed, kept until a Retry
 * succeeds. Reading the same set again follows the same request: its count travels on the user channel (resource
 * `sittings-scored`), which also carries its completion or failure notice, after which the client reads again.
 * `POST /api/sittings/score-analyses/{requestId}/retry` asks again for its failed analyses only, and answers with this.
 */
export type SittingsScoreAnalysis = {
  readonly requestId: string;
  readonly attemptId: string;
  readonly referenceStrategy: StrategyDescriptor;
  /** How many of the decisions the other filters admit have been analysed, out of all of them. */
  readonly progress: HistorySummaryProgress;
} & (
  | { readonly status: 'pending' | 'complete' }
  | { readonly status: 'error'; readonly error: { readonly code: AnalysisFailureCode; readonly message: string } }
);

/**
 * The dimensions a Score Summary over Sittings can be broken down by, one at a time (ADR-0042): street, Position, the
 * action taken (its type) and table. Each page is one mode, so mode is not one. A single Sitting is at one table, so
 * Summarize this Sitting offers no Table breakdown.
 */
export const sittingBreakdowns = ['street', 'position', 'action', 'table'] as const;
export type SittingBreakdown = typeof sittingBreakdowns[number];
/** Every value a breakdown can have a bucket for, in declared order; a table's buckets are the tables the decisions name. */
export const sittingBreakdownValues: Readonly<Record<Exclude<SittingBreakdown, 'table'>, readonly string[]>> = { street: decisionStreets, position: positions, action: decisionActionTypes };
export const isSittingBreakdown = (value: unknown): value is SittingBreakdown => (sittingBreakdowns as readonly unknown[]).includes(value);

/**
 * `POST /api/sittings/summaries`: a Score Summary over the decisions in the Sittings of `mode` that `filter`'s Sitting
 * filters admit (`tables`, `windowFrom`/`windowTo`, `result`: what the ledger lists), narrowed by its hand filters
 * (street, Position, action, pot faced and the score ranges), all in the flat encoding (`historyFilterParams`).
 * Summarize all sends the ledger's filter. Summarize this Sitting sends its table as `tables` and its span as the window
 * (`windowFrom` its `startedAt`, `windowTo` its `endedAt`), which admit that Sitting alone, with the hand filters.
 * Optionally broken down by one dimension, and under a named Strategy instead of the User's Reference Strategy:
 * Compare with asks once for each Strategy.
 */
export interface SittingsSummaryRequest {
  readonly mode: TableMode;
  readonly filter?: Readonly<Record<string, string>>;
  readonly breakdown?: SittingBreakdown;
  readonly strategy?: StrategyDescriptor;
}
/** One decision a finished summary covers, with its scores under the summary's Strategy: the sheet shows it beside the decision. */
export interface SummarizedDecision {
  readonly tableSessionId: TableSessionId;
  readonly decisionId: DecisionId;
  readonly decisionScore: number;
  readonly actionRankScore: number;
}
/**
 * A transient Sittings summary request, under the ordinary rules: the whole set's
 * summary and, with a breakdown, one per bucket the set has (a table's value is its Table Session ID). Each analysis it
 * needs runs as `history-analysis`; its count and its notices (resource `sittings-summary`) travel on the user channel.
 * `GET /api/sittings/summaries/{requestId}` reads it again and `POST …/retry` retries its failed analyses. Once the
 * whole set's summary is complete, `decisions` lists every decision it covers, with its scores.
 */
export interface SittingsSummary {
  readonly ok: true;
  readonly requestId: string;
  readonly attemptId: string;
  readonly mode: TableMode;
  readonly filter: HistoryFilter;
  readonly breakdown?: SittingBreakdown;
  readonly referenceStrategy: StrategyDescriptor;
  readonly summary: HistoryScoreSummary;
  readonly buckets?: readonly { readonly value: string; readonly summary: HistoryScoreSummary }[];
  readonly decisions?: readonly SummarizedDecision[];
}

/**
 * The hand filters (ADR-0042): the part of the History filter that chooses which of a Sitting's Hands show. A Hand passes
 * when its Position passes and, if any decision-level filter (street, action, pot) is set, at least one of the viewer's
 * decisions passes them all; any decision-level filter drops a Hand with no decision. The Decision Score and Action Rank
 * Score ranges are decision-level too, but only once analysis has decided them (`SittingsScoreAnalysis`).
 */
export type HandFilter = Pick<HistoryFilter, 'street' | 'position' | 'action' | 'pot' | 'decisionScore' | 'actionRankScore'>;
/**
 * Whether a filter sets a recorded-fact decision-level hand filter, one a Hand passes only through a decision of the
 * viewer's. The score ranges are not recorded facts: they join only once analysis has decided them.
 */
export const hasDecisionFilter = (filter: HistoryFilter): boolean => !!filter.street?.length || !!filter.action?.length || filter.pot !== undefined;
/** Whether a filter sets any hand filter. */
export const hasHandFilter = (filter: HistoryFilter): boolean => !!filter.position?.length || hasDecisionFilter(filter);
