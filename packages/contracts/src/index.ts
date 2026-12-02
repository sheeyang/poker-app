/** Participant-safe wire contracts. This package imports no authoritative code. */
import type { PresentedPhase } from './presentation.js';
import type { Stakes } from './history.js';
import type { HistorySummaryProgress } from './history-filter.js';
export type ParticipantId = string;
export type TableSessionId = string;
export type ChipAmount = number;
export type Revision = number;
export type HandId = string;
export type DecisionId = string;
export type Card = string;
/** Authoritative server time in milliseconds since the Unix epoch. */
export type ServerTime = number;
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type BoardStreet = Exclude<Street, 'preflop'>;

export interface ObservableGameConfiguration {
  readonly seatCount: number;
  readonly smallBlind: ChipAmount;
  readonly bigBlind: ChipAmount;
  readonly ante: ChipAmount;
  readonly minimumBuyIn: ChipAmount;
  readonly defaultBuyIn: ChipAmount;
  readonly maximumBuyIn: ChipAmount;
  readonly allowSeatChanges: boolean;
}
export interface ObservableParticipant {
  readonly participantId: ParticipantId;
  readonly seat: number | null;
  readonly stack: ChipAmount;
  readonly sittingOut: boolean;
  readonly inHand?: boolean;
  readonly handSeat?: number;
  readonly folded?: boolean;
  readonly allIn?: boolean;
  readonly contribution?: ChipAmount;
  readonly anteContribution?: ChipAmount;
  readonly wager?: ChipAmount;
  readonly cardCount?: number;
  readonly holeCards?: readonly Card[];
}
export type ConcreteAction =
  | { readonly type: 'fold' | 'check' | 'call' }
  | { readonly type: 'bet'; readonly betTo: ChipAmount }
  | { readonly type: 'raise'; readonly raiseTo: ChipAmount };
export type LegalAction =
  | { readonly type: 'fold' | 'check' | 'call' }
  | { readonly type: 'bet' | 'raise'; readonly minimum: ChipAmount; readonly maximum: ChipAmount };
export interface ObservableCashGameState {
  readonly status: 'between-hands' | 'active-hand' | 'completed-hand';
  readonly buttonSeat: number;
  readonly participants: readonly ObservableParticipant[];
  readonly board: readonly string[];
  readonly pots: readonly { readonly amount: ChipAmount; readonly eligibleParticipantIds: readonly ParticipantId[] }[];
  readonly actorId: ParticipantId | null;
  readonly legalActions: readonly LegalAction[];
  readonly amountToCall?: ChipAmount;
  readonly handId?: HandId;
  readonly decisionId?: DecisionId | null;
  readonly street?: Street;
  readonly smallBlindParticipantId?: ParticipantId;
  readonly bigBlindParticipantId?: ParticipantId;
  readonly returns?: readonly { readonly participantId: ParticipantId; readonly amount: ChipAmount }[];
  readonly payouts?: readonly { readonly participantId: ParticipantId; readonly amount: ChipAmount }[];
}
export type ObservablePresentationEvent =
  | { readonly type: 'participant-joined'; readonly participantId: ParticipantId }
  | { readonly type: 'participant-left'; readonly participantId: ParticipantId }
  | { readonly type: 'participant-seated'; readonly participantId: ParticipantId; readonly seat: number; readonly buyIn: ChipAmount }
  | { readonly type: 'participant-stood-up'; readonly participantId: ParticipantId; readonly seat: number; readonly cashOut: ChipAmount }
  | { readonly type: 'participant-moved'; readonly participantId: ParticipantId; readonly fromSeat: number; readonly seat: number }
  | { readonly type: 'sitting-out-changed'; readonly participantId: ParticipantId; readonly sittingOut: boolean }
  | { readonly type: 'participant-topped-up'; readonly participantId: ParticipantId; readonly targetStack: ChipAmount; readonly amount: ChipAmount }
  | { readonly type: 'button-set'; readonly seat: number }
  | { readonly type: 'seat-changes-changed'; readonly allowSeatChanges: boolean }
  | { readonly type: 'hand-started'; readonly handId: HandId; readonly buttonSeat: number; readonly smallBlindParticipantId: ParticipantId; readonly bigBlindParticipantId: ParticipantId }
  | { readonly type: 'forced-contribution'; readonly participantId: ParticipantId; readonly kind: 'ante' | 'small-blind' | 'big-blind'; readonly amount: ChipAmount }
  | { readonly type: 'hole-cards-dealt'; readonly participantId: ParticipantId; readonly cardCount: number; readonly cards?: readonly Card[] }
  | { readonly type: 'acted'; readonly participantId: ParticipantId; readonly action: ConcreteAction }
  | { readonly type: 'card-burned'; readonly street: BoardStreet }
  | { readonly type: 'board-dealt'; readonly street: BoardStreet; readonly cards: readonly Card[] }
  | { readonly type: 'hole-cards-revealed'; readonly participantId: ParticipantId; readonly cards: readonly Card[] }
  | { readonly type: 'uncalled-return' | 'pot-awarded'; readonly participantId: ParticipantId; readonly amount: ChipAmount }
  | { readonly type: 'hand-completed'; readonly handId: HandId };
export interface ObservableHistoryEntry {
  readonly handId: string;
  readonly description: string;
  /** Decisions retain their original visibility; the accepted action is public information. */
  readonly decisions: readonly {
    readonly decisionId: DecisionId;
    readonly state: ObservableCashGameState;
    readonly action: { readonly participantId: ParticipantId; readonly action: ConcreteAction };
  }[];
  readonly result?: ObservableCashGameState;
}
export type ObservableSessionHistory = readonly ObservableHistoryEntry[];
export interface ObservableGameView {
  readonly configuration: ObservableGameConfiguration;
  readonly state: ObservableCashGameState;
  readonly history: ObservableSessionHistory;
}
export interface StrategyDescriptor {
  readonly policy: { readonly id: string; readonly version: string; readonly configuration: Readonly<Record<string, unknown>> };
  readonly selector: { readonly id: string; readonly version: string; readonly configuration: Readonly<Record<string, unknown>> };
}
/**
 * A User's study preferences, chosen once and used at every table, in review and in every summary (ADR-0041).
 * Independent of every Bot's Playing Strategy. An Online Table's Allow Live Analysis can still refuse Live Analysis.
 */
export interface TrainerConfiguration {
  readonly referenceStrategy: StrategyDescriptor;
  readonly liveAnalysis: boolean;
}
export type ControllerDescriptor =
  | { readonly kind: 'player' }
  | { readonly kind: 'bot'; readonly playingStrategy: StrategyDescriptor };
export interface ParticipantBinding {
  readonly participantId: ParticipantId;
  readonly name: string;
  readonly controller: ControllerDescriptor;
}
/** The Action Time Limit lengths a table can offer, in seconds. */
export const actionTimeLimits = [15, 30, 60] as const;
export type ActionTimeLimitSeconds = typeof actionTimeLimits[number];
/** Table-wide options. Enforcement of the Action Time Limit belongs to server timing, not to creation. */
export interface TableOptions {
  /** `null` is off, which only a Practice Table can have: an Online Table always has a limit. */
  readonly actionTimeLimitSeconds: ActionTimeLimitSeconds | null;
  /** Whether Participants may use Live Analysis at this table. */
  readonly allowLiveAnalysis: boolean;
}
/** The table options as Participants see them: the options, and whether the table has a Table Password, never the password. */
export interface ObservableTableOptions extends TableOptions {
  readonly hasTablePassword?: true;
}
/** A Table Password's length in characters. It is case-sensitive and never trimmed. */
export const tablePasswordLength = { minimum: 4, maximum: 64 } as const;
/** Online defaults when creation names no option. */
export const defaultOnlineActionTimeLimitSeconds: ActionTimeLimitSeconds = 30;
/**
 * An Online Table holds at most this many Participants: its joined players, the Bots its owner has not removed, and the
 * Table Owner's own place, which is held after they leave so that they can always return.
 */
export const onlineTableCapacity = 20;
export interface CreateTableSessionRequest {
  readonly requestId: string;
  /** Fixed for the table's life. Defaults to a Practice Table. */
  readonly mode?: TableMode;
  readonly configuration?: Partial<ObservableGameConfiguration>;
  readonly options?: Partial<TableOptions>;
  readonly bots?: readonly { readonly name: string; readonly playingStrategy: StrategyDescriptor }[];
  /** An Online Table's optional Table Password. It is never part of the creation's fingerprint or outcome. */
  readonly tablePassword?: string;
}
export interface CreationAcknowledgement {
  readonly ok: true;
  readonly tableSessionId: TableSessionId;
  readonly bindings: readonly ParticipantBinding[];
}
export interface ApplicationRejection {
  readonly ok: false;
  readonly rejection: {
    readonly code: string; readonly message: string; readonly field?: string;
    /** With `current-table-elsewhere`: the User's Current Table, which they must leave first. */
    readonly currentTableId?: TableSessionId;
  };
}
export type CreationOutcome = CreationAcknowledgement | ApplicationRejection;
export interface PokerMutationMetadata {
  readonly requestId: string;
  readonly expectedPokerRevision: Revision;
}
export interface SeatParticipantRequest extends PokerMutationMetadata {
  readonly participantId: ParticipantId;
  readonly seat: number;
  readonly buyIn?: ChipAmount;
}
/**
 * Deal. `refills`: Practice's Rebuy & deal, each a Participant with no chips rebought to `targetStack` in the commit
 * that deals, so the refill is presented with the deal.
 */
export interface StartHandRequest extends PokerMutationMetadata { readonly refills?: readonly Refill[] }
/** A rebuy of a Participant with no chips, made with the deal. */
export interface Refill { readonly participantId: ParticipantId; readonly targetStack: ChipAmount }
/** Stand Up: leave the Seat and cash out while remaining at the table. */
export interface StandUpParticipantRequest extends PokerMutationMetadata { readonly participantId: ParticipantId }
export interface MoveParticipantRequest extends PokerMutationMetadata { readonly participantId: ParticipantId; readonly seat: number }
export interface SetSittingOutRequest extends PokerMutationMetadata { readonly participantId: ParticipantId; readonly sittingOut: boolean }
export interface TopUpToRequest extends PokerMutationMetadata { readonly participantId: ParticipantId; readonly targetStack: ChipAmount }
export interface SetButtonRequest extends PokerMutationMetadata { readonly seat: number }
/** Leave Table: stand up if seated, then cease to be at the table. Self-service only. */
export interface LeaveTableRequest extends PokerMutationMetadata { readonly participantId: ParticipantId }
/**
 * Removal: the Table Owner ends a player's membership. During a Hand it waits for the Hand (an
 * After-Hand Request); when it applies the player stands up and can no longer join through any Join Link.
 */
export interface RemoveParticipantRequest extends PokerMutationMetadata { readonly participantId: ParticipantId }
/**
 * The Table Owner adds a Bot, at either table mode and at any time, even during a Hand. The Bot takes the open Seat
 * named, or the lowest open one, with the buy-in named (the table's default otherwise); it is dealt in from the
 * next Hand without a missed blind. Its name must differ from every other Participant's, ignoring case.
 */
export interface AddBotRequest extends PokerMutationMetadata {
  readonly name: string;
  readonly playingStrategy: StrategyDescriptor;
  readonly seat?: number;
  readonly buyIn?: ChipAmount;
}
/**
 * The Table Owner removes a Bot: it stands up, cashing out, and leaves the table. A Bot in a Hand goes after it
 * (an After-Hand Request, shown to everyone like a player's). Its name stays taken and its past Hands stay in the history.
 */
export interface RemoveBotRequest extends PokerMutationMetadata { readonly participantId: ParticipantId }
export type ParticipantManagementRequest = StandUpParticipantRequest | MoveParticipantRequest | SetSittingOutRequest | TopUpToRequest | SetButtonRequest | LeaveTableRequest | RemoveParticipantRequest | RemoveBotRequest;
export type ParticipantManagementKind = 'stand-up-participant' | 'move-participant' | 'set-sitting-out' | 'top-up-to' | 'set-button' | 'leave-table' | 'remove-participant' | 'remove-bot';
export interface ActRequest extends PokerMutationMetadata {
  readonly participantId: ParticipantId;
  readonly action: ConcreteAction;
}
export type PokerMutationRequest = SeatParticipantRequest | StartHandRequest | ActRequest | AddBotRequest | ParticipantManagementRequest;
/** A durable outcome contains no complete view; read the current view separately. */
export interface MutationAcknowledgement {
  readonly ok: true;
  readonly tableSessionId: TableSessionId;
  readonly pokerRevision: Revision;
  readonly sessionRevision: Revision;
  /** The request was made during a Hand: it is recorded as pending and applies when the Hand ends, with the Settle after its payout. */
  readonly afterHand?: true;
}
export type MutationOutcome = MutationAcknowledgement | ApplicationRejection;
/**
 * Joining carries a request ID but no expected revision: the joiner has not seen the table. A User who is not at a
 * table with a Table Password gives it too; it is never remembered with the request.
 */
export interface JoinTableRequest { readonly requestId: string; readonly tablePassword?: string }
/** The User's Participant at the table: the same one every time they join. */
export interface JoinAcknowledgement extends MutationAcknowledgement { readonly participantId: ParticipantId }
export type JoinOutcome = JoinAcknowledgement | ApplicationRejection;
/**
 * What an Online Table's Join Link, its own address, shows a User before they join. A table with a Table Password
 * shows a User who is not at it only its owner's name (`ProtectedJoinLinkPreview`).
 */
export type JoinLinkPreview = OpenJoinLinkPreview | ProtectedJoinLinkPreview;
export interface ProtectedJoinLinkPreview {
  readonly ok: true;
  readonly ownerName: string;
  readonly passwordRequired: true;
}
export interface OpenJoinLinkPreview {
  readonly ok: true;
  readonly ownerName: string;
  readonly passwordRequired?: undefined;
  readonly configuration: ObservableGameConfiguration;
  readonly options: TableOptions;
  /** How many of the table's `onlineTableCapacity` places are taken (see there). Joining is refused once all are. */
  readonly placesTaken: number;
  /** The requesting User has already joined, so joining returns their own Participant. */
  readonly alreadyJoined: boolean;
  /** The requesting User left this table earlier: joining returns them to their Participant under this original name. */
  readonly returningAs?: string;
}
/** Explicitly authorized completed-Hand Research output; never an Observable Game View. */
export interface CompletedHandInspection {
  readonly handId: HandId;
  readonly sequence: number;
  readonly buttonSeat: number;
  readonly smallBlindParticipantId: ParticipantId;
  readonly bigBlindParticipantId: ParticipantId;
  readonly participants: readonly { readonly participantId: ParticipantId; readonly seat: number; readonly holeCards: readonly Card[]; readonly contribution: ChipAmount; readonly anteContribution: ChipAmount; readonly folded: boolean; readonly allIn: boolean }[];
  readonly deck: readonly Card[];
  readonly drawnCardCount: number;
  readonly burns: readonly Card[];
  readonly board: readonly Card[];
  readonly pots: readonly { readonly amount: ChipAmount; readonly eligibleParticipantIds: readonly ParticipantId[] }[];
  readonly returns: readonly { readonly participantId: ParticipantId; readonly amount: ChipAmount }[];
  readonly payouts: readonly { readonly participantId: ParticipantId; readonly amount: ChipAmount }[];
}
export interface InspectHandRequest { readonly handId: HandId }
export type CompletedHandInspectionOutcome = { readonly ok: true; readonly tableSessionId: TableSessionId; readonly hand: CompletedHandInspection } | ApplicationRejection;
/** Owner application metadata, outside Participant histories and Policy inputs. */
export interface InspectionCapabilities {
  readonly adminMode: boolean;
  readonly completedHands: readonly { readonly handId: HandId; readonly sequence: number }[];
}
/** Fixed when a Table Session is created. */
export type TableMode = 'practice' | 'online';
/**
 * One entry of the saved-tables list: every table the User has a membership at, including those they left. It is built
 * from stored rows (mode, seat count, blinds, membership) and never loads a table, so it says nothing of play: how a Hand
 * stands and the User's stack come only from the Current Table's live copy. The size and stakes are absent only while
 * the stored table cannot be read.
 */
export interface SavedTable {
  readonly tableSessionId: TableSessionId;
  readonly mode: TableMode;
  readonly left?: true;
  /** A Closed Table: nobody can open, join or act at it. Its memberships have ended, so it is `left` too. */
  readonly closed?: true;
  /** When the User last opened this table, by the server's clock in epoch milliseconds; absent until they have. */
  readonly openedAt?: number;
  readonly seatCount?: number;
  readonly stakes?: Stakes;
}
export interface SavedTables { readonly tables: readonly SavedTable[] }
/**
 * What a presenting Presentation Phase presents. The deal reveals hole cards; a street reveal reveals that street's
 * board cards; the showdown turns the remaining hands up; the payout awards the pots and returns uncalled chips.
 */
export type PresentingPhaseKind = 'deal' | 'street' | 'showdown' | 'payout';
/**
 * A Presentation Phase's kind: one that presents something, or the Settle that follows each of them. In a Settle the
 * table is still: it presents nothing new, nothing moves, and nobody may act.
 */
export type PresentationPhaseKind = PresentingPhaseKind | 'settle';
/**
 * A server-timed interval in which no Participant may act. Clients show the step it presents from
 * `startsAt`; the next phase, or the Action Window, begins at `endsAt`. Phases are never poker commands.
 * Each presenting phase is followed by its Settle, unless that Settle's length is 0. A Hand's last phase is the
 * Settle after its payout: the Hand ends, and Deal is accepted, when that phase ends. A phase whose length comes from
 * its beats (each presenting phase: the deal, a street reveal, the showdown, the payout) carries what it presents as
 * `inputs` (ADR-0039).
 */
export type PresentationPhase = PresentationPhaseTiming & PresentedPhase;
interface PresentationPhaseTiming {
  readonly handId: HandId;
  /** The street presented: `preflop` for the deal, the street whose board cards a street reveal shows, and the street the Hand had reached for the showdown and the payout. */
  readonly street: Street;
  readonly startsAt: ServerTime;
  readonly endsAt: ServerTime;
  /** The phase's length: the total of its beats for its inputs. */
  readonly durationMs: number;
}
/** The interval in which the current decision's Participant may act. It opens when the preceding phase, a Settle, ends. */
export interface ActionWindow {
  readonly participantId: ParticipantId;
  readonly decisionId: DecisionId;
  readonly opensAt: ServerTime;
  /**
   * The Action Deadline of a player's window under an Action Time Limit: `opensAt` plus the limit. An action the
   * server receives later than this is rejected (`action-deadline-passed`), and the server plays the Timeout
   * Action (Check, or Fold when Check is not legal) as that Participant's decision. Bots never have one.
   */
  readonly deadlineAt?: ServerTime;
  /**
   * Present on a player's window when the table disallowed Live Analysis as the window opened: each window captures
   * Allow Live Analysis then, so a change between Hands applies from the next decision. Live Analysis of this
   * decision is refused (`live-analysis-disallowed`); post-action analysis and scoring are not affected.
   */
  readonly liveAnalysisDisallowed?: true;
}
/**
 * What an After-Hand Request changes: a change to a Participant that waits for the Hand in progress to end. A weaker
 * request is superseded by a stronger one (`sit-out` < `stand-up` < `leave-table` < `remove`): nothing a User asks for
 * undoes the owner's Removal. The server queues sit-outs of its own (an Online Timeout Action, a failed Bot).
 */
export type AfterHandRequestKind = 'sit-out' | 'stand-up' | 'leave-table' | 'remove';
/** How strong each kind is: a request replaces a pending one of the same Participant only if it is stronger. */
export const afterHandRequestStrength: Readonly<Record<AfterHandRequestKind, number>> = Object.freeze({ 'sit-out': 1, 'stand-up': 2, 'leave-table': 3, remove: 4 });
/** The public facts about a Participant that decide whether they are an Eligible Participant at an Online Table. */
export interface EligibilityFacts {
  readonly seat: number | null;
  readonly stack: ChipAmount;
  readonly sittingOut: boolean;
  readonly player: boolean;
  /** For a player: at least one live connection of their User is subscribed to the table. */
  readonly connected: boolean;
}
/** An Eligible Participant: seated with chips, not Sitting Out, and either a Bot or a connected player. */
export const isEligibleParticipant = (participant: EligibilityFacts): boolean => participant.seat !== null && participant.stack > 0 && !participant.sittingOut && (!participant.player || participant.connected);
/** Automatic Dealing deals only while at least two Eligible Participants remain, at least one of them a player: Bots never play on alone. */
export function canDealNextHand(participants: readonly EligibilityFacts[]): boolean {
  const ready = participants.filter(isEligibleParticipant);
  return ready.length >= 2 && ready.some(participant => participant.player);
}
/** An After-Hand Request, public to everyone at the table. The view and the Persisted Table Session list them as `pendingChanges`. */
export interface AfterHandRequest { readonly participantId: ParticipantId; readonly change: AfterHandRequestKind }
/**
 * The announced server time at which an Online Table deals its next Hand (Automatic Dealing). When it expires
 * the server rechecks eligibility: it deals if at least two Eligible Participants remain, at least one of them
 * a connected player, and otherwise cancels the countdown until the condition holds again.
 */
export interface NextHandCountdown {
  readonly startsAt: ServerTime;
  readonly endsAt: ServerTime;
  /** The server constant used for this countdown. */
  readonly durationMs: number;
}
/**
 * The current Hand's Presentation Phases, in order, the current decision's Action Window, if any, and, between
 * Hands at an Online Table, the announced Next-Hand Countdown.
 */
export interface TableSchedule {
  readonly phases: readonly PresentationPhase[];
  readonly actionWindow: ActionWindow | null;
  readonly nextHandCountdown?: NextHandCountdown;
}
/**
 * When the Hand of `phases` ends, or `undefined` when it has not been paid out: when its last phase, the Settle after
 * its payout, ends. The server accepts Deal and applies After-Hand Requests from this instant, and Automatic Dealing
 * announces the next Next-Hand Countdown from it; a Trainer shows the Hand as ended from it.
 */
export function handEndsAt(phases: readonly PresentationPhase[]): ServerTime | undefined {
  return phases.some(phase => phase.kind === 'payout') ? Math.max(...phases.map(phase => phase.endsAt)) : undefined;
}
/** Who becomes the Table Owner when the owner leaves, or that the table closes with no other player at it. */
export type OwnerSuccession = { readonly successorParticipantId: ParticipantId } | { readonly closes: true };
export interface ObservableTableSession {
  readonly tableSessionId: TableSessionId;
  readonly mode: TableMode;
  readonly options: ObservableTableOptions;
  /** The Participant this view was projected for: the viewing User's own. */
  readonly viewerParticipantId: ParticipantId;
  /** The Table Owner's Participant: who manages table options and Bots. Never a right to control another player. */
  readonly ownerParticipantId: ParticipantId;
  readonly pokerRevision: Revision;
  readonly sessionRevision: Revision;
  readonly bindings: readonly ParticipantBinding[];
  /**
   * The viewing User's current Trainer Configuration, presented beside the table's Allow Live Analysis. It belongs to
   * the User, not the table: changing it advances no revision (see `TrainerConfigurationChanged`).
   */
  readonly trainerConfiguration: TrainerConfiguration;
  readonly view: ObservableGameView;
  /** The committed schedule, durable with the revisions above. */
  readonly schedule: TableSchedule;
  /** When the server produced this view, so clients can estimate the server clock. */
  readonly serverTime: ServerTime;
  /** Changes asked for during the Hand in progress, applied together when it ends, with the Settle after its payout. Public. */
  readonly pendingChanges: readonly AfterHandRequest[];
  /**
   * At an Online Table, the players connected to it when the view was produced: their User has at least
   * one live connection subscribed to it. Public and transient: it is never persisted and changes no revision, and
   * each change is also published live (`table-presence`). A Practice Table, with its single player, has none.
   */
  readonly connectedParticipantIds?: readonly ParticipantId[];
  /**
   * The Participants who are no longer at the table: players who left it or were removed, and Bots the owner removed.
   * Public, and absent while nobody has departed. They keep their names in the history, and the owner is not offered
   * Removal of them.
   */
  readonly departedParticipantIds?: readonly ParticipantId[];
  /**
   * Only in the Table Owner's own view of an Online Table: what their Leave Table would do to ownership if they asked
   * for it now. Ownership passes to the earliest-joined player still at the table (ADR-0034), or, with nobody to take it,
   * the table closes. The server works out the join order, so the client only shows it.
   */
  readonly ownerSuccession?: OwnerSuccession;
  /** Application feedback; never part of the game view or a Policy input. */
  readonly runtimeStatus?: TableRuntimeStatus['status'];
  readonly inspection: InspectionCapabilities;
}
/** Every live update is a complete participant-safe snapshot of a committed aggregate. */
export interface ObservableTableUpdate extends ObservableTableSession {
  readonly type: 'table-update';
  readonly presentationEvents: readonly ObservablePresentationEvent[];
}
/** Transient controller/recovery feedback does not advance a durable revision. */
export interface TableRuntimeStatus {
  readonly type: 'table-status';
  readonly tableSessionId: TableSessionId;
  readonly status: { readonly phase: 'idle' | 'thinking' | 'failed' | 'recovering'; readonly participantId?: ParticipantId; readonly message?: string; readonly code?: 'capacity' | 'cancelled' | 'timeout' | 'failed' | 'incompatible' | 'invalid-policy' | 'selection-failed' | 'persistence-unavailable' };
}
/** Results remain HTTP resources; live analysis delivery only invalidates a request/attempt. */
export interface AnalysisUpdate {
  readonly type: 'analysis-update';
  readonly tableSessionId: TableSessionId;
  readonly resource: 'analysis' | 'summary';
  readonly requestId: string;
  readonly attemptId: string;
  readonly status: 'complete' | 'error';
}
/**
 * A User-scoped request the user channel reports on, named after its HTTP resource: a Score Summary over Sittings
 * (`/api/sittings/summaries`), or the score analysis a Sittings read with a score range waits on
 * (`/api/sittings/score-analyses`).
 */
export type HistoryAnalysisResource = 'sittings-summary' | 'sittings-scored';
/**
 * One of the User's Sittings requests reached a terminal state: one of its summaries completed (or its score
 * ranges left it empty), the score analysis a read waits on was decided, or it failed. Sent on the User's user channel only, once
 * that state is readable; like every notice it carries no result, and the client reads the request again over HTTP.
 */
export interface HistoryAnalysisUpdate {
  readonly type: 'history-analysis-update';
  readonly resource: HistoryAnalysisResource;
  readonly requestId: string;
  readonly attemptId: string;
  readonly status: 'complete' | 'error';
}
/**
 * A request whose pending count travels on the user channel, in `progress` messages: a Sittings request, or a
 * table's Score Summary (`summary`: a Hand's, the Session's, or Table History's). Each one also publishes a completion
 * or failure notice (`HistoryAnalysisUpdate`, or an `AnalysisUpdate` of the `summary` resource), so a pending request is
 * never left waiting on progress alone.
 */
export type ProgressResource = HistoryAnalysisResource | 'summary';
/** How far one pending request has got: how many of the analyses it needs have succeeded, out of all of them. */
export interface RequestProgress { readonly resource: ProgressResource; readonly requestId: string; readonly succeeded: number; readonly total: number }
/**
 * The latest count of every pending request of the User's, sent on their user channel at most once a second while
 * counts change (ADR-0026: results still refresh over HTTP after notices, and nothing polls). It carries counts only,
 * never results, and is never stored: after a reconnect the client reads each request over HTTP. A request leaves it
 * once its completion or failure notice is sent.
 */
export interface ProgressUpdate { readonly type: 'progress'; readonly progress: readonly RequestProgress[] }
/**
 * A Hand the User was dealt into completed at a table, sent on their user channel only, once the Hand is readable. Like
 * every notice it carries no result: a page showing that mode's Sittings (the ledger, an open Sitting sheet, Find
 * hands) reads them again over HTTP, which places the Hand in its Sitting, or in a new one after a 30-minute gap.
 */
export interface HandCompletedUpdate { readonly type: 'hand-completed'; readonly tableSessionId: TableSessionId; readonly mode: TableMode }
export interface UserChannelReady { readonly type: 'user-channel-ready' }
/**
 * The User's Trainer Configuration changed, sent on their user channel to every one of their connections once the
 * change is readable. It carries nothing: each tab reads the configuration and its analysis state again over HTTP.
 */
export interface TrainerConfigurationChanged { readonly type: 'trainer-configuration-changed' }
export interface SubscribeTable { readonly type: 'subscribe-table'; readonly requestId: string; readonly tableSessionId: TableSessionId }
export interface UnsubscribeTable { readonly type: 'unsubscribe-table'; readonly requestId: string; readonly tableSessionId: TableSessionId }
export type ClientLiveMessage = SubscribeTable | UnsubscribeTable;
export type TableSubscriptionResult = {
  readonly type: 'table-subscription-result';
  readonly requestId: string;
  readonly tableSessionId: TableSessionId;
} & ({ readonly status: 'subscribed' | 'unsubscribed' } | { readonly status: 'rejected'; readonly code: 'not-found' | 'unavailable' });
/**
 * The last message a User's subscription receives after their Participant leaves the table or is removed, or the
 * table closes.
 * Their client returns to its saved tables.
 */
export interface TableMembershipEnded {
  readonly type: 'table-membership-ended';
  readonly tableSessionId: TableSessionId;
  /** The table closed, which ended everyone's membership: it is a Closed Table now. */
  readonly closed?: true;
}
/**
 * A change of who is connected at an Online Table, sent to everyone subscribed to it. Transient like
 * `table-status`: it advances no revision, and every complete view carries the same list.
 */
export interface TablePresence { readonly type: 'table-presence'; readonly tableSessionId: TableSessionId; readonly connectedParticipantIds: readonly ParticipantId[] }
export type TableLiveMessage = ObservableTableUpdate | TableRuntimeStatus | AnalysisUpdate | TableMembershipEnded | TablePresence;
export type ServerLiveMessage = UserChannelReady | TrainerConfigurationChanged | ProgressUpdate | HistoryAnalysisUpdate | HandCompletedUpdate | TableSubscriptionResult | TableLiveMessage;
export const defaultConfiguration: Readonly<ObservableGameConfiguration> = Object.freeze({
  seatCount: 6, smallBlind: 10, bigBlind: 20, ante: 0,
  minimumBuyIn: 1000, defaultBuyIn: 1000, maximumBuyIn: 1000,
  allowSeatChanges: true,
});
export const baselinePlayingStrategy: StrategyDescriptor = Object.freeze({
  policy: Object.freeze({ id: 'uniform-choice', version: 'v1', configuration: Object.freeze({}) }),
  selector: Object.freeze({ id: 'seeded-sampling', version: 'v1', configuration: Object.freeze({}) }),
});
export const simpleHeuristicPlayingStrategy: StrategyDescriptor = Object.freeze({
  policy: Object.freeze({ id: 'simple-heuristic', version: 'v1', configuration: Object.freeze({}) }),
  selector: baselinePlayingStrategy.selector,
});
export const defaultPlayingStrategy = simpleHeuristicPlayingStrategy;
export const defaultTrainerConfiguration: TrainerConfiguration = Object.freeze({ referenceStrategy: defaultPlayingStrategy, liveAnalysis: true });

export interface ControllerMutationMetadata { readonly requestId: string; readonly expectedSessionRevision: Revision; readonly participantId: ParticipantId }
export interface SetPlayingStrategyRequest extends ControllerMutationMetadata { readonly playingStrategy: StrategyDescriptor }
export interface RetryBotRequest extends ControllerMutationMetadata {}
/**
 * Sets the requesting User's Trainer Configuration, for every table. A User-scoped request, not a table mutation: it
 * carries no revision, and repeating it with the same request ID applies it once.
 */
export interface SetTrainerConfigurationRequest {
  readonly requestId: string;
  readonly trainerConfiguration: TrainerConfiguration;
}
/** The User's Trainer Configuration, as read or as a change left it. */
export interface TrainerConfigurationAcknowledgement { readonly ok: true; readonly trainerConfiguration: TrainerConfiguration }
export type TrainerConfigurationOutcome = TrainerConfigurationAcknowledgement | ApplicationRejection;
/**
 * The options the Table Owner can change at an Online Table, between Hands. Each is optional; the request names only
 * what it changes. There is no way to turn the Action Time Limit off: an Online Table always has one.
 */
export interface TableOptionChanges {
  readonly actionTimeLimitSeconds?: ActionTimeLimitSeconds;
  readonly allowLiveAnalysis?: boolean;
  /** Applied through CashGame, so the Observable Game Configuration shows the current value. */
  readonly allowSeatChanges?: boolean;
}
/**
 * The Table Owner changes the table options of an Online Table between Hands. `options` names only the options to
 * change, at least one. Everyone at the table sees the change. Allow Live Analysis applies from the next Action Window
 * that opens: each window captures it.
 */
export interface SetTableOptionsRequest {
  readonly requestId: string;
  readonly expectedSessionRevision: Revision;
  readonly options: TableOptionChanges;
}
/**
 * The Table Owner sets, changes (`tablePassword`) or removes (`null`) an Online Table's Table Password, at any time,
 * even during a Hand. There is no expected revision: the latest password wins, and nobody at the table is affected.
 */
export interface SetTablePasswordRequest {
  readonly requestId: string;
  readonly tablePassword: string | null;
}
export const highestProbabilityPlayingStrategy: StrategyDescriptor = Object.freeze({ policy: baselinePlayingStrategy.policy, selector: Object.freeze({ id: 'highest-probability', version: 'v1', configuration: Object.freeze({}) }) });
/**
 * Every Strategy the server supports: two Policies under two selectors. The browser may offer only these. The server
 * (`isSupportedStrategy`) remains the authority and refuses anything else.
 */
export const supportedStrategies: readonly StrategyDescriptor[] = Object.freeze([
  simpleHeuristicPlayingStrategy,
  Object.freeze({ policy: simpleHeuristicPlayingStrategy.policy, selector: highestProbabilityPlayingStrategy.selector }),
  baselinePlayingStrategy,
  highestProbabilityPlayingStrategy,
]);
/** A Counterfactual Comparison holds the Reference Strategy and at most this many more Strategies (ADR-0041). */
export const maximumComparedStrategies = 3;
/** A supported Strategy's name in an address, `policy:selector`; stable, and the same for the same Strategy everywhere. */
export const strategyToken = (strategy: StrategyDescriptor): string => `${strategy.policy.id}:${strategy.selector.id}`;
/** The supported Strategy a token names, or undefined for anything else. */
export const strategyFromToken = (token: unknown): StrategyDescriptor | undefined => typeof token === 'string' ? supportedStrategies.find(strategy => strategyToken(strategy) === token) : undefined;

/** Reproducible evaluation identity; effective seeds never enter a game view. */
export interface EvaluationIdentity {
  readonly tableSessionId: TableSessionId;
  readonly participantId: ParticipantId;
  readonly handId: HandId;
  readonly decisionId: string;
  readonly referenceStrategy: StrategyDescriptor;
  readonly inputFingerprint: string;
  readonly evaluationSeed: string;
  readonly selectionSeed: string;
  readonly engineVersion: 'v1';
  readonly randomVersion: 'v1';
  readonly evaluationVersion: 'v1';
}
export interface ReferenceStrategyEvaluation {
  readonly policyResult: { readonly choices: readonly { readonly action: ConcreteAction; readonly probability: number }[] };
  readonly selectedAction: ConcreteAction;
  readonly actionProbabilities: readonly ActionProbability[];
}
export interface ActionProbability { readonly type: ConcreteAction['type']; readonly probability: number }
export interface DecisionScores {
  readonly decisionScore: number;
  readonly actionRankScore: number;
  readonly actionProbabilities: readonly ActionProbability[];
}
export type AnalysisFailureCode = 'capacity' | 'cancelled' | 'timeout' | 'failed' | 'incompatible' | 'invalid-policy' | 'selection-failed' | 'persistence-unavailable';
export interface ScoredDecision { readonly acceptedAction: ConcreteAction; readonly scoringMethodVersion: 'v1' }
export interface AnalysisRequestIdentity extends EvaluationIdentity {
  readonly ok: true; readonly requestId: string; readonly attemptId: string;
  readonly scoredDecision?: ScoredDecision;
  readonly evaluationRequestId?: string;
}
export type DecisionAnalysis = AnalysisRequestIdentity & (
  | { readonly status: 'pending' }
  | { readonly status: 'complete'; readonly evaluation: ReferenceStrategyEvaluation; readonly scores?: DecisionScores }
  | { readonly status: 'error'; readonly error: { readonly code: AnalysisFailureCode; readonly message: string } }
);
/**
 * `POST /table-sessions/:id/analysis`. `live` asks for Live Analysis, `history` asks from Table History. `strategy`
 * (optional, supported Strategies only) names the Strategy to analyze an accepted decision under instead of the User's
 * Reference Strategy, for a Counterfactual Comparison: each Strategy is its own request and its own result, on the same
 * frozen inputs and seeds. Absent, the User's Reference Strategy applies. It cannot be combined with `live`.
 */
export interface GetOrStartAnalysisRequest { readonly decisionId: string; readonly live?: true; readonly history?: true; readonly strategy?: StrategyDescriptor }

/**
 * One immutable, explicitly requested set of accepted player decisions. `progress` is how many of the analyses it needs
 * have succeeded, out of all of them: while it is Analyzing the same count travels on the user channel (`progress`
 * messages of the `summary` resource), and every HTTP response reports the latest one.
 */
interface ScoreSummaryMetadata {
  readonly ok: true; readonly tableSessionId: TableSessionId; readonly progress: HistorySummaryProgress;
  readonly requestId: string; readonly attemptId: string; readonly capturedPokerRevision: Revision;
  readonly decisionIds: readonly string[]; readonly decisionCount: number; readonly referenceStrategy: StrategyDescriptor;
}
export type ScoreSummaryScope = { readonly scope: 'hand'; readonly handId: HandId } | { readonly scope: 'table-session' };
export type ScoreSummaryIdentity = ScoreSummaryMetadata & ScoreSummaryScope;
export type ScoreSummary = ScoreSummaryIdentity & (
  | { readonly status: 'empty' | 'pending' }
  | {
    readonly status: 'complete'; readonly averages: ScoreAverages;
    /** Every decision the summary covers, with its scores under the summary's Strategy: Table History shows them beside the decisions. */
    readonly decisions?: readonly TableSummaryDecision[];
  }
  | { readonly status: 'error'; readonly error: { readonly code: AnalysisFailureCode; readonly message: string } }
);
/** One decision a finished table Score Summary covers, with its scores. */
export interface TableSummaryDecision { readonly decisionId: DecisionId; readonly decisionScore: number; readonly actionRankScore: number }

export type HandScoreSummary = ScoreSummary & { readonly scope: 'hand'; readonly handId: HandId };
export type TableSessionScoreSummary = ScoreSummary & { readonly scope: 'table-session' };

export interface ScoreAverages { readonly decisionScore: number; readonly actionRankScore: number }

export * from './presentation.js';
export * from './history.js';
export * from './history-filter.js';
export * from './sittings.js';
