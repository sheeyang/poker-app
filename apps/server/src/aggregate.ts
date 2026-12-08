import type { AfterHandRequest, StrategyDescriptor, TableMode, TableOptions, TableSchedule, TrainerConfiguration } from '@poker/contracts';
import type { TableRecord } from '@poker/engine';
import { emptySchedule } from './schedule.js';
/**
 * A player's application membership. Only `joined` grants access to the table.
 * The membership index (`table_memberships`) mirrors it in the same transaction as each commit.
 */
export type MembershipStatus = 'joined' | 'left';
export interface PersistedPlayerBinding {
  readonly participantId: string;
  readonly name: string;
  readonly controller: { readonly kind: 'player' };
  /** The User who is this Participant's Controller. It never changes. */
  readonly userId: string;
  readonly membership: MembershipStatus;
}
export interface PersistedBotBinding {
  readonly participantId: string;
  readonly name: string;
  readonly controller: { readonly kind: 'bot'; readonly playingStrategy: StrategyDescriptor };
  readonly assignmentId?: string;
  /**
   * The owner removed this Bot: it has stood up and left the table. The binding stays so its name stays taken and
   * the Hands it played keep their names; it is never seated, managed or asked for a decision again.
   */
  readonly removed?: true;
}
export type PersistedBinding = PersistedPlayerBinding | PersistedBotBinding;
export interface BotActionProvenance {
  readonly commandIndex: number;
  readonly participantId: string;
  readonly handId: string;
  readonly decisionId: string;
  readonly playingStrategy: StrategyDescriptor;
  readonly assignmentId: string;
  readonly evaluationSeed: string;
  readonly selectionSeed: string;
  readonly inputFingerprint: string;
  readonly evaluationRequestId: string;
}
export interface PersistedTable {
  readonly schemaVersion: 5;
  readonly tableId: string;
  /** Table Ownership: table options, Bots and inspection. Never control of another player. */
  readonly ownerUserId: string;
  readonly mode: TableMode;
  readonly options: TableOptions;
  readonly pokerRecord: TableRecord;
  readonly bindings: readonly PersistedBinding[];
  readonly pokerRevision: number;
  readonly tableRevision: number;
  readonly adminMode: boolean;
  readonly botProvenance?: readonly BotActionProvenance[];
  /**
   * The server time (ms) each completed Hand was completed, by HandId (Table History, ADR-0040). Recorded beside the
   * poker record, never in it. Every completed Hand has an entry once the table is restored (`withCompletionTimes`).
   */
  readonly handCompletedAt: Readonly<Record<string, number>>;
  /**
   * Server-owned play timing, written in the same transaction as the commit that produced it
   * (`schedule.ts`). Never part of `pokerRecord`.
   */
  readonly schedule: TableSchedule;
  /**
   * After-Hand requests: changes to a player asked for during a Hand (`after-hand.ts`). At most one
   * per Participant, in the order first asked. The server applies them all in one committed transition when
   * the Hand ends (the Settle after its payout), and clears them in the same transaction.
   */
  readonly pendingChanges: readonly AfterHandRequest[];
  /**
   * The Action Window most recently closed by its Timeout Action, with the poker revision at which it was open.
   * A late act aimed at that decision (same Participant and expected revision) is then told its deadline passed,
   * rather than that the table changed. Server-only: never projected.
   */
  readonly timedOutWindow?: { readonly participantId: string; readonly decisionId: string; readonly deadlineAt: number; readonly pokerRevision: number };
  /**
   * An Online Table's Table Password, as a salted, slow hash (`table-password.ts`), never the password. Server-only:
   * Participants are told only that it is set (`hasTablePassword` in the projected options).
   */
  readonly tablePasswordHash?: string;
  /**
   * A Closed Table (`closing.ts`): an Online Table idle for 24 hours, whose memberships have all ended. Nobody can open,
   * join or act at it, and it is never loaded again. The `closed` column mirrors it.
   */
  readonly closed?: true;
}
/**
 * What versions 1 to 4 named `tableId` and `tableRevision`, when a table was called a Table Session. Read-only.
 */
interface LegacyTableNames { readonly tableSessionId: string; readonly sessionRevision: number }
/**
 * Written before version 5 renamed those two keys. One written before completion times were recorded has no
 * `handCompletedAt`, and one whose table spans that change lacks its earlier Hands' entries: restoring the table fills
 * them (`withCompletionTimes`). Read-only.
 */
export interface PersistedTableV4 extends Omit<PersistedTable, 'schemaVersion' | 'tableId' | 'tableRevision' | 'handCompletedAt'>, LegacyTableNames {
  readonly schemaVersion: 4;
  readonly handCompletedAt?: PersistedTable['handCompletedAt'];
}
/**
 * A player's binding as stored before version 4, when a player's controller kind was `'human'`. Read-only: version 4
 * names it `'player'`.
 */
export type LegacyPlayerBinding = Omit<PersistedPlayerBinding, 'controller'> & { readonly controller: { readonly kind: 'human' } };
/** Written before the controller kind became `'player'`. Read-only. */
export interface PersistedTableV3 extends Omit<PersistedTableV4, 'schemaVersion' | 'bindings'> {
  readonly schemaVersion: 3;
  readonly bindings: readonly (LegacyPlayerBinding | PersistedBotBinding)[];
}
/**
 * Written before M6: each player kept its own Trainer configuration, which is discarded on reading. The
 * Trainer Configuration belongs to the User now (ADR-0041). Read-only.
 */
export interface PersistedTableV2 extends Omit<PersistedTableV3, 'schemaVersion' | 'bindings'> {
  readonly schemaVersion: 2;
  readonly bindings: readonly ((LegacyPlayerBinding & { readonly trainerConfiguration?: TrainerConfiguration }) | PersistedBotBinding)[];
}
/** Written before M4: one player, its owner, and a table-level Trainer configuration. Read-only. */
export interface PersistedTableV1 extends LegacyTableNames {
  readonly schemaVersion: 1;
  readonly ownerUserId: string;
  readonly pokerRecord: TableRecord;
  readonly bindings: readonly (Omit<LegacyPlayerBinding, 'membership'> | PersistedBotBinding)[];
  readonly trainerConfiguration: TrainerConfiguration;
  readonly pokerRevision: number;
  readonly adminMode: boolean;
  readonly botProvenance?: readonly BotActionProvenance[];
}
/** Any version found in `tables.aggregate`. Read it only through `upgradeTable`. */
export type StoredTable = PersistedTableV1 | PersistedTableV2 | PersistedTableV3 | PersistedTableV4 | PersistedTable;
/** Version-1 tables are Practice Tables. The membership index backfill in schema.sql relies on this too. */
export const legacyTableMode: TableMode = 'practice';
/** Practice Tables have no Action Time Limit unless they ask for one. */
export const defaultPracticeOptions: TableOptions = { actionTimeLimitSeconds: null, allowLiveAnalysis: true };

/**
 * Upgrades every stored version in memory, or `undefined` for a row that is not one of them. The row is rewritten in
 * the current version at its next commit. Each version names exactly one format (ADR-0032 on ADR-0014): a row lacking
 * a part of its version's format is not guessed at, and no key is stripped but the ones named here.
 *
 * Every Trainer configuration a table kept, per Participant (version 2) or for the table (version 1), is discarded: the
 * User's own applies (ADR-0041). Version 1 loads as a Practice Table whose player is joined. It predates scheduled play,
 * so it loads with an empty schedule: its current decision, if any, has no recorded Action Window, and the restoring
 * caller opens one (`mutations.ts` `restorable`). Versions 1 to 3 name a player's controller kind `'human'`; version 4
 * names it `'player'`. Versions 1 to 4 name the table's ID and revision `tableSessionId` and `sessionRevision`.
 *
 * Any new SQL on the stored controller kind must accept both `'human'` and `'player'`: a row is rewritten only when
 * its table next commits. The query in `schema.sql` that matches `'human'` reads version-1 rows, which hold only that
 * value, and stays as it is.
 */
export function upgradeTable(stored: StoredTable): PersistedTable | undefined {
  if (stored.schemaVersion === 5) return complete(stored) && stored.tableId && stored.handCompletedAt ? stored : undefined;
  if (stored.schemaVersion === 4) {
    const upgraded: PersistedTable = { ...withTableNames(stored), schemaVersion: 5, handCompletedAt: stored.handCompletedAt ?? {} };
    return complete(upgraded) ? upgraded : undefined;
  }
  if (stored.schemaVersion === 3) {
    const upgraded: PersistedTable = { ...withTableNames(stored), schemaVersion: 5, handCompletedAt: stored.handCompletedAt ?? {}, bindings: stored.bindings.map(withPlayerKind) };
    return complete(upgraded) ? upgraded : undefined;
  }
  if (stored.schemaVersion === 2) {
    const upgraded: PersistedTable = { ...withTableNames(stored), schemaVersion: 5, handCompletedAt: stored.handCompletedAt ?? {}, bindings: stored.bindings.map(binding => withPlayerKind(withoutTrainerConfiguration(binding))) };
    return complete(upgraded) ? upgraded : undefined;
  }
  if (stored.schemaVersion !== 1) return undefined;
  const { trainerConfiguration: _discarded, ...rest } = stored;
  return {
    ...withTableNames(rest), schemaVersion: 5, mode: legacyTableMode, options: defaultPracticeOptions, schedule: emptySchedule, pendingChanges: [], handCompletedAt: {},
    bindings: stored.bindings.map((binding): PersistedBinding => isLegacyPlayer(binding)
      ? { ...withPlayerKind(withoutTrainerConfiguration(binding)), membership: 'joined' } as PersistedPlayerBinding
      : binding),
  };
}
/**
 * The table with a completion time for each of its completed Hands, given in the order they completed (ADR-0014). A
 * Hand completed before completion times were recorded takes the time of the next Hand that has one or, when no later
 * Hand has one, `lastCommittedAt`: the table's last commit, which came at or after it. The table's next commit writes
 * the filled times, and they are kept from then on.
 */
export function withCompletionTimes(aggregate: PersistedTable, completedHandIds: readonly string[], lastCommittedAt: number): PersistedTable {
  if (completedHandIds.every(handId => aggregate.handCompletedAt[handId] !== undefined)) return aggregate;
  const filled: Record<string, number> = { ...aggregate.handCompletedAt };
  let next = lastCommittedAt;
  for (const handId of [...completedHandIds].reverse()) next = filled[handId] ??= next;
  return { ...aggregate, handCompletedAt: filled };
}
const complete = (aggregate: PersistedTable) => !!(aggregate.mode && aggregate.options && aggregate.schedule && aggregate.pendingChanges);
/** A row of an older version with the current names for the table's ID and revision. */
function withTableNames<T extends LegacyTableNames>({ tableSessionId, sessionRevision, ...rest }: T) {
  return { ...rest, tableId: tableSessionId, tableRevision: sessionRevision };
}
function withoutTrainerConfiguration<T extends object>(binding: T & { readonly trainerConfiguration?: TrainerConfiguration }): T {
  if (!('trainerConfiguration' in binding)) return binding;
  const { trainerConfiguration: _discarded, ...rest } = binding;
  return rest as unknown as T;
}
/** A binding of an older version with the current controller kind: a `'human'` player becomes a `'player'`; a Bot is unchanged. */
function withPlayerKind(binding: Omit<LegacyPlayerBinding, 'membership'> | LegacyPlayerBinding | PersistedBotBinding): PersistedBinding {
  // A version-1 binding has no membership yet: the caller adds it.
  return isLegacyPlayer(binding) ? { ...binding, controller: { kind: 'player' } } as PersistedBinding : binding;
}
const isLegacyPlayer = <B extends { readonly controller: { readonly kind: string } }>(binding: B): binding is Extract<B, { readonly controller: { readonly kind: 'human' } }> => binding.controller.kind === 'human';
export const isPlayer = (binding: PersistedBinding | undefined): binding is PersistedPlayerBinding => binding?.controller.kind === 'player';
export const isBot = (binding: PersistedBinding | undefined): binding is PersistedBotBinding => binding?.controller.kind === 'bot';
export const playerBindings = (aggregate: PersistedTable) => aggregate.bindings.filter(isPlayer);
/** The joined, unremoved player whose Controller is this User. */
export const memberBinding = (aggregate: PersistedTable, userId: string) => playerBindings(aggregate).find(binding => binding.userId === userId && binding.membership === 'joined');
export const findBinding = (aggregate: PersistedTable, participantId: unknown) => aggregate.bindings.find(binding => binding.participantId === participantId);
/**
 * The places of an Online Table's `onlineTableCapacity` that are taken: every joined player and every Bot
 * the owner has not removed. None is held for anyone who left, a former Table Owner included (ADR-0034).
 */
export function placesTaken(aggregate: PersistedTable): number {
  const joined = playerBindings(aggregate).filter(binding => binding.membership === 'joined').length;
  const bots = aggregate.bindings.filter(binding => isBot(binding) && !binding.removed).length;
  return joined + bots;
}
