import { useMemo, useState, type ReactNode } from 'react';
import { actionTimeLimits, decodeHistoryFilter, defaultConfiguration, defaultPlayingStrategy, type ActionTimeLimitSeconds, type CreateTableSessionRequest, type ObservableTableSession, type Sittings, type SittingsSummary, type TableMode } from '@poker/contracts';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { api } from '@poker/client';
import { StrategySelect } from './strategy-select.js';
import { Icon } from './icons.js';
import { chips, tableFormat } from './table-model.js';
import { liveDetails, savedRows } from './saved-tables.js';
import { joinedPages, ledgerRows, type LedgerRow } from './sittings-ledger.js';
import { SittingFilterBar } from './sitting-filter-bar.js';
import { clearedSittingFilter, sittingFilterOfSearch, sittingFilterParams, sittingFilterSize, withSittingFilter, type SittingFilter } from './sitting-filters.js';
import { defaultOnlineSetup, onlineCreationRequest, onlineSetupProblem, tablePasswordProblem } from './online-setup.js';
import { PasswordField } from './password-input.js';
import type { Command } from './session.js';
import { DisplayNamePrompt, useDisplayName } from './display-name.js';
import { Skeleton } from './loading-skeleton.js';
import { FeltPreview, SeatGlyph, type SeatMark } from './felt.js';
import { usePageTitle, useShell } from './app-shell.js';
import { CurrentTableRefusal } from './current-table-refusal.js';
import { HistoryLink } from './table-history-screen.js';
import { SittingSheet } from './sitting-sheet-view.js';
import { HandFilterChip } from './hand-filter-bar.js';
import { ScoreAnalysisLine, useScoreAnalysis } from './score-analysis-line.js';
import { clearedHandFilter, handFilterOfSearch, handFilterParams, withHandFilter, type HandFilter } from './hand-filters.js';
import { openedSheet, sheetOfSearch, withFindHands, withSitting, type SheetSearch, type SittingRef } from './sitting-sheet.js';
import { FindHandsSheet } from './find-hands-view.js';
import { usePresentation } from './use-presentation.js';
import { SittingsSummaryPanel } from './sitting-summary-view.js';
import { summaryFilter, summaryOfSearch, withSummaryBreakdown, withSummaryCompare, withSummaryOpen, type SummaryScope } from './sitting-summaries.js';
import { sittingsKey } from './live-sittings.js';

const copy = {
  practice: { title: 'Practice tables', lead: 'Your practice history. Every table waits exactly where you left it.', create: 'New practice table', empty: 'No practice tables yet.', emptyHint: 'Start practice to play your first hand against Bots.' },
  online: { title: 'Online tables', lead: 'Tables you created or joined to play with friends, and every hand you played there.', create: 'New online table', empty: 'No online tables yet.', emptyHint: 'Create one for your friends, or open the Join Link a friend sent you.' },
} as const;

/** The Practice screen or the Online screen: that mode's creation form, opened inline, above that mode's saved tables. */
export function TablesScreen({ mode }: { mode: TableMode }) {
  const { command, identity } = useShell();
  const ready = identity.isSuccess;
  const sessions = useQuery({ queryKey: ['table-sessions'], queryFn: api.listSessions, enabled: ready });
  // The list holds stored facts only. The Current Table's live details come from the copy its subscription already loaded; nothing is fetched for them.
  const currentId = sessions.data?.tables.find(saved => saved.mode === 'online' && !saved.left)?.tableSessionId;
  const currentCopy = useQuery<ObservableTableSession>({ queryKey: ['table-session', currentId], enabled: false });
  // Its clock, so the row says a Hand is in progress until the payout ends, exactly as the banner does.
  const currentPresentation = usePresentation(currentCopy.data, currentCopy.data?.viewerParticipantId);
  const live = currentId && currentPresentation ? liveDetails(currentId, currentCopy.data, currentPresentation.serverNow) : undefined;
  // The Sitting filters live in the page address, so a reload, Back and a shared link land on the same ledger.
  const navigate = useNavigate(), search = useSearch({ strict: false }) as Record<string, unknown>;
  const filter = useMemo(() => sittingFilterOfSearch(search), [search]);
  const filtered = sittingFilterSize(filter) > 0;
  const setFilter = (next: SittingFilter) => void navigate({ to: mode === 'practice' ? '/practice' : '/online', search: (previous: Record<string, unknown>) => withSittingFilter(previous, next), replace: true });
  // The hand filters are set in the sheet but belong to the page: they stay as another Sitting opens, and every row counts what they admit.
  const handFilter = useMemo(() => handFilterOfSearch(search), [search]);
  const setHandFilter = (next: HandFilter) => void navigate({ to: mode === 'practice' ? '/practice' : '/online', search: (previous: Record<string, unknown>) => withHandFilter(previous, next), replace: true });
  const params = { ...sittingFilterParams(filter), ...handFilterParams(handFilter) };
  // The mode's Sittings the filters admit, worked out by the server, ten at a time, newest first (ADR-0042).
  const sittings = useInfiniteQuery({
    queryKey: sittingsKey(mode, params), enabled: ready, initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => api.readSittings(mode, { offset: pageParam, filter: params }, signal),
    getNextPageParam: (last: Sittings) => last.offset + last.sittings.length < last.total ? last.offset + last.sittings.length : undefined,
  });
  const loadedSittings = useMemo(() => sittings.data && joinedPages(sittings.data.pages), [sittings.data]);
  // A score range counts once its analysis has finished; until then the Hands column follows the other filters and a line says so.
  const scoring = useScoreAnalysis(loadedSittings?.scoreAnalysis, () => void sittings.refetch());
  const tables = sessions.data && savedRows(sessions.data.tables, mode);
  const rows = sessions.data && loadedSittings && ledgerRows(sessions.data.tables, loadedSittings, mode, Date.now(), live, filtered);
  // The Table filter offers every table with a Sitting, whatever the filters admit.
  const tableChoices = sessions.data && loadedSittings ? savedRows(sessions.data.tables, mode).flatMap(row => row.kind !== 'unreadable' && loadedSittings.tableSessionIds.includes(row.tableSessionId) ? [{ tableSessionId: row.tableSessionId, label: `${row.name} · ${row.blinds}` }] : []) : [];
  const earlier = loadedSittings ? loadedSittings.total - loadedSittings.sittings.length : 0;
  // The sheet beside the ledger (a Sitting, or Find hands, or a Sitting opened from Find hands) is in the address, so a reload, Back and a shared link land on it.
  const sheetState = openedSheet(sheetOfSearch(search));
  const sheet = sheetState?.kind === 'sitting' ? sheetState.sitting : undefined, finding = sheetState?.kind === 'find';
  const showSheet = (change: (previous: SheetSearch) => SheetSearch) => void navigate({ to: mode === 'online' ? '/online' : '/practice', search: (previous: Record<string, unknown>) => change(previous as SheetSearch) });
  const showSitting = (sitting: SittingRef | undefined, fromFind = false) => showSheet(previous => withSitting(previous, sitting, fromFind));
  // Closing gives the keyboard back to the button that opened the sheet: Hands on its row, or Find hands.
  const closeSitting = () => { const opener = document.querySelector<HTMLElement>('.sittings-hands.is-on, .sittings-find.is-on'); showSitting(undefined); opener?.focus(); };
  const toggleFind = () => finding ? closeSitting() : showSheet(withFindHands);
  // The Score Summaries (ADR-0042): which are open, each one's breakdown and the compared Strategies live in the address too.
  const summaries = useMemo(() => summaryOfSearch(search), [search]);
  const summaryOver = useMemo(() => summaryFilter(decodeHistoryFilter(search)), [search]);
  const changeSummary = (change: (previous: Record<string, unknown>) => Record<string, unknown>) => void navigate({ to: mode === 'online' ? '/online' : '/practice', search: change, replace: true });
  const summaryControls = (scope: SummaryScope) => ({
    breakdown: summaries[scope].breakdown, compared: summaries.compared,
    onBreakdown: (next: Parameters<typeof withSummaryBreakdown>[2]) => changeSummary(previous => withSummaryBreakdown(previous, scope, next)),
    onCompare: (next: Parameters<typeof withSummaryCompare>[1]) => changeSummary(previous => withSummaryCompare(previous, next)),
    onOpen: (open: boolean) => changeSummary(previous => withSummaryOpen(previous, scope, open)),
  });
  // Summarize all's Reference Strategy summary: once finished, the sheet shows each decision's Decision Score it covers.
  const [allSummary, setAllSummary] = useState<SittingsSummary>();
  const tableName = (tableSessionId: string) => tableChoices.find(choice => choice.tableSessionId === tableSessionId)?.label;
  const all = summaryControls('all');
  const { displayName } = useDisplayName(), [awaitingName, setAwaitingName] = useState<CreateTableSessionRequest | null>(null);
  // Until the User decides, the form is open exactly when there is nothing to pick up instead.
  const [composing, setComposing] = useState<boolean>();
  const open = composing ?? tables?.length === 0;
  const retry = () => { void sessions.refetch(); void sittings.refetch(); };
  const launch = (request: CreateTableSessionRequest) => displayName ? command.launch(request) : setAwaitingName(request);
  usePageTitle({ page: 'list', mode });
  const text = copy[mode], formId = `new-${mode}-table`;
  return <div className={`sittings-layout${sheetState ? ' has-sheet' : ''}`}>
  <main id="main-table" className="tables-page">
    <div className="tables-heading">
      <div><h1>{text.title}</h1><p>{text.lead}</p></div>
      <button type="button" className={open ? 'quiet-button' : 'primary'} aria-expanded={open} aria-controls={open ? formId : undefined} onClick={() => setComposing(!open)}>{open ? <><Icon name="close" size={17} />Close</> : <><Icon name="plus" size={17} />{text.create}</>}</button>
    </div>
    {open && (mode === 'practice'
      ? <PracticeComposer id={formId} command={command} ready={ready} launch={launch} />
      : <OnlineComposer id={formId} command={command} ready={ready} displayName={displayName} launch={launch} />)}
    <section className="saved-tables" aria-labelledby={`${mode}-saved-title`}>
      <h2 id={`${mode}-saved-title`} className="visually-hidden">Your {mode} Sittings</h2>
      {!rows && !sessions.isError && !sittings.isError && (identity.isPending || ready && (sessions.isPending || sittings.isPending)) && <LedgerSkeleton />}
      {(sessions.isError || sittings.isError && !sittings.isFetchNextPageError) && <div className="notice-error ledger-problem" role="alert"><p>Couldn’t load your tables.</p><button type="button" onClick={retry}>Retry</button></div>}
      {loadedSittings && (loadedSittings.tableSessionIds.length > 0 || filtered) && <SittingFilterBar filter={filter} onChange={setFilter} tables={tableChoices} total={loadedSittings.total} hands={loadedSittings.hands} matchingHands={loadedSittings.matchingHands}
        handChip={<HandFilterChip filter={handFilter} onClear={() => setHandFilter(clearedHandFilter())} />}
        trailing={<span className="sittings-tools"><button type="button" className={`quiet-button small-button sittings-find${finding ? ' is-on' : ''}`} aria-expanded={finding} aria-controls={finding ? 'find-sheet' : undefined} onClick={toggleFind}><Icon name="cards" size={16} />Find hands</button><button type="button" className="quiet-button small-button sittings-summarize" aria-pressed={summaries.all.open} disabled={!summaries.all.open && loadedSittings.total === 0} onClick={() => all.onOpen(!summaries.all.open)}><Icon name="chart" size={16} />Summarize all</button></span>} />}
      {loadedSittings && <ScoreAnalysisLine followed={scoring} />}
      {summaries.all.open && <SittingsSummaryPanel mode={mode} scope="all" filter={summaryOver} breakdown={all.breakdown} compared={all.compared} tableName={tableName} onBreakdown={all.onBreakdown} onCompare={all.onCompare} onClose={() => all.onOpen(false)} onReference={setAllSummary} />}
      {loadedSittings && filtered && loadedSittings.total === 0 && <div className="ledger-empty sitting-no-match"><SeatGlyph seats={mode === 'practice' ? 6 : 9} /><div><p>Loosen a filter to see more.</p></div><button type="button" className="quiet-button small-button" onClick={() => setFilter(clearedSittingFilter())}>Clear filters</button></div>}
      {rows?.length === 0 && !filtered && <div className="ledger-empty"><SeatGlyph seats={mode === 'practice' ? 6 : 9} /><div><h3>{text.empty}</h3><p>{text.emptyHint}</p></div></div>}
      {!!rows?.length && <table className="ledger sittings-ledger">
        <thead><tr>
          <th scope="col" className="sittings-table-col">Table</th><th scope="col" className="sittings-blinds-col">Blinds</th><th scope="col" className="sittings-status-col">Status</th>
          <th scope="col" className="sittings-played-col">Played</th><th scope="col" className="sittings-number-col">Hands</th><th scope="col" className="sittings-number-col">Result</th>
          <th scope="col" className="sittings-action-col"><span className="visually-hidden">Action</span></th>
        </tr></thead>
        <tbody>{rows.map(row => <LedgerEntry key={row.key} mode={mode} row={row} retry={retry} opened={sheet?.tableSessionId === row.tableSessionId && row.row === 'sitting' && sheet.number === row.number} onHands={showSitting} />)}</tbody>
      </table>}
      {earlier > 0 && <div className="sittings-more"><button type="button" className="quiet-button small-button" disabled={sittings.isFetchingNextPage} onClick={() => void sittings.fetchNextPage()}>
        {sittings.isFetchingNextPage ? 'Loading earlier Sittings…' : <>Show earlier Sittings <span className="muted numeric">{chips(earlier)} more</span></>}
      </button></div>}
      {sittings.isFetchNextPageError && <div className="notice-error ledger-problem" role="alert"><p>Couldn’t load earlier Sittings.</p><button type="button" onClick={() => void sittings.fetchNextPage()}>Retry</button></div>}
    </section>
    {awaitingName && <DisplayNamePrompt close={() => setAwaitingName(null)} onSaved={() => { const request = awaitingName; setAwaitingName(null); command.launch(request); }} />}
  </main>
  {finding && <FindHandsSheet mode={mode} saved={sessions.data?.tables} live={live} now={Date.now()} sittingParams={sittingFilterParams(filter)} sittingFiltered={filtered} handFilter={handFilter} onHandFilter={setHandFilter}
    onOpen={sitting => showSitting(sitting, true)} onClose={closeSitting} scored={summaries.all.open ? allSummary : undefined} />}
  {sheet && <SittingSheet key={`${sheet.tableSessionId}:${sheet.number}`} mode={mode} sitting={sheet} saved={sessions.data?.tables} live={live} now={Date.now()} handFilter={handFilter} onHandFilter={setHandFilter} onClose={closeSitting}
    {...(sheetState?.kind === 'sitting' && sheetState.fromFind ? { onFoundHands: () => showSheet(withFindHands) } : {})}
    summary={{ ...summaryControls('sitting'), open: summaries.sitting.open, filter: summaryOver, scored: summaries.all.open ? allSummary : undefined, tableName }} />}
  </div>;
}

/** The table's status, as only its latest Sitting (or its row with no Hands yet) shows it. */
function LedgerStatus({ row }: { row: Extract<LedgerRow, { row: 'sitting' | 'no-hands' }> }) {
  if (row.status === undefined) return null;
  if (row.kind === 'closed') return <span className="ledger-closed-tag">{row.status}</span>;
  if (row.kind !== 'current') return <span className="muted">{row.status}</span>;
  const { live } = row;
  return <span className="ledger-live"><b>{row.status}</b>{live && <> · {live.handInProgress ? 'Hand in progress' : 'Between hands'}{live.stack !== undefined ? <> · <span className="numeric">{chips(live.stack)} chips</span></> : null}</>}</span>;
}

/**
 * The row's own link, which makes the whole row open its table: a real link to the table's address, so it can open in
 * a new browser tab. An Online Table the User is not at opens at its address too, which is its Join Link: its join form
 * returns them. Nobody can play at a Closed Table again, so its rows open its Table History, the only thing left there.
 */
function RowLink({ mode, row, children }: { mode: TableMode; row: Extract<LedgerRow, { row: 'sitting' | 'no-hands' }>; children: ReactNode }) {
  const { tableSessionId, label } = row;
  if (row.kind === 'closed') return <HistoryLink className="ledger-open" mode={mode} tableSessionId={tableSessionId} label={label}>{children}</HistoryLink>;
  return row.kind === 'practice'
    ? <Link className="ledger-open" aria-label={label} to="/practice/$tableSessionId" params={{ tableSessionId }}>{children}</Link>
    : <Link className="ledger-open" aria-label={label} to="/online/$tableSessionId" params={{ tableSessionId }}>{children}</Link>;
}

/**
 * One row of the ledger: a Sitting, a table with no Hands yet, or a saved table that couldn't be read. A Sitting's row
 * opens its table like any other; the latest Sitting of a table also spells out its action, and its Hands button opens the
 * Sitting in the sheet beside the ledger. An earlier Sitting's action appears only while its row is pointed at or focused.
 */
function LedgerEntry({ mode, row, retry, opened, onHands }: { mode: TableMode; row: LedgerRow; retry: () => void; opened: boolean; onHands: (sitting: SittingRef | undefined) => void }) {
  if (row.row === 'unreadable') return <tr className="ledger-row is-unreadable"><th scope="row" colSpan={6}><span className="muted">This saved table couldn’t be read.</span></th><td className="ledger-action"><button type="button" className="text-button" onClick={retry}>Retry</button></td></tr>;
  const { kind, seatCount, name, blinds, ante, action } = row;
  const seated = kind === 'current' && (row.row === 'no-hands' || row.latest);
  const blindsCell = <td className="numeric sittings-blinds">{blinds}{ante ? <span className="ledger-ante"> · ante {ante}</span> : null}</td>;
  const actionText = <><span aria-hidden="true">{action}</span><Icon name="arrow" size={15} /></>;
  const glyph = <SeatGlyph seats={seatCount} viewer={seated && row.live?.stack !== undefined} dim={kind === 'away' || kind === 'closed'} />;
  if (row.row === 'no-hands') return <tr className={`ledger-row is-${kind === 'current' ? 'seated' : kind} is-unplayed`}>
    <th scope="row"><span className="ledger-name">{glyph}<RowLink mode={mode} row={row}><span className="sittings-name">{name}</span></RowLink></span></th>
    {blindsCell}
    <td><LedgerStatus row={row} /></td>
    <td className="sittings-played">No hands yet</td>
    <td className="numeric sittings-number muted">—</td>
    <td className="numeric sittings-number muted">—</td>
    <td className="ledger-action">{actionText}</td>
  </tr>;
  const played = `${row.played.day}, ${row.played.span}`;
  // Where today's saved-tables row had its Table History link: Hands opens the Sitting in the sheet beside the ledger, and stays lit while it is shown. Clicking it again closes the sheet.
  const hands = <button type="button" className={`ledger-history sittings-hands${opened ? ' is-on' : ''}`} aria-expanded={opened} aria-controls={opened ? 'sitting-sheet' : undefined} aria-label={`Hands: ${name}, ${row.sitting}, ${blinds} blinds`}
    onClick={() => onHands(opened ? undefined : { tableSessionId: row.tableSessionId, number: row.number })}><Icon name="cards" size={15} /><span>Hands</span></button>;
  // Under the hand filters: "3 / 14", the total quieter; a Sitting with no matching Hand is dimmed, not hidden.
  const [matching, of] = row.hands.split(' / ');
  return <tr className={`ledger-row is-${seated ? 'seated' : kind}${opened ? ' is-picked' : ''}${row.noMatch ? ' is-no-match' : ''}`}>
    <th scope="row"><span className="ledger-name">{glyph}<RowLink mode={mode} row={row}><span className="sittings-name">{name}</span><span className="sittings-number-label">{row.sitting}</span></RowLink></span></th>
    {blindsCell}
    <td><LedgerStatus row={row} /></td>
    <td className="sittings-played numeric" title={played}>{row.played.day}<span className="sittings-span">, {row.played.span}</span></td>
    <td className="numeric sittings-number sittings-hands">{matching}{of && <span className="sittings-hands-of"> / {of}</span>}</td>
    <td className="numeric sittings-number sittings-result">{row.result}</td>
    <td className={`ledger-action${row.actionShows === 'always' ? '' : ' is-quiet'}`}>{hands}{actionText}</td>
  </tr>;
}

function LedgerSkeleton() {
  return <div className="ledger-skeleton" role="status" aria-label="Loading saved tables"><div aria-hidden="true">{[0, 1, 2].map(row => <div key={row}><Skeleton className="skeleton-glyph" /><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /><Skeleton className="skeleton-resume" /></div>)}</div></div>;
}

const sizes = [{ value: 2, label: 'Heads-up' }, { value: 6, label: '6-max' }, { value: 9, label: 'Full ring' }];
const blindPresets = [[1, 2], [5, 10], [10, 20], [25, 50], [50, 100], [100, 200]] as const;

/** A short row of mutually exclusive presets. None is checked when the value was customised to something else. */
function Segmented({ legend, name, options, value, onChange }: { legend: string; name: string; options: readonly { value: number; label: string }[]; value: number; onChange: (value: number) => void }) {
  return <fieldset className="composer-field"><legend>{legend}</legend><div className="segmented">{options.map(option => <label key={option.value}><input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} /><span>{option.label}</span></label>)}</div></fieldset>;
}

/** The common stakes, and the custom ones from the table options when they are something else. */
function BlindsField({ smallBlind, bigBlind, onChange }: { smallBlind: number; bigBlind: number; onChange: (smallBlind: number, bigBlind: number) => void }) {
  const value = `${smallBlind}/${bigBlind}`;
  const preset = blindPresets.some(([small, big]) => small === smallBlind && big === bigBlind);
  return <label className="composer-field">Blinds<select value={value} onChange={e => { const [small, big] = e.target.value.split('/').map(Number); onChange(small!, big!); }}>
    {!preset && <option value={value}>{Number.isSafeInteger(smallBlind) && Number.isSafeInteger(bigBlind) ? `${chips(smallBlind)} / ${chips(bigBlind)} · custom` : 'Custom'}</option>}
    {blindPresets.map(([small, big]) => <option key={big} value={`${small}/${big}`}>{chips(small)} / {chips(big)}</option>)}
  </select></label>;
}

/** The creation form: the felt it will make on the left, and one column that reads strictly top to bottom. */
function Composer({ id, label, seats, felt, summary, children }: { id: string; label: string; seats: readonly SeatMark[]; felt: string; summary: ReactNode; children: ReactNode }) {
  return <section id={id} className="composer" aria-label={label}>
    <FeltPreview seats={seats} label={felt}>{summary}</FeltPreview>
    <div className="composer-column">{children}</div>
  </section>;
}

function feltCentre(smallBlind: number, bigBlind: number, stack: number) {
  const whole = [smallBlind, bigBlind, stack].every(Number.isSafeInteger);
  return whole ? <><strong className="numeric">{chips(smallBlind)} / {chips(bigBlind)}</strong><span>{chips(stack)} chips each</span></> : undefined;
}

function PracticeComposer({ id, command, ready, launch }: { id: string; command: Command; ready: boolean; launch: (request: CreateTableSessionRequest) => void }) {
  const [seatCount, setSeatCount] = useState(6), [depth, setDepth] = useState(100);
  const [smallBlind, setSmallBlind] = useState(10), [bigBlind, setBigBlind] = useState(20), [ante, setAnte] = useState(0);
  const [minimumBB, setMinimumBB] = useState(20), [maximumBB, setMaximumBB] = useState(200);
  const [strategy, setStrategy] = useState(defaultPlayingStrategy), [seatChanges, setSeatChanges] = useState(true);
  // Practice is untimed unless the player asks for an Action Time Limit.
  const [timeLimit, setTimeLimit] = useState<ActionTimeLimitSeconds | null>(null);
  const valid = [smallBlind, bigBlind, ante, depth, minimumBB, maximumBB].every(Number.isSafeInteger) && smallBlind > 0 && bigBlind >= smallBlind && ante >= 0 && depth >= minimumBB && minimumBB > 0 && depth <= maximumBB && Number.isSafeInteger(bigBlind * maximumBB);
  const bots = seatCount - 1, others = `You and ${bots} ${bots === 1 ? 'Bot' : 'Bots'}`;
  const seats = Array.from({ length: seatCount }, (_, i): SeatMark => i === 0 ? 'viewer' : 'taken');
  return <Composer id={id} label="New practice table" seats={seats} felt={`${tableFormat(seatCount)} table: ${others.replace('You', 'you')}`} summary={feltCentre(smallBlind, bigBlind, bigBlind * depth)}>
    <form onSubmit={e => { e.preventDefault(); if (!valid) return; launch({ requestId: crypto.randomUUID(), configuration: { ...defaultConfiguration, seatCount, smallBlind, bigBlind, ante, minimumBuyIn: bigBlind * minimumBB, defaultBuyIn: bigBlind * depth, maximumBuyIn: bigBlind * maximumBB, allowSeatChanges: seatChanges }, bots: Array.from({ length: bots }, (_, i) => ({ name: `Bot ${i + 1}`, playingStrategy: strategy })), ...(timeLimit ? { options: { actionTimeLimitSeconds: timeLimit } } : {}) }); }}>
      <fieldset disabled={command.busy || !ready}>
        <p className="composer-summary"><strong>{tableFormat(seatCount)} Hold’em</strong><span>{others}{timeLimit ? ` · ${timeLimit}s to act` : ''}</span></p>
        <Segmented legend="Table Format" name="practice-size" options={sizes} value={seatCount} onChange={setSeatCount} />
        <Segmented legend="Starting stack" name="practice-stack" options={[50, 100, 200].map(n => ({ value: n, label: `${n} BB` }))} value={depth} onChange={setDepth} />
        <BlindsField smallBlind={smallBlind} bigBlind={bigBlind} onChange={(small, big) => { setSmallBlind(small); setBigBlind(big); }} />
        <details className="composer-more"><summary>Customize table & Bots<Icon name="chevron" size={15} /></summary><div className="details-content">
          <div className="form-pair"><label>Seats<select value={seatCount} onChange={e => setSeatCount(Number(e.target.value))}>{Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 2}>{i + 2} seats</option>)}</select></label><label>Starting stack · BB<input required type="number" min={minimumBB} max={maximumBB} step="1" value={depth} onChange={e => setDepth(Number(e.target.value))} /></label></div>
          <div className="form-pair"><label>Small blind<input required type="number" min="1" step="1" value={smallBlind} onChange={e => setSmallBlind(Number(e.target.value))} /></label><label>Big blind<input required type="number" min={smallBlind} step="1" value={bigBlind} onChange={e => setBigBlind(Number(e.target.value))} /></label></div>
          <div className="form-pair"><label>Minimum buy-in · BB<input required type="number" min="1" max={depth} step="1" value={minimumBB} onChange={e => setMinimumBB(Number(e.target.value))} /></label><label>Maximum buy-in · BB<input required type="number" min={depth} step="1" value={maximumBB} onChange={e => setMaximumBB(Number(e.target.value))} /></label></div>
          <label>Ante<input required type="number" min="0" step="1" value={ante} onChange={e => setAnte(Number(e.target.value))} /></label>
          <label>Bot Playing Strategy<StrategySelect value={strategy} onChange={setStrategy} /></label>
          <label>Time to act<select value={timeLimit ?? ''} onChange={e => setTimeLimit(e.target.value ? Number(e.target.value) as ActionTimeLimitSeconds : null)}><option value="">No time limit</option>{actionTimeLimits.map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}</select><small className="muted">When time runs out, you check, or fold if you can’t check.</small></label>
          <label className="check-label"><input type="checkbox" checked={seatChanges} onChange={e => setSeatChanges(e.target.checked)} />Allow seat changes between hands</label>
        </div></details>
        <button className="primary start-practice" type="submit" disabled={!valid}>{command.busy ? 'Preparing your table…' : 'Start practice'}<Icon name="arrow" size={19} /></button>
        <p className="composer-note"><Icon name="info" size={15} /><span>Simple Heuristic uses basic hand strength and modest bets. Scores compare your play with a reference; they don’t measure poker skill.</span></p>
      </fieldset>
    </form>
  </Composer>;
}

/** Online creation: the Table Format and stakes up front, as at a Practice Table, and everything else under progressive disclosure. */
function OnlineComposer({ id, command, ready, displayName, launch }: { id: string; command: Command; ready: boolean; displayName?: string; launch: (request: CreateTableSessionRequest) => void }) {
  const [setup, setSetup] = useState(defaultOnlineSetup);
  const problem = onlineSetupProblem(setup);
  // The password's own problem shows under it; the form's summary notice covers everything else.
  const passwordProblem = tablePasswordProblem(setup.tablePassword);
  const number = (key: keyof typeof setup) => (e: { target: { value: string } }) => setSetup({ ...setup, [key]: Number(e.target.value) });
  const resize = (seatCount: number) => setSetup({ ...setup, seatCount, bots: Math.min(setup.bots, seatCount - 1) });
  const seats = Array.from({ length: setup.seatCount }, (_, i): SeatMark => i === 0 ? 'viewer' : i <= setup.bots ? 'taken' : 'open');
  const botCount = setup.bots ? ` · ${setup.bots} ${setup.bots === 1 ? 'Bot' : 'Bots'}` : '';
  return <Composer id={id} label="New online table" seats={seats} felt={`${tableFormat(setup.seatCount)} table with ${setup.seatCount} seats${botCount}`} summary={feltCentre(setup.smallBlind, setup.bigBlind, setup.bigBlind * setup.startingStackBB)}>
    <form onSubmit={e => { e.preventDefault(); const request = onlineCreationRequest(setup, crypto.randomUUID()); if (request) launch(request); }}>
      <fieldset disabled={command.busy || !ready}>
        <p className="composer-summary"><strong>{tableFormat(setup.seatCount)} Hold’em</strong><span>{setup.seatCount} seats{botCount} · {setup.actionTimeLimitSeconds}s to act</span></p>
        <Segmented legend="Table Format" name="online-size" options={sizes} value={setup.seatCount} onChange={resize} />
        {/* Not an error while it is still being typed: the hint says what it takes, and Create waits for it. */}
        <PasswordField className="composer-field" id={`${id}-password`} label={<>Table password <span className="field-optional">optional</span></>} name="tablePassword" value={setup.tablePassword} placeholder="None: anyone with the address joins" autoComplete="new-password" aria-describedby={setup.tablePassword ? `${id}-password-hint` : undefined} onChange={e => setSetup({ ...setup, tablePassword: e.target.value })}
          note={setup.tablePassword && <small id={`${id}-password-hint`} className={passwordProblem ? 'field-hint is-short' : 'field-hint'}>{passwordProblem ? '4 to 64 characters. Capitals count.' : 'Capitals count. Tell it to the people you invite.'}</small>} />
        <BlindsField smallBlind={setup.smallBlind} bigBlind={setup.bigBlind} onChange={(smallBlind, bigBlind) => setSetup({ ...setup, smallBlind, bigBlind })} />
        <details className="composer-more"><summary>More table options<Icon name="chevron" size={15} /></summary><div className="details-content">
          <label>Seats<select value={setup.seatCount} onChange={e => resize(Number(e.target.value))}>{Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 2}>{i + 2} seats</option>)}</select></label>
          <div className="form-pair"><label>Small blind<input required type="number" min="1" step="1" value={setup.smallBlind} onChange={number('smallBlind')} /></label><label>Big blind<input required type="number" min={setup.smallBlind} step="1" value={setup.bigBlind} onChange={number('bigBlind')} /></label></div>
          <div className="form-pair"><label>Ante<input required type="number" min="0" step="1" value={setup.ante} onChange={number('ante')} /></label><label>Starting stack · BB<input required type="number" min={setup.minimumBuyInBB} max={setup.maximumBuyInBB} step="1" value={setup.startingStackBB} onChange={number('startingStackBB')} /></label></div>
          <div className="form-pair"><label>Minimum buy-in · BB<input required type="number" min="1" max={setup.startingStackBB} step="1" value={setup.minimumBuyInBB} onChange={number('minimumBuyInBB')} /></label><label>Maximum buy-in · BB<input required type="number" min={setup.startingStackBB} step="1" value={setup.maximumBuyInBB} onChange={number('maximumBuyInBB')} /></label></div>
          <label>Time to act<select value={setup.actionTimeLimitSeconds} onChange={e => setSetup({ ...setup, actionTimeLimitSeconds: Number(e.target.value) as ActionTimeLimitSeconds })}>{actionTimeLimits.map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></label>
          <label className="check-label"><input type="checkbox" checked={setup.allowLiveAnalysis} onChange={e => setSetup({ ...setup, allowLiveAnalysis: e.target.checked })} />Allow Live Analysis at this table</label>
          <label className="check-label"><input type="checkbox" checked={setup.allowSeatChanges} onChange={e => setSetup({ ...setup, allowSeatChanges: e.target.checked })} />Allow seat changes between hands</label>
          <div className="form-pair"><label>Bots<select value={setup.bots} onChange={number('bots')}>{Array.from({ length: setup.seatCount }, (_, i) => <option key={i} value={i}>{i === 0 ? 'No Bots' : i === 1 ? '1 Bot' : `${i} Bots`}</option>)}</select></label>{setup.bots > 0 && <label>Bot Playing Strategy<StrategySelect value={setup.botStrategy} onChange={botStrategy => setSetup({ ...setup, botStrategy })} /></label>}</div>
        </div></details>
        {problem && problem !== passwordProblem && <p className="notice-error" role="alert">{problem}</p>}
        <CurrentTableRefusal error={command.error} />
        <button className="primary start-practice" type="submit" disabled={!!problem}>{command.busy ? 'Creating your table…' : 'Create online table'}<Icon name="arrow" size={19} /></button>
        <p className="composer-note"><Icon name="info" size={15} /><span>{displayName ? `You join first as ${displayName} and choose your seat.` : 'You join first and choose your seat.'} You’ll get a link to share.</span></p>
      </fieldset>
    </form>
  </Composer>;
}
