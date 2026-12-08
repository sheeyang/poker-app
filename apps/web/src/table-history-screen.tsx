import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { api, RequestFailure, retainNewestTable } from '@poker/client';
import { strategyToken, type ReplayStep, type StrategyDescriptor, type Street, type TableHandReplay, type TableMode } from '@poker/contracts';
import { Icon } from './icons.js';
import { SeatGlyph } from './felt.js';
import { Skeleton } from './loading-skeleton.js';
import { usePageTitle, useShell } from './app-shell.js';
import { usePresentation } from './use-presentation.js';
import { completedLabel, handOnTable, handRows, historyGroups, historyPageSize, historyStanding, neighbourHands, pagedRows, returnBar, scopedRows, type HandRow, type HandScope } from './table-history.js';
import { HistoryLink, type RowLinks } from './hand-row.js';
import { TableHands } from './table-hands.js';
import { useSession } from './session.js';
import { comparedStrategies, historyPath, historySearch, listPath, returnLabel, type HistoryContext } from './table-address.js';
import { actedLabel, analyzedStep, concealedHand, openStep, replayControls, replayResult, stepKey, stepLabel, streetName } from './replay.js';
import { ReplayFelt } from './replay-felt.js';
import type { ReplayMove } from './replay-motion.js';
import { actionLabel, blindsLabel, modeLabel, tableFormat } from './table-model.js';
import { AnalysisDetails, DecisionResult, DecisionScores } from './analysis-panel.js';
import { AnalysisSkeleton, ScoreSkeleton } from './loading-skeleton.js';
import { strategyName } from './strategy-select.js';
import { useReplayComparison, useStrategyAnalysis } from './replay-analysis.js';
import { addableStrategies, comparisonOrder, type ComparisonTarget } from './comparison.js';
import { ColumnHead } from './summary-comparison.js';

/** A link back to a table's own page. */
function TableLink({ mode, tableSessionId, className, children }: { mode: TableMode; tableSessionId: string; className?: string; children: React.ReactNode }) {
  return mode === 'online'
    ? <Link className={className} to="/online/$tableSessionId" params={{ tableSessionId }}>{children}</Link>
    : <Link className={className} to="/practice/$tableSessionId" params={{ tableSessionId }}>{children}</Link>;
}

/** A completed Hand never changes, so its replay is read once. The list and the replay share this read, so the list knows which step the replay is at. */
function useHandReplay(tableSessionId: string, handId: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: ['hand-replay', tableSessionId, handId], queryFn: ({ signal }) => api.readHandReplay(tableSessionId, handId!, signal), enabled: enabled && handId !== undefined, staleTime: Infinity });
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
 * them all. It sits in the analysis panel beside the table, as in play. Only numbers: nothing here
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
 * stays at the bottom of the screen while the felt is in view, so the cards and the controls are seen together. The
 * analysis of the viewer's latest decision reached is drawn in `panel`, the analysis panel's body.
 */
function HandReplay({ mode, tableSessionId, handId, step, compare, context, neighbours, back, panel }: {
  mode: TableMode; tableSessionId: string; handId: string; step: string | undefined; compare: string | undefined; context: HistoryContext;
  /** The Hands played before and after this one among those the ledger lists: where previous and next Hand go. */
  neighbours: { readonly previous?: HandRow; readonly next?: HandRow };
  /** The way out of Table History, at the start of the Hand's heading. */
  back: ReactNode;
  /** Null while the analysis is closed. */
  panel: HTMLElement | null;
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
  const analyzed = replay && analyzedStep(replay, index);
  const decision = analyzed === undefined ? undefined : replay?.steps[analyzed];
  const analysis = useReplayComparison(replay, analyzed ?? index, compared);
  // Choosing Strategies changes the address only, at the step on show: never the User's Trainer Configuration.
  const changeCompared = (strategies: readonly StrategyDescriptor[]) => { if (current) void navigate({ href: historyPath(mode, tableSessionId, handId, stepKey(current), strategies, context), replace: true }); };
  // What led to this step, and at the result who won.
  const happened = replay && current ? [actedLabel(replay, current), replayResult(replay, current)].filter(Boolean).join(' · ') : '';
  return <section ref={section} className="replay" aria-labelledby="replay-title">
    <header className="replay-head">
      {back}
      <h2 id="replay-title">{hand ? `Hand ${hand.handNumber}` : (handId.startsWith('hand-') ? `Hand ${handId.slice(5)}` : 'Hand')}</h2>
      {hand && <span className="history-time numeric">{completedLabel(hand.completedAt)}</span>}
      {(neighbours.previous || neighbours.next) && <nav className="replay-hands" aria-label="Other hands">
        {neighbours.previous
          ? <HistoryLink className="replay-hand" mode={mode} tableSessionId={tableSessionId} handId={neighbours.previous.key} context={context} label={`Previous hand, ${neighbours.previous.label}`}><span className="replay-hand-flip"><Icon name="chevron" size={14} /></span>{neighbours.previous.label}</HistoryLink>
          : <span className="replay-hand is-end">First hand</span>}
        {neighbours.next
          ? <HistoryLink className="replay-hand" mode={mode} tableSessionId={tableSessionId} handId={neighbours.next.key} context={context} label={`Next hand, ${neighbours.next.label}`}>{neighbours.next.label}<Icon name="chevron" size={14} /></HistoryLink>
          : <span className="replay-hand is-end">Latest hand</span>}
      </nav>}
    </header>
    {notFound ? <div className="replay-missing"><p>This hand isn’t in the table’s history yet. A hand can be replayed once it is complete.</p></div>
      : read.isError ? <div className="notice-error" role="alert"><p>{read.error.message}</p><button type="button" onClick={() => void read.refetch()}>Retry</button></div>
      : !replay || !current || !controls ? <ReplaySkeleton />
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
        {panel && createPortal(decision && analysis.offered
          ? <ReplayAnalysis key={analyzed} replay={replay} analysis={analysis} step={decision} compared={compared} onCompare={changeCompared} />
          : <div className="analysis-empty"><Icon name="cards" size={30} />
            <strong>{!replay.hand.viewerDealtIn ? 'You watched this hand.' : controls.nextDecision ? 'Your first decision is still to come.' : 'You had no decision in this hand.'}</strong>
            <p>{controls.nextDecision ? 'Its analysis appears here when the replay reaches it.' : 'Only your own decisions are analyzed.'}</p>
            {controls.nextDecision && <button type="button" className="quiet-button small-button" onClick={() => go(controls.nextDecision)}>Go to your first decision</button>}
          </div>, panel)}
      </>}
  </section>;
}

function ReplaySkeleton() {
  return <div className="replay-skeleton" role="status" aria-label="Loading the replay"><div className="loading-oval" aria-hidden="true" /><div className="replay-dock" aria-hidden="true"><Skeleton className="skeleton-action" /></div></div>;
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
 * Session as the viewer may see it, Watched Hands included. It has three places that share the screen, as the table in
 * play does: the table, which always replays a Hand (the one the address names, at its step, or else the newest); the
 * list of Hands, which chooses it, below the table or beside it as the viewer prefers; and the analysis of the viewer's
 * decision, on the right. Reviewing a Sitting's decisions together is its sheet's, which each Sitting's divider leads to;
 * a decision there opens its replay here.
 *
 * It is its own screen, so opening it from a live table leaves play: while the viewer is seated, a "Your turn" bar follows
 * them here whenever their Action Window opens, with their Action Deadline running beside it.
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
  // How many of the newest Hands the ledger draws; "Show earlier hands" draws more.
  const [drawn, setDrawn] = useState(historyPageSize);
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
  // The Hand the table shows when the address names none.
  const [resting, setResting] = useState<string>();
  const onTable = handOnTable(facts?.hands ?? [], scope, selectedHand, resting);
  useEffect(() => { if (!selectedHand) setResting(onTable); }, [selectedHand, onTable]);
  const tableStep = selectedHand ? step : undefined;
  // The list holds back who won the Hand on the table until its replay reaches the result step (Story 21).
  const concealed = concealedHand(onTable, useHandReplay(tableSessionId, onTable, identity.isSuccess).data, tableStep);
  const rows = useMemo(() => facts ? handRows(facts.hands, facts.viewerParticipantId, facts.stakes.bigBlind, concealed) : undefined, [facts, concealed]);
  const shown = rows && scopedRows(rows, scope, onTable);
  const page = shown && pagedRows(shown, drawn, onTable);
  const neighbours = shown ? neighbourHands(shown, onTable) : {};
  // The drawn rows under their dividers, each divider keeping its whole group's facts.
  const groups = useMemo(() => {
    if (!facts || !shown || !page) return undefined;
    const drawnKeys = new Set(page.rows.map(row => row.key));
    return historyGroups(shown, facts.sittings, facts.stakes.bigBlind, Date.now()).flatMap(group => {
      const kept = group.rows.filter(row => drawnKeys.has(row.key));
      return kept.length ? [{ ...group, rows: kept }] : [];
    });
  }, [facts, shown, page]);
  const links: RowLinks = { mode, tableSessionId, context };
  const counts = { all: rows?.length ?? 0, 'dealt-in': rows?.filter(row => row.dealtIn).length ?? 0 };
  const standing = facts && historyStanding(facts);
  const tableMode = facts?.mode ?? table?.mode;
  const correctedTo = tableMode && tableMode !== mode ? historyPath(tableMode, tableSessionId, selectedHand, step, comparedStrategies(compare), context) : undefined;
  useEffect(() => { if (correctedTo) void navigate({ href: correctedTo, replace: true }); }, [correctedTo, navigate]);
  const format = facts ? { seatCount: facts.seatCount, smallBlind: facts.stakes.smallBlind, bigBlind: facts.stakes.bigBlind } : table?.view.configuration;
  usePageTitle(format ? { page: 'history', seatCount: format.seatCount, smallBlind: format.smallBlind, bigBlind: format.bigBlind } : missing ? { page: 'missing-table' } : undefined);
  // Where the replay draws its analysis. Closing the panel leaves focus on the tab that opens it again, and opening it moves focus in.
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [analysisOpen, setAnalysisOpen] = useState(true);
  const analysisTab = useRef<HTMLButtonElement>(null);
  const toggleAnalysis = () => {
    setAnalysisOpen(!analysisOpen);
    requestAnimationFrame(() => (analysisOpen ? analysisTab.current : document.getElementById('history-analysis'))?.focus());
  };
  const beside = useSession(state => state.handsBeside), toggleBeside = useSession(state => state.toggleHandsBeside);
  if (missing) return <main id="main-table" className="address-missing">
    <Icon name="cards" size={34} />
    <h1>This table doesn’t exist.</h1>
    <p>Check the address you were given. A table’s history opens only for the people who have played at it.</p>
    <Link className="primary address-missing-link" to={listPath(mode)}>Go to {modeLabel(mode)} tables <Icon name="arrow" size={18} /></Link>
  </main>;
  const back = from ? <a className="history-back" href={from} onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void navigate({ href: from }); }}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{returnLabel(from)}</a>
    : standing?.kind === 'closed' ? <Link className="history-back" to={listPath(mode)}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{modeLabel(mode)} tables</Link>
    : <TableLink className="history-back" mode={mode} tableSessionId={tableSessionId}><span className="history-back-arrow"><Icon name="arrow" size={16} /></span>{standing ? 'Return to table' : 'Back to table'}</TableLink>;
  const formatLine = format && tableMode ? `${tableFormat(format.seatCount)} Hold’em · ${blindsLabel(format.smallBlind, format.bigBlind)} · ${modeLabel(tableMode)}` : undefined;
  const tableHand = rows?.find(row => row.key === onTable);
  const notices = <>
    {standing && <div className={`history-standing is-${standing.kind}`} role="note"><Icon name={standing.kind === 'closed' ? 'lock' : 'exit'} size={18} /><div><strong>{standing.title}</strong><p>{standing.detail}</p></div></div>}
    {list.isError && !missing && <div className="notice-error" role="alert"><p>{list.error.message}</p><button type="button" onClick={() => { if (read.isError) void read.refetch(); void list.refetch(); }}>Retry</button></div>}
  </>;
  return <>
    {bar && <aside className="live-strip is-turn history-return" aria-label="Your turn">
      <span className="live-strip-dot" aria-hidden="true" />
      <p className="live-strip-facts"><strong aria-live="polite">Your turn — return</strong>
        {bar.countdown !== undefined && <span className={`history-deadline numeric${bar.countdown <= 5 ? ' deadline-near' : ''}`} role="timer"><strong>{bar.countdown > 0 ? `${bar.countdown}s` : 'Time’s up'}</strong>{bar.countdown > 0 ? ' to act' : ''}</span>}
      </p>
      <div className="live-strip-actions"><TableLink className="live-strip-back" mode={mode} tableSessionId={tableSessionId}>Return to table<Icon name="arrow" size={16} /></TableLink></div>
    </aside>}
    {(facts ? facts.hands.length === 0 : list.isError)
      ? <main id="main-table" className="history-page">
        <header className="history-heading">{back}<h1>Table History</h1>{formatLine && <p>{formatLine}</p>}</header>
        {notices}
        {rows?.length === 0 && <div className="ledger-empty"><SeatGlyph seats={format?.seatCount ?? 6} /><div><h3>No completed hands yet</h3><p>A Hand appears here as soon as it is complete.</p></div></div>}
      </main>
      : <main id="main-table" className={`history-desk${beside ? ' is-beside' : ''}${analysisOpen ? ' is-analyzing' : ''}`}>
        <div className="history-table">
          {notices}
          {onTable ? <HandReplay key={onTable} mode={mode} tableSessionId={tableSessionId} handId={onTable} step={tableStep} compare={compare} context={context} neighbours={neighbours} back={back} panel={panel} />
            : <section className="replay" aria-label="The table">
              <header className="replay-head">{back}</header>
              {facts ? <div className="sheet-note"><p>You weren’t dealt into any of this table’s hands.</p><button type="button" className="quiet-button small-button" onClick={() => setScope('all')}>Show all hands</button></div> : <ReplaySkeleton />}
            </section>}
          <button type="button" ref={analysisTab} className="history-analysis-tab" aria-expanded={analysisOpen} aria-controls="history-analysis" aria-label={analysisOpen ? 'Close analysis' : 'Open analysis'} onClick={toggleAnalysis}><Icon name="chart" size={18} /><span>Analysis</span><Icon name="chevron" size={14} /></button>
        </div>
        <TableHands groups={groups} links={links} current={onTable} format={formatLine} scope={rows && <ScopeChoice scope={scope} onScope={setScope} counts={counts} />} beside={beside} onMove={toggleBeside}
          earlier={page?.earlier ?? 0} onEarlier={() => setDrawn((page?.rows.length ?? 0) + historyPageSize)} />
        {analysisOpen && <aside id="history-analysis" tabIndex={-1} className="analysis-panel" aria-label="Strategy analysis">
          <div className="panel-heading"><div><Icon name="chart" /><h2>{tableHand ? `${tableHand.label} analysis` : 'Analysis'}</h2></div><div className="panel-actions"><button type="button" className="icon-button" aria-label="Close analysis" onClick={toggleAnalysis}><Icon name="close" size={18} /></button></div></div>
          <div ref={setPanel} />
        </aside>}
      </main>}
  </>;
}
