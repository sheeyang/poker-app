import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { api, RequestFailure, retainNewestTable } from '@poker/client';
import { strategyToken, type ReplayStep, type StrategyDescriptor, type Street, type TableHandReplay, type TableMode } from '@poker/contracts';
import { Icon } from './icons.js';
import { Card } from './cards.js';
import { SeatGlyph } from './felt.js';
import { Skeleton } from './loading-skeleton.js';
import { usePageTitle, useShell } from './app-shell.js';
import { usePresentation } from './use-presentation.js';
import { completedLabel, handRows, historyPageSize, historyStanding, neighbourHands, pagedRows, returnBar, scopedRows, type HandRow, type HandScope } from './table-history.js';
import { comparedStrategies, historyPath, historySearch, listPath, returnLabel, type HistoryContext } from './table-address.js';
import { actedLabel, concealedHand, openStep, replayControls, replayResult, stepKey, stepLabel, streetName } from './replay.js';
import { ReplayFelt } from './replay-felt.js';
import type { ReplayMove } from './replay-motion.js';
import { actionLabel, blindsLabel, modeLabel, tableFormat } from './table-model.js';
import { AnalysisDetails, DecisionResult, DecisionScores } from './analysis-panel.js';
import { AnalysisSkeleton, ScoreSkeleton } from './loading-skeleton.js';
import { strategyName } from './strategy-select.js';
import { useReplayComparison, useStrategyAnalysis } from './replay-analysis.js';
import { TableHistorySummaryPanel } from './table-history-summary.js';
import { addableStrategies, comparisonOrder, type ComparisonTarget } from './comparison.js';
import { ColumnHead } from './summary-comparison.js';

/** A link back to a table's own page. */
function TableLink({ mode, tableSessionId, className, children }: { mode: TableMode; tableSessionId: string; className?: string; children: React.ReactNode }) {
  return mode === 'online'
    ? <Link className={className} to="/online/$tableSessionId" params={{ tableSessionId }}>{children}</Link>
    : <Link className={className} to="/practice/$tableSessionId" params={{ tableSessionId }}>{children}</Link>;
}

/**
 * A link into a table's Table History, at one Hand's replay when given, and at one of its Replay Steps. `context` carries
 * what the address keeps as the viewer moves around Table History; `fromHere`, on the Practice and Online pages, makes this
 * page, with its sheet and filters, the one Table History's back link returns to.
 */
export function HistoryLink({ mode, tableSessionId, handId, step, context, fromHere, className, label, children }: { mode: TableMode; tableSessionId: string; handId?: string; step?: string; context?: HistoryContext; fromHere?: boolean; className?: string; label?: string; children: React.ReactNode }) {
  const here = useRouterState({ select: state => state.location.pathname + state.location.searchStr });
  const from = fromHere ? here : context?.from;
  const search = { ...(handId ? { hand: handId, ...(step ? { step } : {}) } : {}), ...(context?.hands ? { hands: context.hands } : {}), ...(from ? { from } : {}) };
  return mode === 'online'
    ? <Link className={className} aria-label={label} to="/online/$tableSessionId/history" params={{ tableSessionId }} search={search}>{children}</Link>
    : <Link className={className} aria-label={label} to="/practice/$tableSessionId/history" params={{ tableSessionId }} search={search}>{children}</Link>;
}

/** Whether the viewer was dealt into a Hand: they may not have been at the table for one they were not. */
function DealtInTag({ dealtIn }: { dealtIn: boolean }) {
  return <span className={`history-tag${dealtIn ? ' is-dealt-in' : ''}`}>{dealtIn ? 'You were dealt in' : 'Not dealt in'}</span>;
}

/** A completed Hand never changes, so its replay is read once. The list and the replay share this read, so the list knows which step the replay is at. */
function useHandReplay(tableSessionId: string, handId: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: ['hand-replay', tableSessionId, handId], queryFn: ({ signal }) => api.readHandReplay(tableSessionId, handId!, signal), enabled: enabled && handId !== undefined, staleTime: Infinity });
}

/** A run of small cards, named as one group. */
function CardGroup({ cards, label, className }: { cards: readonly string[]; label: string; className: string }) {
  return <span className={className} role="group" aria-label={label}>{cards.map(card => <Card key={card} card={card} small />)}</span>;
}

/**
 * One Hand of the ledger: its number and when it completed; the viewer's cards beside the board; who won, with the cards a
 * showdown revealed beside each name; the viewer's result. Its number opens its replay, under the row, and the whole row
 * is the link's target; the open Hand's number closes it again. A Watched Hand is quiet.
 */
function HandEntry({ row, open, mode, tableSessionId, context }: { row: HandRow; open: boolean; mode: TableMode; tableSessionId: string; context: HistoryContext }) {
  const quiet = <span className="muted">—</span>;
  return <tr className={`history-hand${row.dealtIn ? '' : ' is-watched'}${open ? ' is-open' : ''}`} aria-current={open ? 'true' : undefined}>
    <th scope="row"><span className="history-hand-id">
      <HistoryLink className="history-hand-open" mode={mode} tableSessionId={tableSessionId} handId={open ? undefined : row.key} context={context} label={open ? `${row.label}, close its replay` : undefined}>{row.label}</HistoryLink>
      <span className="numeric">{row.completed} · {row.players} dealt in</span>
    </span></th>
    <td className="history-hand-cards"><span className="sheet-cards">
      {row.holeCards ? <CardGroup cards={row.holeCards} label="Your cards" className="sheet-hole" /> : <span className="history-watched">Watched</span>}
      {row.concealed ? <span className="history-muted">Board at the result step</span>
        : row.board?.length ? <CardGroup cards={row.board} label="Final board" className="sheet-board" /> : <span className="sheet-no-board">No flop</span>}
    </span></td>
    <td className="history-winners">{row.winners.length ? <span className="history-shown">
      {row.winners.map(winner => <span key={winner.participantId}><b>{winner.name}</b> <span className="numeric">{winner.amount}</span>{winner.cards && <CardGroup cards={winner.cards} label={`${winner.name}’s cards`} className="history-shown-cards" />}</span>)}
      {row.alsoShown.map(other => <span key={other.participantId} className="history-also-shown"><span className="history-name">{other.name}</span><CardGroup cards={other.cards} label={`${other.name}’s cards`} className="history-shown-cards" /></span>)}
    </span> : quiet}</td>
    <td className="numeric history-hand-result">{row.result ?? quiet}</td>
  </tr>;
}

const streets: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];

/**
 * One Strategy's analysis of the decision on show: its scores and its distribution, sizings and selected action. Its
 * pending, failed and Retry states are its own, so one Strategy failing leaves the others as they are.
 */
function StrategyColumn({ replay, target, reference, hub, step, onRemove }: { replay: TableHandReplay; target: ComparisonTarget; reference: boolean; hub: ReturnType<typeof useReplayComparison>['hub']; step: ReplayStep; onRemove: () => void }) {
  const analysis = useStrategyAnalysis(replay, target, reference, hub);
  const { display } = analysis;
  const data = display?.data;
  const complete = data?.status === 'complete' ? data : undefined;
  const failed = data?.status === 'error' ? data : undefined;
  const name = strategyName(target.strategy);
  const waiting = !complete && !failed && !display?.error;
  return <article className="strategy-column" aria-labelledby={`strategy-${strategyToken(target.strategy)}`} aria-busy={waiting || undefined}>
    <ColumnHead headingId={`strategy-${strategyToken(target.strategy)}`} name={name} reference={reference} onRemove={onRemove} level={4} />
    {display?.error ? <div className="notice-error" role="alert"><p>{display.error}</p><button type="button" onClick={analysis.request}>Retry analysis</button></div>
      : failed ? <div className="notice-error" role="alert"><strong>Analysis unavailable</strong><p>{failed.error.message}</p><button type="button" disabled={display?.retrying} onClick={analysis.retry}>{display?.retrying ? 'Retrying…' : 'Retry analysis'}</button></div>
      : <div className="strategy-body">
        <div className="strategy-scores">
          {complete?.scores ? <DecisionScores scores={complete.scores} /> : <div className="decision-scores" role="status" aria-label={`Loading the scores under ${name}`}><div className="score-main"><span>Decision Score</span><strong><ScoreSkeleton /><small>/100</small></strong></div><div className="score-secondary"><span>Action Rank Score</span><strong><ScoreSkeleton /><small>/100</small></strong></div></div>}
          {complete && <AnalysisDetails data={complete} />}
        </div>
        <div className="strategy-result">
          {complete ? <DecisionResult data={complete} reference={reference} /> : <AnalysisSkeleton actions={step.state.legalActions} scores={false} sampled={target.strategy.selector.id === 'seeded-sampling'} />}
        </div>
      </div>}
  </article>;
}

/**
 * The analysis of the viewer's own decision at the step on show (Counterfactual Comparison): their Reference Strategy
 * first, then up to 3 more Strategies they add, each on the same frozen inputs. The action they took is shown once, above
 * them all. It sits under the step dock, so stepping never moves the felt or the controls. Only numbers: nothing here
 * calls a decision good or bad, and adding a Strategy never changes the Trainer Configuration.
 */
function ReplayAnalysis({ replay, analysis, step, compared, onCompare }: { replay: TableHandReplay; analysis: ReturnType<typeof useReplayComparison>; step: ReplayStep; compared: readonly StrategyDescriptor[]; onCompare: (strategies: readonly StrategyDescriptor[]) => void }) {
  const { reference, targets } = analysis;
  const street = streetName(step.state.street ?? 'preflop');
  const action = targets[0]?.action;
  const shown = reference ? comparisonOrder(reference, compared).slice(1) : [];
  const addable = reference ? addableStrategies(reference, compared) : [];
  return <section className="replay-analysis" aria-labelledby="replay-analysis-title">
    <header className="replay-analysis-head">
      <h3 id="replay-analysis-title">Your {street.toLowerCase()} decision</h3>
      {action && <p className="replay-your-action"><span>Your action</span><strong>{actionLabel(action)}</strong></p>}
    </header>
    {analysis.configurationError ? <div className="notice-error" role="alert"><p>Your Trainer Configuration couldn’t be read, so this decision can’t be analyzed yet.</p><button type="button" onClick={analysis.retryConfiguration}>Try again</button></div>
      : <>
        {reference && <div className="compare-bar">
          <label htmlFor="compare-add">Compare with</label>
          {addable.length > 0
            ? <select id="compare-add" value="" onChange={event => { const added = addable.find(strategy => strategyToken(strategy) === event.target.value); if (added) onCompare([...shown, added]); }}>
              <option value="">Add a Strategy…</option>
              {addable.map(strategy => <option key={strategyToken(strategy)} value={strategyToken(strategy)}>{strategyName(strategy)}</option>)}
            </select>
            : <span className="compare-full" id="compare-add">Every other Strategy is shown.</span>}
          <p>Same inputs and seeds for each. This doesn’t change your Trainer Configuration.</p>
        </div>}
        <div className="replay-strategies">
          {targets.map((target, position) => <StrategyColumn key={target.key} replay={replay} target={target} reference={position === 0} hub={analysis.hub} step={step} onRemove={() => onCompare(shown.filter(strategy => strategyToken(strategy) !== strategyToken(target.strategy)))} />)}
        </div>
      </>}
  </section>;
}

/**
 * One completed Hand, replayed one Replay Step at a time on the table's own felt. Back and Next (and the arrow keys) play
 * the step's motion, forward or reversed; a jump to a street or a decision, or a new address, draws its step at once. The address
 * holds the Hand and the step, so a reload reopens both. Under the felt, the step dock: what the step shows and what led
 * to it, Back and Next, a jump to each street the Hand reached, and to the viewer's next decision. On a phone the dock
 * stays at the bottom of the screen while the felt is in view, so the cards and the controls are seen together.
 */
function HandReplay({ mode, tableSessionId, handId, step, compare, context = {}, neighbours = {} }: {
  mode: TableMode; tableSessionId: string; handId: string; step: string | undefined; compare: string | undefined; context?: HistoryContext;
  /** The Hands played before and after this one among those the ledger lists: where previous and next Hand go. */
  neighbours?: { readonly previous?: HandRow; readonly next?: HandRow };
}) {
  const { identity } = useShell();
  const navigate = useNavigate();
  const section = useRef<HTMLElement>(null);
  const read = useHandReplay(tableSessionId, handId, identity.isSuccess);
  const replay = read.data;
  const index = replay ? openStep(replay, step) : 0;
  // The Strategies compared beside the Reference Strategy live in the address, so a reload reproduces the comparison.
  const compared = useMemo(() => comparedStrategies(compare), [compare]);
  const controls = replay && replayControls(replay, index);
  // How the viewer asked for the step the address goes to next: Back and Next step, anything else jumps.
  const intent = useRef<{ readonly to: string; readonly how: ReplayMove }>(undefined);
  const go = (key: string | undefined, how: ReplayMove = 'jump') => {
    if (!key) return;
    intent.current = { to: key, how };
    void navigate({ href: historyPath(mode, tableSessionId, handId, key, compared, context), replace: true });
  };
  // Previous and next Hand open at the Hand's first step, a new entry in the browser's history like opening it from its row.
  const openHand = (row: HandRow | undefined) => { if (row) void navigate({ href: historyPath(mode, tableSessionId, row.key, undefined, compared, context) }); };
  // Opening a Hand (this replay is keyed by it) brings its felt into view; stepping never scrolls.
  useEffect(() => { section.current?.scrollIntoView({ block: 'nearest' }); }, []);
  // The arrow keys step, and [ and ] go to the previous and next Hand, unless a field or a menu has them.
  const keys = useRef({ previous: controls?.previous, next: controls?.next, go, openHand, neighbours });
  keys.current = { previous: controls?.previous, next: controls?.next, go, openHand, neighbours };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.target instanceof Element && event.target.closest('input, select, textarea, [role="menu"], dialog'))) return;
      if (event.key === 'ArrowLeft' && keys.current.previous) { event.preventDefault(); keys.current.go(keys.current.previous, 'step'); }
      if (event.key === 'ArrowRight' && keys.current.next) { event.preventDefault(); keys.current.go(keys.current.next, 'step'); }
      if (event.key === '[' && keys.current.neighbours.previous) { event.preventDefault(); keys.current.openHand(keys.current.neighbours.previous); }
      if (event.key === ']' && keys.current.neighbours.next) { event.preventDefault(); keys.current.openHand(keys.current.neighbours.next); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const notFound = read.error instanceof RequestFailure && read.error.code === 'hand-not-found';
  const { hand } = replay ?? {};
  const current = replay?.steps[index];
  const analysis = useReplayComparison(replay, index, compared);
  // Choosing Strategies changes the address only, at the step on show: never the User's Trainer Configuration.
  const changeCompared = (strategies: readonly StrategyDescriptor[]) => { if (current) void navigate({ href: historyPath(mode, tableSessionId, handId, stepKey(current), strategies, context), replace: true }); };
  // What led to this step, and at the result who won.
  const happened = replay && current ? [actedLabel(replay, current), replayResult(replay, current)].filter(Boolean).join(' · ') : '';
  return <section ref={section} className="replay" aria-labelledby="replay-title">
    <header className="replay-head">
      <h2 id="replay-title">{hand ? `Hand ${hand.handNumber}` : (handId.startsWith('hand-') ? `Hand ${handId.slice(5)}` : 'Hand')}</h2>
      {hand && <span className="history-time numeric">{completedLabel(hand.completedAt)}</span>}
      {hand && <DealtInTag dealtIn={hand.viewerDealtIn} />}
      {(neighbours.previous || neighbours.next) && <nav className="replay-hands" aria-label="Other hands">
        {neighbours.previous
          ? <HistoryLink className="replay-hand" mode={mode} tableSessionId={tableSessionId} handId={neighbours.previous.key} context={context} label={`Previous hand, ${neighbours.previous.label}`}><span className="replay-hand-flip"><Icon name="chevron" size={14} /></span>{neighbours.previous.label}</HistoryLink>
          : <span className="replay-hand is-end">First hand</span>}
        {neighbours.next
          ? <HistoryLink className="replay-hand" mode={mode} tableSessionId={tableSessionId} handId={neighbours.next.key} context={context} label={`Next hand, ${neighbours.next.label}`}>{neighbours.next.label}<Icon name="chevron" size={14} /></HistoryLink>
          : <span className="replay-hand is-end">Latest hand</span>}
      </nav>}
      <HistoryLink className="replay-close" mode={mode} tableSessionId={tableSessionId} context={context}>All hands</HistoryLink>
    </header>
    {notFound ? <div className="replay-missing"><p>This hand isn’t in the table’s history yet. A hand can be replayed once it is complete.</p></div>
      : read.isError ? <div className="notice-error" role="alert"><p>{read.error.message}</p><button type="button" onClick={() => void read.refetch()}>Retry</button></div>
      : !replay || !current || !controls ? <div className="replay-skeleton" role="status" aria-label="Loading the replay"><div className="loading-oval" aria-hidden="true" /><div className="replay-dock" aria-hidden="true"><Skeleton className="skeleton-action" /></div></div>
      : <>
        <ReplayFelt replay={replay} index={index} move={intent.current?.to === stepKey(current) ? intent.current.how : 'jump'} />
        <div className="replay-dock">
          <p className="replay-step" aria-live="polite">
            <strong>{stepLabel(replay, current)}</strong>
            {happened && <span className="replay-acted">{happened}</span>}
            <span className="replay-count numeric">Step {index + 1} of {replay.steps.length}</span>
          </p>
          <div className="replay-controls">
            <button type="button" className="replay-back" disabled={!controls.previous} onClick={() => go(controls.previous, 'step')} aria-keyshortcuts="ArrowLeft"><span className="replay-back-arrow"><Icon name="arrow" size={18} /></span>Back</button>
            <fieldset className="replay-streets" aria-label="Jump to a street">{streets.map(street => {
              const open = controls.streets.find(s => s.street === street);
              return <button type="button" key={street} className="replay-street" disabled={!open} aria-current={open?.current ? 'step' : undefined} onClick={() => go(open?.step)}>{streetName(street)}</button>;
            })}</fieldset>
            {replay.hand.viewerDealtIn && <button type="button" className="replay-mine" disabled={!controls.nextDecision} onClick={() => go(controls.nextDecision)}>{controls.nextDecision ? 'Your next decision' : 'No more decisions'}</button>}
            <button type="button" className="primary replay-next" disabled={!controls.next} onClick={() => go(controls.next, 'step')} aria-keyshortcuts="ArrowRight">Next<Icon name="arrow" size={18} /></button>
          </div>
        </div>
        {analysis.offered && <ReplayAnalysis key={index} replay={replay} analysis={analysis} step={current} compared={compared} onCompare={changeCompared} />}
      </>}
  </section>;
}

function HistorySkeleton() {
  return <div className="sheet-loading" role="status" aria-label="Loading Table History"><div aria-hidden="true">{[0, 1, 2, 3].map(i => <div key={i}><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /></div>)}</div></div>;
}

/** Every Hand, or only those the viewer was dealt into, each choice with its count. */
function ScopeChoice({ scope, onScope, counts }: { scope: HandScope; onScope: (scope: HandScope) => void; counts: Readonly<Record<HandScope, number>> }) {
  const options: readonly { value: HandScope; label: string }[] = [{ value: 'all', label: 'All' }, { value: 'dealt-in', label: 'Dealt in' }];
  return <fieldset className="history-scope"><legend className="visually-hidden">Which hands</legend><div className="segmented">{options.map(option => <label key={option.value}>
    <input type="radio" name="history-scope" checked={scope === option.value} onChange={() => onScope(option.value)} />
    <span>{option.label} <span className="history-scope-count numeric">{counts[option.value]}</span></span>
  </label>)}</div></fieldset>;
}

/**
 * A table's Table History, `/practice/<id>/history` or `/online/<id>/history`: every completed Hand of the Table
 * Session, newest first, as the viewer may see it, as a ledger like a Sitting's sheet. It is its own screen, so opening it
 * from a live table leaves play: while the viewer is seated, a "Your turn" bar follows them here whenever their Action
 * Window opens, with their Action Deadline running beside it. A Hand opens from its row into its replay, in place under
 * the row, at the step its address names.
 *
 * Anyone who has ever been a Participant at the table reads it, after leaving and at a Closed Table (ADR-0041). They
 * cannot read the live table, so the history itself names the table, and the screen says why they cannot play.
 */
export function TableHistoryScreen({ mode, tableSessionId }: { mode: TableMode; tableSessionId: string }) {
  const { identity } = useShell();
  const navigate = useNavigate();
  const { hand: selectedHand, step, compare, hands, from } = historySearch(useSearch({ strict: false }));
  // What every address of this screen keeps: which Hands the ledger lists, and the page the viewer came from.
  const context = useMemo<HistoryContext>(() => ({ ...(hands ? { hands } : {}), ...(from ? { from } : {}) }), [hands, from]);
  const scope: HandScope = hands ?? 'all';
  const setScope = (next: HandScope) => void navigate({ href: historyPath(mode, tableSessionId, selectedHand, step, comparedStrategies(compare), { ...context, hands: next === 'dealt-in' ? 'dealt-in' : undefined }), replace: true });
  // The table's Score Summary is asked for explicitly; the Strategies compared in it live in the address.
  const [summarized, setSummarized] = useState(false);
  // How many of the newest Hands the ledger draws; "Show earlier hands" draws more.
  const [drawn, setDrawn] = useState(historyPageSize);
  const comparedSummaries = useMemo(() => comparedStrategies(compare), [compare]);
  const compareSummaries = (strategies: readonly StrategyDescriptor[]) => void navigate({ href: historyPath(mode, tableSessionId, selectedHand, step, strategies, context), replace: true });
  // The shell's live connection keeps this table current; its view tells the viewer's turn and names the table.
  const read = useQuery({ queryKey: ['table-session', tableSessionId], queryFn: ({ signal }) => api.readSession(tableSessionId, signal), enabled: identity.isSuccess, structuralSharing: retainNewestTable });
  const table = read.data;
  const answered = read.isSuccess || read.isError;
  const completedHands = table?.view.history.filter(hand => hand.result).length;
  // A Hand that completes while the screen is open is read in: the key changes with the count.
  const list = useQuery({ queryKey: ['table-history', tableSessionId, completedHands], queryFn: ({ signal }) => api.readTableHistory(tableSessionId, signal), enabled: identity.isSuccess && answered, placeholderData: keepPreviousData });
  const presentation = usePresentation(table, table?.viewerParticipantId);
  const bar = table && presentation ? returnBar(table, presentation.serverNow) : undefined;
  // Only the history decides who may read it: a former Participant cannot read the live table, and is not refused here.
  const missing = list.error instanceof RequestFailure && list.error.code === 'not-found';
  const facts = list.data;
  // The Hand being replayed keeps its cards, board and result out of the ledger until its replay reaches the result step (Story 21).
  const selectedReplay = useHandReplay(tableSessionId, selectedHand, identity.isSuccess).data;
  const concealed = concealedHand(selectedHand, selectedReplay, step);
  const rows = useMemo(() => facts ? handRows(facts.hands, facts.viewerParticipantId, facts.stakes.bigBlind, concealed) : undefined, [facts, concealed]);
  const shown = rows && scopedRows(rows, scope, selectedHand);
  const page = shown && pagedRows(shown, drawn, selectedHand);
  const neighbours = shown ? neighbourHands(shown, selectedHand) : {};
  const counts = { all: rows?.length ?? 0, 'dealt-in': rows?.filter(row => row.dealtIn).length ?? 0 };
  // A Hand the ledger does not hold (not complete yet, or not this table's) still opens, above the ledger, to say so.
  const openInLedger = !!selectedHand && !!shown?.some(row => row.key === selectedHand);
  const standing = facts && historyStanding(facts);
  const tableMode = facts?.mode ?? table?.mode;
  const correctedTo = tableMode && tableMode !== mode ? historyPath(tableMode, tableSessionId, selectedHand, step, comparedStrategies(compare), context) : undefined;
  useEffect(() => { if (correctedTo) void navigate({ href: correctedTo, replace: true }); }, [correctedTo, navigate]);
  const format = facts ? { seatCount: facts.seatCount, smallBlind: facts.stakes.smallBlind, bigBlind: facts.stakes.bigBlind } : table?.view.configuration;
  usePageTitle(format ? { page: 'history', seatCount: format.seatCount, smallBlind: format.smallBlind, bigBlind: format.bigBlind } : missing ? { page: 'missing-table' } : undefined);
  if (missing) return <main id="main-table" className="address-missing">
    <Icon name="cards" size={34} />
    <h1>This table doesn’t exist.</h1>
    <p>Check the address you were given. A table’s history opens only for the people who have played at it.</p>
    <Link className="primary address-missing-link" to={listPath(mode)}>Go to {modeLabel(mode)} tables <Icon name="arrow" size={18} /></Link>
  </main>;
  // Only a viewer with decisions here has anything to summarize.
  const summarizable = counts['dealt-in'] > 0;
  return <>
    {bar && <aside className="live-strip is-turn history-return" aria-label="Your turn">
      <span className="live-strip-dot" aria-hidden="true" />
      <p className="live-strip-facts"><strong aria-live="polite">Your turn — return</strong>
        {bar.countdown !== undefined && <span className={`history-deadline numeric${bar.countdown <= 5 ? ' deadline-near' : ''}`} role="timer"><strong>{bar.countdown > 0 ? `${bar.countdown}s` : 'Time’s up'}</strong>{bar.countdown > 0 ? ' to act' : ''}</span>}
      </p>
      <div className="live-strip-actions"><TableLink className="live-strip-back" mode={mode} tableSessionId={tableSessionId}>Return to table<Icon name="arrow" size={16} /></TableLink></div>
    </aside>}
    <main id="main-table" className="history-page">
      <header className="history-heading">
        <div>
          {from ? <a className="history-back" href={from} onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void navigate({ href: from }); }}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{returnLabel(from)}</a>
            : standing?.kind === 'closed'
            ? <Link className="history-back" to={listPath(mode)}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{modeLabel(mode)} tables</Link>
            : <TableLink className="history-back" mode={mode} tableSessionId={tableSessionId}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{standing ? 'Return to table' : 'Back to table'}</TableLink>}
          <h1>Table History</h1>
          {format && tableMode && <p>{tableFormat(format.seatCount)} Hold’em · {blindsLabel(format.smallBlind, format.bigBlind)} · {modeLabel(tableMode)}{rows ? ` · ${rows.length} ${rows.length === 1 ? 'hand' : 'hands'}` : ''}</p>}
        </div>
        {rows && rows.length > 0 && <div className="history-tools">
          <ScopeChoice scope={scope} onScope={setScope} counts={counts} />
          {summarizable && !summarized && <button type="button" className="quiet-button small-button" onClick={() => setSummarized(true)}><Icon name="chart" size={15} />Summarize my decisions</button>}
        </div>}
      </header>
      {standing && <div className={`history-standing is-${standing.kind}`} role="note"><Icon name={standing.kind === 'closed' ? 'lock' : 'exit'} size={18} /><div><strong>{standing.title}</strong><p>{standing.detail}</p></div></div>}
      {summarizable && summarized && <TableHistorySummaryPanel tableSessionId={tableSessionId} completedHands={completedHands} compared={comparedSummaries} onCompare={compareSummaries} asked onAsk={() => setSummarized(true)} />}
      {list.isError && !missing && <div className="notice-error" role="alert"><p>{list.error.message}</p><button type="button" onClick={() => { if (read.isError) void read.refetch(); void list.refetch(); }}>Retry</button></div>}
      {selectedHand && shown && !openInLedger && <HandReplay key={selectedHand} mode={mode} tableSessionId={tableSessionId} handId={selectedHand} step={step} compare={compare} context={context} />}
      {!rows && !list.isError && <HistorySkeleton />}
      {rows?.length === 0 && <div className="ledger-empty"><SeatGlyph seats={format?.seatCount ?? 6} /><div><h3>No completed hands yet</h3><p>A Hand appears here as soon as it is complete.</p></div></div>}
      {rows && rows.length > 0 && shown?.length === 0 && <div className="sheet-note"><p>You weren’t dealt into any of this table’s hands.</p><button type="button" className="quiet-button small-button" onClick={() => setScope('all')}>Show all hands</button></div>}
      {!!page?.rows.length && <table className="ledger history-hands" aria-label="Completed hands, newest first">
        <thead><tr><th scope="col">Hand</th><th scope="col">Your cards · Board</th><th scope="col">Won by</th><th scope="col" className="history-result-col">You</th></tr></thead>
        <tbody>{page.rows.flatMap(row => {
          const open = row.key === selectedHand;
          const entry = <HandEntry key={row.key} row={row} open={open} mode={mode} tableSessionId={tableSessionId} context={context} />;
          return open ? [entry, <tr key={`${row.key}-replay`} className="history-hand-replay"><td colSpan={4}><HandReplay key={row.key} mode={mode} tableSessionId={tableSessionId} handId={row.key} step={step} compare={compare} context={context} neighbours={neighbours} /></td></tr>] : [entry];
        })}</tbody>
      </table>}
      {!!page?.earlier && <div className="sheet-more"><button type="button" className="text-button" onClick={() => setDrawn(page.rows.length + historyPageSize)}>Show {page.earlier} earlier {page.earlier === 1 ? 'hand' : 'hands'}</button></div>}
    </main>
  </>;
}
