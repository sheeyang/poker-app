import { useId, useState, type ReactNode } from 'react';
import type { ConcreteAction, ObservableTable } from '@poker/contracts';
import { RequestFailure } from '@poker/client';
import { Icon } from './icons.js';
import { chips, potTotal, presetTotal, type SizedAction } from './table-model.js';
import { useTrainerStore, type Command } from './trainer-store.js';
import { nextHandLabel, waitingDetail, type NextHandStatus } from './online-status.js';
import { afterHandRequestOf, afterHandRequestLabel } from './self-service.js';

/** Ways out of the tray at an Online Table: sitting down, sharing the Join Link (owner only) and adding a Bot (owner only). */
export interface OnlineTrayActions {
  readonly chooseSeat: () => void;
  readonly rebuy?: () => void;
  readonly openJoinLink?: () => void;
  readonly addBot?: () => void;
}

export function CommandFeedback({ command }: { command: Command }) {
  if (command.sending || !command.pending && !command.error) return null;
  const code = command.error instanceof RequestFailure ? command.error.code : undefined;
  // A creation refused for the User's Current Table is explained in the creation form, beside what was refused.
  if (code === 'current-table-elsewhere' && !command.pending) return null;
  const aborted = code === 'commit-not-applied';
  // A late action: the server played the Timeout Action instead, and its message says which.
  const late = code === 'action-deadline-passed';
  return <div className={`command-feedback ${command.error ? 'notice-error' : ''}`} role={command.error ? 'alert' : 'status'}>
    <div><strong>{command.sending ? 'Confirming your request…' : aborted ? 'This attempt was not applied.' : late ? 'Your time ran out.' : code === 'rate-limited' ? 'Too many requests.' : command.pending ? 'Waiting for confirmation.' : 'The request was not accepted.'}</strong><p>{command.error?.message ?? 'Your last confirmed table stays visible.'}</p></div>
    {command.pending && !command.sending && !aborted && <button onClick={command.check}>Check status</button>}
    {(!command.pending || aborted) && <button onClick={command.dismiss}>{aborted ? 'Start a new attempt' : 'Dismiss'}</button>}
  </div>;
}

/**
 * `actionOpen`: the viewer's Action Window is open now, on the estimated server clock, and its Action Deadline
 * has not been reached. The time left to act is on the acting seat, not here.
 * `dealOpen`: the last Hand has ended (the Settle after its payout) and its After-Hand Requests are applied, so Deal (and Rebuy & deal) is available.
 * `nextHand`: between Hands at an Online Table, that the next Hand is coming up, or why it is not.
 *
 * A seated viewer always sees the action controls while play goes on, greyed out when they cannot act, with a line
 * saying what the table waits for. They give way only to something else to do (deal, rebuy, return, invite).
 */
export function ActionTray({ table, actionOpen, dealOpen, nextHand, command, openSettings, review, online }: { table: ObservableTable; actionOpen: boolean; dealOpen: boolean; nextHand?: NextHandStatus; command: Command; openSettings: () => void; review?: (decisionId?: string) => void; online?: OnlineTrayActions }) {
  const state = table.view.state;
  const viewerId = table.viewerParticipantId;
  const participant = state.participants.find(p => p.participantId === viewerId);
  const blocked = command.busy || table.runtimeStatus?.phase === 'recovering';
  // Action controls show during the preceding Presentation Phase but enable only inside the window.
  const busy = blocked || !actionOpen;
  const submit = (action: 'start' | ConcreteAction) => {
    const metadata = { requestId: crypto.randomUUID(), expectedPokerRevision: table.pokerRevision };
    command.submit(action === 'start' ? { tableId: table.tableId, kind: 'start', body: metadata } : { tableId: table.tableId, kind: 'act', body: { ...metadata, participantId: viewerId, action } });
  };
  const pending = afterHandRequestOf(table, viewerId);
  const watching = participant?.seat == null;
  const dealtNext = !watching && !participant.sittingOut && participant.stack > 0 && (nextHand?.kind === 'countdown' || nextHand?.kind === 'soon');
  if (state.status !== 'active-hand' && table.mode === 'online' && dealtNext) {
    const decision = state.status === 'completed-hand' ? table.view.history.find(h => h.handId === state.handId)?.decisions.filter(d => d.action.participantId === viewerId).at(-1) : undefined;
    return <ActionControls table={table} disabled submit={submit} note={<><span role="status">{pending ? `${afterHandRequestLabel(pending)}. ` : ''}{nextHandLabel(nextHand)}.</span>{review && decision && <button type="button" className="text-button" onClick={() => review(decision.decisionId)}>Review hand</button>}</>} />;
  }
  if (state.status !== 'active-hand') return table.mode === 'online' ? <OnlineBetweenHands table={table} nextHand={nextHand} busy={blocked} handEnded={dealOpen} command={command} openSettings={openSettings} review={review} online={online} /> : <NextHand table={table} busy={blocked || !dealOpen} command={command} openSettings={openSettings} review={review} />;
  const waiting = table.runtimeStatus?.phase === 'failed' && table.mode === 'practice' ? 'Use Try again above the table to continue.' : `Waiting for ${table.bindings.find(b => b.participantId === state.actorId)?.name ?? 'the table'}.`;
  if (state.actorId !== viewerId && watching) return <div className="action-tray idle-tray" role="status"><div><strong>You’re watching this hand.</strong><p>{waiting}{online ? ' Sit down now to be dealt in from the next hand.' : ''}</p></div>
    {/* Taking a Seat at an Online Table never waits for the Hand: the newcomer is dealt in from the next one. */}
    <span className="waiting-dots" aria-hidden="true"><i /><i /><i /></span></div>;
  if (state.actorId !== viewerId) {
    // A Timeout Action at an Online Table queues the viewer's sit-out, so they learn it while the Hand plays on.
    const standing = pending ? `${afterHandRequestLabel(pending)}. ` : participant?.folded ? 'You folded. ' : participant?.allIn ? 'You’re all-in. ' : participant?.sittingOut ? 'You’re sitting out. ' : '';
    return <ActionControls table={table} disabled submit={submit} note={<span role="status">{standing}{waiting}</span>} />;
  }
  return <ActionControls table={table} disabled={busy} submit={submit} />;
}

/**
 * Fold, Check or Call, and Bet or Raise, always all three in the same places. What the viewer cannot do is greyed out:
 * everything while it is not their turn, when `note` takes the place of the sizing hint, and sizing on a turn without it.
 */
function ActionControls({ table, disabled, submit, note }: { table: ObservableTable; disabled: boolean; submit: (action: ConcreteAction) => void; note?: ReactNode }) {
  const state = table.view.state;
  const participant = state.participants.find(p => p.participantId === table.viewerParticipantId);
  const sized = state.legalActions.find((a): a is SizedAction => 'minimum' in a);
  // Off turn there are no legal actions to name, so the wagers on the table say which controls to show.
  const price = state.status === 'active-hand' ? Math.max(0, ...state.participants.map(p => p.wager ?? 0)) : 0;
  const calling = state.legalActions.length ? state.legalActions.some(a => a.type === 'call') : (participant?.wager ?? 0) < price;
  const type = sized?.type ?? (price > 0 ? 'raise' : 'bet');
  return <div className="action-tray">
    <div className="action-context"><span>Stack {chips(participant?.stack ?? 0)} chips</span></div>
    <div className="quick-actions">
      <button className="action-button action-fold" disabled={disabled} onClick={() => submit({ type: 'fold' })}><span>Fold</span></button>
      {calling
        ? <button className="action-button action-call" key="call" disabled={disabled} onClick={() => submit({ type: 'call' })}><span>Call</span>{state.amountToCall !== undefined && <strong>{chips(state.amountToCall)}</strong>}</button>
        : <button className="action-button action-check" key="check" disabled={disabled} onClick={() => submit({ type: 'check' })}><span>Check</span></button>}
    </div>
    <Sizing key={sized ? `${state.decisionId}-${type}` : 'unavailable'} type={type} action={sized} table={table} disabled={disabled || !sized} submit={submit} note={note} />
  </div>;
}

/**
 * Online Tables deal Hands themselves, so between Hands a Participant follows the Next-Hand Countdown, chooses a
 * seat, returns from sitting out (always their own explicit choice), or reviews.
 */
function OnlineBetweenHands({ table, nextHand, busy, handEnded, command, openSettings, review, online }: { table: ObservableTable; nextHand?: NextHandStatus; busy: boolean; handEnded: boolean; command: Command; openSettings: () => void; review?: (decisionId?: string) => void; online?: OnlineTrayActions }) {
  const state = table.view.state;
  const viewer = state.participants.find(p => p.participantId === table.viewerParticipantId);
  const decisions = table.view.history.find(h => h.handId === state.handId)?.decisions.filter(d => d.action.participantId === table.viewerParticipantId) ?? [];
  const seated = viewer?.seat != null;
  const sittingOut = seated && viewer.sittingOut;
  const pending = afterHandRequestOf(table, table.viewerParticipantId);
  // While the table cannot deal, the tray names what it is waiting for and offers the way forward.
  const reason = nextHand?.kind === 'waiting' ? nextHand.reason : undefined;
  const needsParticipants = reason?.kind === 'participants';
  const resume = () => command.submit({ tableId: table.tableId, kind: 'manage', operation: 'set-sitting-out', body: { requestId: crypto.randomUUID(), expectedPokerRevision: table.pokerRevision, participantId: table.viewerParticipantId, sittingOut: false } });
  const detail = pending ? `${afterHandRequestLabel(pending)}.` : reason ? waitingDetail(reason, table.viewerParticipantId === table.ownerParticipantId, !!online?.addBot) : sittingOut ? 'You’re sitting out, so you’re not dealt in until you return.' : seated ? 'Hands at an online table are dealt automatically.' : 'You’re watching. Take an open seat to play; you’re dealt in from the next hand.';
  return <div className="action-tray idle-tray next-hand online-next-hand">
    <div className="next-hand-copy" role="status"><strong>{nextHandLabel(nextHand) ?? 'Waiting for the next hand'}</strong><p>{detail}</p></div>
    <div className="next-hand-actions">
      {state.status === 'completed-hand' && review && decisions.length > 0 && <button className="quiet-button" onClick={() => review(decisions.at(-1)?.decisionId)}>Review hand <Icon name="chart" size={17} /></button>}
      {needsParticipants && online?.addBot && <button className="quiet-button" disabled={busy} onClick={online.addBot}>Add a bot</button>}
      {needsParticipants && online?.openJoinLink && <button className="primary" onClick={online.openJoinLink}><Icon name="link" size={18} />Share join link</button>}
      {/* A stack shows its winnings once the payout is presented, so an empty stack waits for it before offering a rebuy. */}
      {seated && !pending && (viewer.stack === 0
        ? handEnded && <button className="primary" disabled={busy} onClick={online?.rebuy ?? openSettings}>Rebuy <Icon name="arrow" /></button>
        : sittingOut && <button className="primary" disabled={busy} onClick={resume}>Return to play <Icon name="arrow" /></button>)}
    </div>
  </div>;
}

/** Between Hands at a Practice Table, where the player deals. The table stays as it is while the Hand is being dealt. */
function NextHand({ table, busy, command, openSettings, review }: { table: ObservableTable; busy: boolean; command: Command; openSettings: () => void; review?: (decisionId?: string) => void }) {
  const state = table.view.state, setup = useTrainerStore(s => s.setup), setSetup = useTrainerStore(s => s.setSetup);
  const viewer = state.participants.find(p => p.participantId === table.viewerParticipantId);
  const refills = state.participants.filter(p => p.seat !== null && p.stack === 0 && (!p.sittingOut || p === viewer));
  const needsSeat = viewer?.seat == null;
  const available = state.participants.filter(p => p.seat !== null && (!p.sittingOut || p === viewer)).length + (needsSeat ? 1 : 0);
  // The deal asked for after this Hand, if any: on its way, or stopped with a reason.
  const deal = setup && setup.tableId === table.tableId && setup.afterHandId === (state.handId ?? null) ? setup : undefined;
  const decisions = table.view.history.find(h => h.handId === state.handId)?.decisions.filter(d => d.action.participantId === table.viewerParticipantId) ?? [];
  if (deal?.paused) return <div className="action-tray idle-tray next-hand">
    <p role="alert">{deal.paused}</p>
    <div className="next-hand-actions">
      <button className="quiet-button" onClick={() => setSetup(null)}>Cancel</button>
      <button className="primary" disabled={command.busy} onClick={() => { command.dismiss(); setSetup({ ...deal, paused: undefined }); }}>Try again</button>
    </div>
  </div>;
  return <div className="action-tray idle-tray next-hand">
    {(refills.length > 0 || needsSeat || viewer?.sittingOut) && <p>{refills.length ? `${refills.map(p => p === viewer ? 'You' : table.bindings.find(b => b.participantId === p.participantId)?.name).join(', ')}: rebuy to ${chips(table.view.configuration.defaultBuyIn)} chips each.` : needsSeat ? 'We’ll return you to an open seat.' : 'You’ll return from sitting out.'}</p>}
    <div className="next-hand-actions">
    {state.status === 'completed-hand' && review && <button className="quiet-button" disabled={!decisions.length} onClick={() => review(decisions.at(-1)?.decisionId)}>Review hand <Icon name="chart" size={17} /></button>}
    {available < 2 ? state.participants.filter(p => p.seat !== null).length < table.view.configuration.seatCount && <button className="primary" onClick={openSettings}>Add a bot <Icon name="arrow" /></button> : <button className="primary deal-button" disabled={busy || !!deal} onClick={() => setSetup({ requestId: crypto.randomUUID(), tableId: table.tableId, afterHandId: state.handId ?? null })}><Icon name="cards" />{deal ? 'Dealing…' : refills.length ? 'Rebuy & deal' : viewer?.sittingOut || needsSeat ? 'Return & deal' : state.handId ? 'Deal next hand' : 'Deal first hand'}</button>}
    </div>
  </div>;
}

/** `action`: the sizes the viewer may choose; without one, the controls stay in place, empty. `note`: shown instead of the sizing hint. */
function Sizing({ type, action, table, disabled, submit, note }: { type: SizedAction['type']; action?: SizedAction; table: ObservableTable; disabled: boolean; submit: (action: ConcreteAction) => void; note?: ReactNode }) {
  const [amount, setAmount] = useState(action ? String(action.minimum) : '');
  const help = useId();
  const viewerId = table.viewerParticipantId;
  const wager = table.view.state.participants.find(p => p.participantId === viewerId)?.wager ?? 0;
  const total = Number(amount);
  const valid = !!action && amount.trim() !== '' && Number.isSafeInteger(total) && total >= action.minimum && total <= action.maximum;
  const label = type === 'bet' ? 'Bet to' : 'Raise to';
  const presets = [0.5, 0.75, 1].map((fraction, i) => ({ label: ['½ pot', '¾ pot', 'Pot'][i]!, value: action && presetTotal(action, potTotal(table.view.state), table.view.state.amountToCall ?? 0, wager, fraction) }));
  return <form className="sizing" onSubmit={event => { event.preventDefault(); if (valid && !disabled) submit(type === 'bet' ? { type: 'bet', betTo: total } : { type: 'raise', raiseTo: total }); }}>
    <div className="sizing-tools"><div className="presets">{presets.filter((p, i) => !action || presets.findIndex(q => q.value === p.value) === i).map(p => <button key={p.label} type="button" disabled={disabled} onClick={() => setAmount(String(p.value))}>{p.label}</button>)}<button type="button" disabled={disabled} onClick={() => action && setAmount(String(action.maximum))}>All-in</button></div>
      <label className="amount-field"><span>{label}</span><input name="actionTotal" aria-describedby={help} type="number" inputMode="numeric" step="1" required min={action?.minimum} max={action?.maximum} value={amount} disabled={disabled} onChange={e => setAmount(e.target.value)} /></label>
      <input aria-label={`${label} total slider`} type="range" min={action?.minimum ?? 0} max={action?.maximum ?? 1} step="1" value={valid ? total : action?.minimum ?? 0} disabled={disabled} onChange={e => setAmount(e.target.value)} />
    </div>
    <button type="submit" className="primary action-button" disabled={disabled || !valid}><span>{label}</span><strong>{valid ? chips(total) : '—'}</strong></button>
    <p id={help} className={note ? 'sizing-hint tray-note' : 'sizing-hint'}>{note ?? (action ? `Total on this street · ${chips(action.minimum)}–${chips(action.maximum)} chips` : `You can’t ${type} here.`)}</p>
  </form>;
}
