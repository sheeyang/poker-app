import { decisionStep, hasDecisionFilter, hasHandFilter, hasScoreFilter, historyBreakdownValues, sittingGapMs, type SittingBreakdown, type Sitting, type SittingHand, type ChipAmount, type DecisionFacts, type DecisionId, type HistoryBreakdown, type HistoryFilter, type NumberRange, type ObservableHandReplay, type ObservableHistoryEntry, type ObservableSessionHistory, type OverallHistoryDecision, type ParticipantId, type ScoreAverages, type ScoreSummaryScope, type Stakes, type TableHandReplay, type TableHistoryHand, type TableHistoryHandHead, type TableHistoryResult, type TableReplayStep, type TableMode, type TableSessionId } from '@poker/contracts';
import { decisionSituation } from './decision-facts.js';
import { handPositions } from './position.js';

/**
 * The history computations of Table History and Overall History (ADR-0041), as plain functions over participant-safe
 * inputs: one Participant's Observable Session History, the engine's Replay Steps for them, and the table's public facts.
 * None of them sees an unrevealed hole card, a burn card, the deck or the master seed. The server authorizes the read,
 * reads the table, chooses each request's Strategy and caches and schedules the analyses; Research decides what the
 * history says.
 */

/** One completed Hand of a Participant's Observable Session History. */
export interface CompletedHand {
  readonly entry: ObservableHistoryEntry & { readonly result: NonNullable<ObservableHistoryEntry['result']> };
  /** The engine's table-wide Hand sequence. */
  readonly handNumber: number;
  /** The server's completion time. */
  readonly completedAt: number;
}

/** A table as one Participant reads its history: its public facts, and the Participant every read is built for. */
export interface HistoryViewer {
  readonly tableSessionId: TableSessionId;
  readonly mode: TableMode;
  /** The viewer's Participant. */
  readonly participantId: ParticipantId;
  readonly seatCount: number;
  readonly stakes: Stakes;
  /** Everyone who has had a place at the table, by name; anyone missing shows no name. */
  readonly names: ReadonlyMap<ParticipantId, string>;
  /** Every Participant at the table who is a Bot, removed Bots included. */
  readonly bots: ReadonlySet<ParticipantId>;
}

/**
 * The Table History list's rows: one per completed Hand, in the order given (oldest first). Each shows who was dealt in,
 * in seat order, with only the hole cards the viewer's history holds (their own, and a showdown's reveals in its own
 * Hand's result), the final board and the payouts.
 */
export function tableHistoryHands(hands: readonly CompletedHand[], viewer: HistoryViewer): TableHistoryHand[] {
  return hands.map(({ entry, handNumber, completedAt }): TableHistoryHand => {
    const { result } = entry;
    const dealt = result.participants.filter(participant => participant.inHand).sort((a, b) => a.handSeat! - b.handSeat!);
    const net = viewerNet(entry, viewer.participantId);
    return {
      handId: entry.handId, handNumber, completedAt,
      dealtIn: dealt.map(participant => ({ participantId: participant.participantId, name: viewer.names.get(participant.participantId) ?? '', ...(participant.holeCards ? { holeCards: [...participant.holeCards] } : {}) })),
      viewerDealtIn: net !== undefined,
      board: [...result.board],
      showdown: dealt.filter(participant => !participant.folded).length > 1,
      payouts: (result.payouts ?? []).map(payout => ({ participantId: payout.participantId, amount: payout.amount })),
      ...(net !== undefined ? { viewerNet: net } : {}),
    };
  });
}

const received = (transfers: readonly { readonly participantId: ParticipantId; readonly amount: ChipAmount }[] | undefined, participantId: ParticipantId) =>
  (transfers ?? []).reduce((total, transfer) => total + (transfer.participantId === participantId ? transfer.amount : 0), 0);
/**
 * The viewer's net result in a completed Hand, in chips: the payouts they won and the uncalled part of their bets that
 * came back, less every chip they put in. `undefined` when they were not dealt in.
 */
export function viewerNet(entry: CompletedHand['entry'], participantId: ParticipantId): ChipAmount | undefined {
  const { result } = entry;
  const own = result.participants.find(participant => participant.participantId === participantId && participant.inHand);
  if (!own) return undefined;
  return received(result.payouts, participantId) + received(result.returns, participantId) - (own.contribution ?? 0);
}

/** One of the viewer's Sittings at a table, as `tableSittings` works it out. */
export type TableSitting = Omit<Sitting, 'tableSessionId' | 'mode' | 'seatCount' | 'stakes'>;
/**
 * The analysed scores of the viewer's decisions at one table, by Decision ID, once every analysis a score range waits on
 * has succeeded. A decision without scores passes no score range.
 */
export type DecisionScores = (decisionId: DecisionId) => ScoreAverages | undefined;
/** Whether `filter` holds a decision-level hand filter, its score ranges counting only once `scores` decides them. */
const decisionLevel = (filter: HistoryFilter, scores: DecisionScores | undefined) => hasDecisionFilter(filter) || !!scores && hasScoreFilter(filter);
/**
 * The viewer's Sittings at one table (ADR-0042): the completed Hands given (oldest first) that they were dealt into,
 * split wherever `sittingGapMs` or more passes between two consecutive ones, and numbered oldest first. Hands they were
 * not dealt into, while they had left or sat out, neither belong to a Sitting nor split one. The last is the latest.
 * Each counts the Hands the hand filters admit (`admittedHand`), the score ranges only once `scores` is given.
 */
export function tableSittings(hands: readonly CompletedHand[], viewer: HistoryViewer, filter: HistoryFilter = {}, scores?: DecisionScores): TableSitting[] {
  const runs = sittingRuns(hands, viewer.participantId), filtered = hasHandFilter(filter) || decisionLevel(filter, scores);
  return runs.map((run, index) => ({
    number: index + 1, startedAt: run.startedAt, endedAt: run.endedAt, handCount: run.hands.length,
    matchingHandCount: filtered ? runHands(run, viewer).filter(hand => admittedHand(hand, filter, scores)).length : run.hands.length,
    net: run.net, latest: index === runs.length - 1,
  }));
}
/** The Hands of each of the viewer's Sittings, in `tableSittings`' order, with the Sitting's span and net result. */
function sittingRuns(hands: readonly CompletedHand[], participantId: ParticipantId) {
  const runs: { startedAt: number; endedAt: number; net: number; hands: { hand: CompletedHand; net: ChipAmount }[] }[] = [];
  for (const hand of hands) {
    const net = viewerNet(hand.entry, participantId);
    if (net === undefined) continue;
    const { completedAt } = hand, run = runs.at(-1);
    if (run && completedAt - run.endedAt < sittingGapMs) { run.endedAt = completedAt; run.net += net; run.hands.push({ hand, net }); }
    else runs.push({ startedAt: completedAt, endedAt: completedAt, net, hands: [{ hand, net }] });
  }
  return runs;
}
/**
 * The Hands of the viewer's Sitting `number` at one table, as its sheet lists them: the Hands `tableSittings` counts,
 * every Hand they were dealt into (a walk included), that the hand filters of `filter` admit (`admittedHand`, the score
 * ranges only once `scores` is given), the most recently completed first. Undefined when the table has no such Sitting.
 */
export function sittingHands(hands: readonly CompletedHand[], viewer: HistoryViewer, number: number, filter: HistoryFilter = {}, scores?: DecisionScores): SittingHand[] | undefined {
  const run = sittingRuns(hands, viewer.participantId)[number - 1];
  if (!run) return undefined;
  const listed = runHands(run, viewer);
  return hasHandFilter(filter) || decisionLevel(filter, scores) ? listed.flatMap(hand => admittedHand(hand, filter, scores) ?? []) : listed;
}
/**
 * The decisions a score range waits on in the Hands given, as `sittingHands` lists them without `scores`: every one
 * that passes the other hand filters (`matches`), so that its analysis decides whether it passes the score ranges too.
 */
export const scoreCandidates = (hands: readonly SittingHand[]): DecisionId[] => hands.flatMap(hand => hand.decisions.flatMap(decision => decision.matches ? [decision.decisionId] : []));
/**
 * A Hand as the hand filters of `filter` admit it (ADR-0042), or undefined when they don't: its Position must pass and,
 * if any decision-level filter (street, action, pot faced) is set, at least one of the viewer's decisions must pass them
 * all, so such a filter drops a Hand with no decision. Each decision says whether it passed (`matches`). The score
 * ranges are decision-level filters too once `scores` decides them, and are ignored without it. The Sitting filters
 * are not hand filters here.
 */
export function admittedHand(hand: SittingHand, filter: HistoryFilter, scores?: DecisionScores): SittingHand | undefined {
  if (filter.position?.length && !filter.position.includes(hand.position)) return undefined;
  if (!decisionLevel(filter, scores)) return hand;
  const decisions = hand.decisions.map(decision => ({ ...decision, matches: decisionPasses(decision, filter, scores) }));
  return decisions.some(decision => decision.matches) ? { ...hand, decisions } : undefined;
}
const decisionPasses = (decision: SittingHand['decisions'][number], filter: HistoryFilter, scores: DecisionScores | undefined): boolean =>
  (!filter.street?.length || filter.street.includes(decision.street))
  && (!filter.action?.length || filter.action.includes(decision.action.type))
  && within(filter.pot, decision.potBigBlinds)
  && (!scores || !hasScoreFilter(filter) || scored(filter, scores(decision.decisionId)));
/** Whether analysed scores pass the score ranges; a decision with none passes no range. */
const scored = (filter: HistoryFilter, score: ScoreAverages | undefined) => !!score && matchesScoreFilter(filter, score);
/** A Sitting's Hands as its sheet lists them, newest first, every decision matching. */
function runHands(run: ReturnType<typeof sittingRuns>[number], viewer: HistoryViewer): SittingHand[] {
  const { participantId, stakes } = viewer;
  return run.hands.map(({ hand: { entry, handNumber, completedAt }, net }): SittingHand => {
    const own = entry.result.participants.find(participant => participant.participantId === participantId)!;
    return {
      handId: entry.handId, handNumber, completedAt,
      position: handPositions(entry.result).get(participantId)!,
      holeCards: [...own.holeCards ?? []], board: [...entry.result.board],
      decisions: entry.decisions.filter(decision => decision.action.participantId === participantId).map(decision => {
        const { street, pot, potBigBlinds } = decisionSituation(decision, stakes.bigBlind);
        return { decisionId: decision.decisionId, step: decisionStep(decision.decisionId), street, action: decision.action.action, pot, potBigBlinds, matches: true };
      }),
      net,
    };
  }).sort((a, b) => b.completedAt - a.completedAt || b.handNumber - a.handNumber);
}
/**
 * Whether a Sitting passes the Sitting filters of `filter` (ADR-0042): at one of its tables, any part of it inside its
 * time window (edges included), and its net result the one asked for. Even Sittings pass only with no result filter.
 */
export function sittingAdmitted(sitting: Pick<Sitting, 'tableSessionId' | 'startedAt' | 'endedAt' | 'net'>, filter: HistoryFilter): boolean {
  const { tables, window, result } = filter;
  if (tables && !tables.includes(sitting.tableSessionId)) return false;
  if (window?.min !== undefined && sitting.endedAt < window.min) return false;
  if (window?.max !== undefined && sitting.startedAt > window.max) return false;
  return result === undefined || (result === 'won' ? sitting.net > 0 : sitting.net < 0);
}
/** Sittings in the ledger's order: the latest `endedAt` first; at the same time, by table, and the later Sitting first. */
export const newestSittingsFirst = <T extends Pick<Sitting, 'tableSessionId' | 'number' | 'endedAt'>>(sittings: readonly T[]): T[] =>
  [...sittings].sort((a, b) => b.endedAt - a.endedAt || (a.tableSessionId < b.tableSessionId ? -1 : a.tableSessionId > b.tableSessionId ? 1 : 0) || b.number - a.number);

/**
 * One completed Hand replayed for the viewer: the engine's Replay Steps as they may see them, with the Hand's number,
 * completion time and who was dealt in, and everyone seated at any step, by name and whether they are a Bot, in seat
 * order at their first step (departed Users and removed Bots included), so the Trainer can draw it without the live
 * table. Only a seated Participant acts, so every step's actor is among them.
 *
 * How the Hand ended (its final board, who won what, and the hole cards a showdown revealed) is carried by the result step
 * alone: the replay's `hand` holds nothing of it, so no step before the result can show a viewer what the Hand came to.
 */
export function tableHandReplay(replay: ObservableHandReplay, hand: TableHistoryHand, viewer: HistoryViewer): TableHandReplay {
  const seats = new Map<ParticipantId, number>();
  for (const step of replay.steps) for (const p of step.state.participants) if (p.seat !== null && !seats.has(p.participantId)) seats.set(p.participantId, p.seat);
  const participants = [...seats].sort((a, b) => a[1] - b[1]).map(([id]) => ({ participantId: id, name: viewer.names.get(id) ?? '', bot: viewer.bots.has(id) }));
  const result: TableHistoryResult = {
    board: [...hand.board], showdown: hand.showdown, payouts: hand.payouts.map(payout => ({ ...payout })),
    holeCards: hand.dealtIn.flatMap(dealt => dealt.holeCards ? [{ participantId: dealt.participantId, cards: [...dealt.holeCards] }] : []),
  };
  const head: TableHistoryHandHead = {
    handId: hand.handId, handNumber: hand.handNumber, completedAt: hand.completedAt,
    dealtIn: hand.dealtIn.map(({ participantId, name }) => ({ participantId, name })), viewerDealtIn: hand.viewerDealtIn,
  };
  const steps = replay.steps.map((step): TableReplayStep => step.kind === 'result' ? { ...step, result } : step);
  return { ...replay, steps, tableSessionId: viewer.tableSessionId, mode: viewer.mode, viewerParticipantId: viewer.participantId, hand: head, participants };
}

/**
 * Every decision the viewer made in the completed Hands given, as Overall History lists it: their own, from the Hands
 * they were dealt into. A decision of anyone else's is never in it, and a Hand without a decision of theirs adds nothing.
 * In decision order, Hand by Hand. The facts (street, Position, pot in big blinds) come from the decision's recorded state.
 */
export function ownDecisions(hands: readonly CompletedHand[], viewer: HistoryViewer): OverallHistoryDecision[] {
  const { participantId, seatCount, stakes } = viewer;
  const decisions: OverallHistoryDecision[] = [];
  for (const { entry, handNumber, completedAt } of hands) {
    for (const decision of entry.decisions) {
      if (decision.action.participantId !== participantId) continue;
      const seen = decision.state.participants.find(participant => participant.participantId === participantId);
      decisions.push({
        tableSessionId: viewer.tableSessionId, mode: viewer.mode, seatCount, stakes,
        handId: entry.handId, handNumber, completedAt,
        decisionId: decision.decisionId, action: decision.action.action,
        holeCards: [...seen?.holeCards ?? []], board: [...decision.state.board],
        ...decisionSituation(decision, stakes.bigBlind),
      });
    }
  }
  return decisions;
}

/**
 * The viewer's own decisions a table-scoped Score Summary covers: in one Hand, or in every completed Hand of the Table
 * Session, in decision order.
 */
export function ownDecisionIds(history: ObservableSessionHistory, participantId: ParticipantId, scope: ScoreSummaryScope): DecisionId[] {
  return history.filter(hand => scope.scope === 'table-session' ? hand.result !== undefined : hand.handId === scope.handId)
    .flatMap(hand => hand.decisions.filter(decision => decision.action.participantId === participantId).map(decision => decision.decisionId));
}

const listOrder = (a: { readonly decision: OverallHistoryDecision; readonly index: number }, b: { readonly decision: OverallHistoryDecision; readonly index: number }) =>
  b.decision.completedAt - a.decision.completedAt
  || (a.decision.tableSessionId < b.decision.tableSessionId ? -1 : a.decision.tableSessionId > b.decision.tableSessionId ? 1 : 0)
  || b.decision.handNumber - a.decision.handNumber
  || a.index - b.index;
/** Decisions, each with what was frozen for it, in Overall History's order (`newestFirst`). */
export function inListOrder<T extends { readonly decision: OverallHistoryDecision }>(studied: readonly T[]): T[] {
  return studied.map((item, index) => ({ item, decision: item.decision, index })).sort(listOrder).map(({ item }) => item);
}
/**
 * Overall History's order: the most recently completed Hand first, and decisions in the order they were made within a
 * Hand. `decisions` arrive grouped by table, in decision order.
 */
export function newestFirst(decisions: readonly OverallHistoryDecision[]): OverallHistoryDecision[] {
  return inListOrder(decisions.map(decision => ({ decision }))).map(({ decision }) => decision);
}

const within = (range: NumberRange | undefined, value: number) => !range || (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
/**
 * Whether a decision's recorded facts pass every non-score restriction of the filter. The score ranges are not recorded
 * facts, so they never decide it.
 */
export function matchesHistoryFilter(filter: HistoryFilter, facts: DecisionFacts): boolean {
  return (!filter.street?.length || filter.street.includes(facts.street))
    && (!filter.position?.length || filter.position.includes(facts.position))
    && (!filter.action?.length || filter.action.includes(facts.action.type))
    && (!filter.mode?.length || filter.mode.includes(facts.mode))
    && within(filter.completed, facts.completedAt)
    && within(filter.pot, facts.potBigBlinds);
}
/** The decisions that pass every non-score restriction of `filter`, in the order given. */
export const filteredDecisions = <T extends DecisionFacts>(decisions: readonly T[], filter: HistoryFilter): T[] => decisions.filter(decision => matchesHistoryFilter(filter, decision));

/** Whether a decision's two scores pass the filter's score ranges (inclusive); a filter with none admits everything. */
export const matchesScoreFilter = (filter: HistoryFilter, scores: ScoreAverages): boolean =>
  within(filter.decisionScore, scores.decisionScore) && within(filter.actionRankScore, scores.actionRankScore);
/**
 * Which scores a filter's ranges admit, for a summary that covers only the decisions they let in once every analysis
 * has succeeded; `undefined` when the filter has no score range, so every decision of the set counts.
 */
export const scoreAdmission = (filter: HistoryFilter): ((scores: ScoreAverages) => boolean) | undefined =>
  hasScoreFilter(filter) ? scores => matchesScoreFilter(filter, scores) : undefined;
/**
 * Of a set whose analyses have all finished, the members the filter's score ranges admit, in order: `scores` holds each
 * member's scores, at the same index. A member with no scores is never admitted.
 */
export function admittedByScores<T>(filter: HistoryFilter, members: readonly T[], scores: readonly (ScoreAverages | undefined)[]): T[] {
  return members.filter((_, index) => { const score = scores[index]; return !!score && matchesScoreFilter(filter, score); });
}

/** A breakdown of Overall History's summaries, or of the Sittings summaries (ADR-0042), which add Table. */
export type SummaryBreakdown = HistoryBreakdown | SittingBreakdown;
/** The bucket a decision falls in under a breakdown: its street, Position, action type, table mode or table. */
export const historyBreakdownValue = (breakdown: SummaryBreakdown, facts: DecisionFacts & { readonly tableSessionId?: TableSessionId }): string =>
  breakdown === 'action' ? facts.action.type : breakdown === 'table' ? facts.tableSessionId ?? '' : facts[breakdown];
/** The values a breakdown has buckets for, in order: declared order, or for Table the order the decisions name their tables in. */
const breakdownValues = (breakdown: SummaryBreakdown, decisions: readonly OverallHistoryDecision[]): readonly string[] =>
  breakdown === 'table' ? [...new Set(decisions.map(decision => decision.tableSessionId))] : historyBreakdownValues[breakdown];
/** The frozen sets of an Overall History summary, as `summarySets` returns them. */
export interface SummarySets<T> {
  readonly members: T[];
  readonly buckets?: { readonly value: string; readonly members: T[] }[];
}
/**
 * The frozen sets of an Overall History or Sittings summary: every decision's frozen input, in the list's order, and
 * with a breakdown one set per value of that dimension the decisions have, in declared order; by Table, the table with
 * the most recent decision first. Each decision is in exactly one bucket. `input` is whatever was frozen for the
 * decision; Research only places it.
 */
export function summarySets<T>(decisions: readonly { readonly decision: OverallHistoryDecision; readonly input: T }[], breakdown?: SummaryBreakdown): SummarySets<T> {
  const ordered = inListOrder(decisions);
  const members = ordered.map(studied => studied.input);
  if (!breakdown) return { members };
  const buckets = breakdownValues(breakdown, ordered.map(studied => studied.decision)).flatMap(value => {
    const inBucket = ordered.filter(studied => historyBreakdownValue(breakdown, studied.decision) === value);
    return inBucket.length ? [{ value, members: inBucket.map(studied => studied.input) }] : [];
  });
  return { members, buckets };
}
