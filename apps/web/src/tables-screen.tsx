import { useMemo, useState, type ReactNode } from 'react';
import { actionTimeLimits, decodeHistoryFilter, defaultConfiguration, defaultPlayingStrategy, type ActionTimeLimitSeconds, type CreateTableRequest, type ObservableTable, type Sessions, type SessionsSummary, type TableMode, historyFilterParams } from '@poker/contracts';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { api } from '@poker/client';
import { StrategySelect } from './strategy-select.js';
import { Icon } from './icons.js';
import { chips, tableFormat } from './table-model.js';
import { liveDetails, savedRows } from './saved-tables.js';
import { joinedPages, ledgerRows, type LedgerRow } from './sessions-ledger.js';
import { SessionFilterBar } from './session-filter-bar.js';
import { sessionFilterOfSearch, sessionFilterSize, withSessionFilter, type SessionFilter } from './session-filters.js';
import { defaultOnlineSetup, onlineCreationRequest, onlineSetupProblem, tablePasswordProblem } from './online-setup.js';
import { PasswordField } from './password-input.js';
import type { Command } from './trainer-store.js';
import { DisplayNamePrompt, useDisplayName } from './display-name.js';
import { Skeleton } from './loading-skeleton.js';
import { FeltPreview, SeatGlyph, type SeatMark } from './felt.js';
import { usePageTitle, useShell } from './app-shell.js';
import { CurrentTableRefusal } from './current-table-refusal.js';
import { HistoryLink } from './hand-row.js';
import { SessionSheet } from './session-sheet-view.js';
import { HandFilterChip } from './hand-filter-bar.js';
import { ScoreAnalysisLine, useScoreAnalysis } from './score-analysis-line.js';
import { handFilterOfSearch, withHandFilter, type HandFilter } from './hand-filters.js';
import { openedSheet, sheetOfSearch, withFindHands, withSession, type SheetSearch, type SessionRef } from './session-sheet.js';
import { FindHandsSheet } from './find-hands-view.js';
import { usePresentation } from './use-presentation.js';
import { SessionsSummaryPanel } from './session-summary-view.js';
import { summaryFilter, summaryOfSearch, withSummaryBreakdown, withSummaryCompare, withSummaryOpen, type SummaryScope } from './session-summaries.js';
import { sessionsKey } from './live-sessions.js';

const copy = {
  practice: { title: 'Practice tables', lead: 'Your practice history. Every table waits exactly where you left it.', create: 'New practice table', empty: 'No practice tables yet.', emptyHint: 'Start practice to play your first hand against bots.' },
  online: { title: 'Online tables', lead: 'Tables you created or joined to play with friends, and every hand you played there.', create: 'New online table', empty: 'No online tables yet.', emptyHint: 'Create one for your friends, or open the join link a friend sent you.' },
} as const;

/** The Practice screen or the Online screen: that mode's creation form, opened inline, above that mode's saved tables. */
export function TablesScreen({ mode }: { mode: TableMode }) {
  const { command, identity } = useShell();
  const ready = identity.isSuccess;
  const savedTables = useQuery({ queryKey: ['tables'], queryFn: api.listTables, enabled: ready });
  // The list holds stored facts only. The Current Table's live details come from the copy its subscription already loaded; nothing is fetched for them.
  const currentId = savedTables.data?.tables.find(saved => saved.mode === 'online' && !saved.left)?.tableId;
  const currentCopy = useQuery<ObservableTable>({ queryKey: ['table', currentId], enabled: false });
  // Its clock, so the row says a Hand is in progress until the payout ends, exactly as the banner does.
  const currentPresentation = usePresentation(currentCopy.data, currentCopy.data?.viewerParticipantId);
  const live = currentId && currentPresentation ? liveDetails(currentId, currentCopy.data, currentPresentation.serverNow) : undefined;
  // The Session filters live in the page address, so a reload, Back and a shared link land on the same ledger.
  const navigate = useNavigate(), search = useSearch({ strict: false }) as Record<string, unknown>;
  const filter = useMemo(() => sessionFilterOfSearch(search), [search]);
  const filtered = sessionFilterSize(filter) > 0;
  const setFilter = (next: SessionFilter) => void navigate({ to: mode === 'practice' ? '/practice' : '/online', search: (previous: Record<string, unknown>) => withSessionFilter(previous, next), replace: true });
  // The hand filters are set in the sheet but belong to the page: they stay as another Session opens, and every row counts what they admit.
  const handFilter = useMemo(() => handFilterOfSearch(search), [search]);
  const setHandFilter = (next: HandFilter) => void navigate({ to: mode === 'practice' ? '/practice' : '/online', search: (previous: Record<string, unknown>) => withHandFilter(previous, next), replace: true });
  const params = { ...historyFilterParams(filter), ...historyFilterParams(handFilter) };
  // The mode's Sessions the filters admit, worked out by the server, ten at a time, newest first (ADR-0042).
  const sessions = useInfiniteQuery({
    queryKey: sessionsKey(mode, params), enabled: ready, initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => api.readSessions(mode, { offset: pageParam, filter: params }, signal),
    getNextPageParam: (last: Sessions) => last.offset + last.sessions.length < last.total ? last.offset + last.sessions.length : undefined,
  });
  const loadedSessions = useMemo(() => sessions.data && joinedPages(sessions.data.pages), [sessions.data]);
  // A score range counts once its analysis has finished; until then the Hands column follows the other filters and a line says so.
  const scoring = useScoreAnalysis(loadedSessions?.scoreAnalysis, () => void sessions.refetch());
  const tables = savedTables.data && savedRows(savedTables.data.tables, mode);
  const rows = savedTables.data && loadedSessions && ledgerRows(savedTables.data.tables, loadedSessions, mode, Date.now(), live, filtered);
  // The Table filter offers every table with a Session, whatever the filters admit.
  const tableChoices = savedTables.data && loadedSessions ? savedRows(savedTables.data.tables, mode).flatMap(row => row.kind !== 'unreadable' && loadedSessions.tableIds.includes(row.tableId) ? [{ tableId: row.tableId, label: `${row.name} · ${row.blinds}` }] : []) : [];
  const earlier = loadedSessions ? loadedSessions.total - loadedSessions.sessions.length : 0;
  // The sheet beside the ledger (a Session, or Find hands, or a Session opened from Find hands) is in the address, so a reload, Back and a shared link land on it.
  const sheetState = openedSheet(sheetOfSearch(search));
  const sheet = sheetState?.kind === 'session' ? sheetState.session : undefined, finding = sheetState?.kind === 'find';
  const showSheet = (change: (previous: SheetSearch) => SheetSearch) => void navigate({ to: mode === 'online' ? '/online' : '/practice', search: (previous: Record<string, unknown>) => change(previous as SheetSearch) });
  const showSession = (session: SessionRef | undefined, fromFind = false) => showSheet(previous => withSession(previous, session, fromFind));
  // Closing gives the keyboard back to the button that opened the sheet: Hands on its row, or Find hands.
  const closeSession = () => { const opener = document.querySelector<HTMLElement>('.sessions-hands-button.is-on, .sessions-find.is-on'); showSession(undefined); opener?.focus(); };
  const toggleFind = () => finding ? closeSession() : showSheet(withFindHands);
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
  const [allSummary, setAllSummary] = useState<SessionsSummary>();
  const tableName = (tableId: string) => tableChoices.find(choice => choice.tableId === tableId)?.label;
  const all = summaryControls('all');
  const { displayName } = useDisplayName(), [awaitingName, setAwaitingName] = useState<CreateTableRequest | null>(null);
  // Until the User decides, the form is open exactly when there is nothing to pick up instead.
  const [composing, setComposing] = useState<boolean>();
  const open = composing ?? tables?.length === 0;
  const retry = () => { void savedTables.refetch(); void sessions.refetch(); };
  const launch = (request: CreateTableRequest) => displayName ? command.launch(request) : setAwaitingName(request);
  usePageTitle({ page: 'list', mode });
  const text = copy[mode], formId = `new-${mode}-table`;
  return <div className={`sessions-layout${sheetState ? ' has-sheet' : ''}`}>
  <main id="main-table" className="tables-page">
    <div className="tables-heading">
      <div><h1>{text.title}</h1><p>{text.lead}</p></div>
      <button type="button" className={open ? 'quiet-button' : 'primary'} aria-expanded={open} aria-controls={open ? formId : undefined} onClick={() => setComposing(!open)}>{open ? <><Icon name="close" size={17} />Close</> : <><Icon name="plus" size={17} />{text.create}</>}</button>
    </div>
    {open && (mode === 'practice'
      ? <PracticeComposer id={formId} command={command} ready={ready} launch={launch} />
      : <OnlineComposer id={formId} command={command} ready={ready} displayName={displayName} launch={launch} />)}
    <section className="saved-tables" aria-labelledby={`${mode}-saved-title`}>
      <h2 id={`${mode}-saved-title`} className="visually-hidden">Your {mode} sessions</h2>
      {!rows && !savedTables.isError && !sessions.isError && (identity.isPending || ready && (savedTables.isPending || sessions.isPending)) && <LedgerSkeleton />}
      {(savedTables.isError || sessions.isError && !sessions.isFetchNextPageError) && <div className="notice-error ledger-problem" role="alert"><p>Couldn’t load your tables.</p><button type="button" onClick={retry}>Try again</button></div>}
      {loadedSessions && (loadedSessions.tableIds.length > 0 || filtered) && <SessionFilterBar filter={filter} onChange={setFilter} tables={tableChoices} total={loadedSessions.total} hands={loadedSessions.hands} matchingHands={loadedSessions.matchingHands}
        handChip={<HandFilterChip filter={handFilter} onClear={() => setHandFilter({})} />}
        trailing={<span className="sessions-tools"><button type="button" className={`quiet-button small-button sessions-find${finding ? ' is-on' : ''}`} aria-expanded={finding} aria-controls={finding ? 'find-sheet' : undefined} onClick={toggleFind}><Icon name="cards" size={16} />Find hands</button><button type="button" className="quiet-button small-button sessions-summarize" aria-pressed={summaries.all.open} disabled={!summaries.all.open && loadedSessions.total === 0} onClick={() => all.onOpen(!summaries.all.open)}><Icon name="chart" size={16} />Summarize all</button></span>} />}
      {loadedSessions && <ScoreAnalysisLine followed={scoring} />}
      {summaries.all.open && <SessionsSummaryPanel mode={mode} scope="all" filter={summaryOver} breakdown={all.breakdown} compared={all.compared} tableName={tableName} onBreakdown={all.onBreakdown} onCompare={all.onCompare} onClose={() => all.onOpen(false)} onReference={setAllSummary} />}
      {loadedSessions && filtered && loadedSessions.total === 0 && <div className="ledger-empty session-no-match"><SeatGlyph seats={mode === 'practice' ? 6 : 9} /><div><p>No sessions match these filters.</p></div><button type="button" className="quiet-button small-button" onClick={() => setFilter({})}>Clear filters</button></div>}
      {rows?.length === 0 && !filtered && <div className="ledger-empty"><SeatGlyph seats={mode === 'practice' ? 6 : 9} /><div><h3>{text.empty}</h3><p>{text.emptyHint}</p></div></div>}
      {!!rows?.length && <table className="ledger sessions-ledger">
        <thead><tr>
          <th scope="col" className="sessions-table-col">Table</th><th scope="col" className="sessions-blinds-col">Blinds</th><th scope="col" className="sessions-status-col">Status</th>
          <th scope="col" className="sessions-played-col">Played</th><th scope="col" className="sessions-number-col">Hands</th><th scope="col" className="sessions-number-col">Result</th>
          <th scope="col" className="sessions-action-col"><span className="visually-hidden">Action</span></th>
        </tr></thead>
        <tbody>{rows.map(row => <LedgerEntry key={row.key} mode={mode} row={row} retry={retry} opened={sheet?.tableId === row.tableId && row.row === 'session' && sheet.number === row.number} onHands={showSession} />)}</tbody>
      </table>}
      {earlier > 0 && <div className="sessions-more"><button type="button" className="quiet-button small-button" disabled={sessions.isFetchingNextPage} onClick={() => void sessions.fetchNextPage()}>
        {sessions.isFetchingNextPage ? 'Loading earlier sessions…' : <>Show earlier sessions <span className="muted numeric">{chips(earlier)} more</span></>}
      </button></div>}
      {sessions.isFetchNextPageError && <div className="notice-error ledger-problem" role="alert"><p>Couldn’t load earlier sessions.</p><button type="button" onClick={() => void sessions.fetchNextPage()}>Try again</button></div>}
    </section>
    {awaitingName && <DisplayNamePrompt close={() => setAwaitingName(null)} onSaved={() => { const request = awaitingName; setAwaitingName(null); command.launch(request); }} />}
  </main>
  {finding && <FindHandsSheet mode={mode} saved={savedTables.data?.tables} live={live} now={Date.now()} sessionParams={historyFilterParams(filter)} sessionFiltered={filtered} handFilter={handFilter} onHandFilter={setHandFilter}
    onOpen={session => showSession(session, true)} onClose={closeSession} scored={summaries.all.open ? allSummary : undefined} />}
  {sheet && <SessionSheet key={`${sheet.tableId}:${sheet.number}`} mode={mode} session={sheet} saved={savedTables.data?.tables} live={live} now={Date.now()} handFilter={handFilter} onHandFilter={setHandFilter} onClose={closeSession}
    {...(sheetState?.kind === 'session' && sheetState.fromFind ? { onFoundHands: () => showSheet(withFindHands) } : {})}
    summary={{ ...summaryControls('session'), open: summaries.session.open, filter: summaryOver, scored: summaries.all.open ? allSummary : undefined, tableName }} />}
  </div>;
}

/** The table's status, as only its latest Session (or its row with no Hands yet) shows it. */
function LedgerStatus({ row }: { row: Extract<LedgerRow, { row: 'session' | 'no-hands' }> }) {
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
function RowLink({ mode, row, children }: { mode: TableMode; row: Extract<LedgerRow, { row: 'session' | 'no-hands' }>; children: ReactNode }) {
  const { tableId, label } = row;
  if (row.kind === 'closed') return <HistoryLink fromHere className="ledger-open" mode={mode} tableId={tableId} label={label}>{children}</HistoryLink>;
  return row.kind === 'practice'
    ? <Link className="ledger-open" aria-label={label} to="/practice/$tableId" params={{ tableId }}>{children}</Link>
    : <Link className="ledger-open" aria-label={label} to="/online/$tableId" params={{ tableId }}>{children}</Link>;
}

/**
 * One row of the ledger: a Session, a table with no Hands yet, or a saved table that couldn't be read. A Session's row
 * opens its table like any other; the latest Session of a table also spells out its action, and its Review button opens the
 * Session in the sheet beside the ledger, to review the User's decisions there. An earlier Session's action appears only while its row is pointed at or focused.
 */
function LedgerEntry({ mode, row, retry, opened, onHands }: { mode: TableMode; row: LedgerRow; retry: () => void; opened: boolean; onHands: (session: SessionRef | undefined) => void }) {
  if (row.row === 'unreadable') return <tr className="ledger-row is-unreadable"><th scope="row" colSpan={6}><span className="muted">This saved table couldn’t be read.</span></th><td className="ledger-action"><button type="button" className="text-button" onClick={retry}>Try again</button></td></tr>;
  const { kind, seatCount, name, blinds, ante, action } = row;
  const seated = kind === 'current' && (row.row === 'no-hands' || row.latest);
  const blindsCell = <td className="numeric sessions-blinds">{blinds}{ante ? <span className="ledger-ante"> · ante {ante}</span> : null}</td>;
  const actionText = <><span aria-hidden="true">{action}</span><Icon name="arrow" size={15} /></>;
  const glyph = <SeatGlyph seats={seatCount} viewer={seated && row.live?.stack !== undefined} dim={kind === 'away' || kind === 'closed'} />;
  if (row.row === 'no-hands') return <tr className={`ledger-row is-${kind === 'current' ? 'seated' : kind} is-unplayed`}>
    <th scope="row"><span className="ledger-name">{glyph}<RowLink mode={mode} row={row}><span className="sessions-name">{name}</span></RowLink></span></th>
    {blindsCell}
    <td><LedgerStatus row={row} /></td>
    <td className="sessions-played">No hands yet</td>
    <td className="numeric sessions-number muted">—</td>
    <td className="numeric sessions-number muted">—</td>
    <td className="ledger-action">{actionText}</td>
  </tr>;
  const played = `${row.played.day}, ${row.played.span}`;
  // Review opens the Session in the sheet beside the ledger, and stays lit while it is shown. Clicking it again closes the sheet.
  const hands = <button type="button" className={`ledger-history sessions-hands-button${opened ? ' is-on' : ''}`} aria-expanded={opened} aria-controls={opened ? 'session-sheet' : undefined} aria-label={`Review ${name}, ${row.session}, ${blinds} blinds`}
    onClick={() => onHands(opened ? undefined : { tableId: row.tableId, number: row.number })}><Icon name="chart" size={15} /><span>Review</span></button>;
  // Under the hand filters: "3 / 14", the total quieter; a Session with no matching Hand is dimmed, not hidden.
  const [matching, of] = row.hands.split(' / ');
  return <tr className={`ledger-row is-${seated ? 'seated' : kind}${opened ? ' is-picked' : ''}${row.noMatch ? ' is-no-match' : ''}`}>
    <th scope="row"><span className="ledger-name">{glyph}<RowLink mode={mode} row={row}><span className="sessions-name">{name}</span><span className="sessions-number-label">{row.session}</span></RowLink></span></th>
    {blindsCell}
    <td><LedgerStatus row={row} /></td>
    <td className="sessions-played numeric" title={played}>{row.played.day}<span className="sessions-span">, {row.played.span}</span></td>
    <td className="numeric sessions-number sessions-hands">{matching}{of && <span className="sessions-hands-of"> / {of}</span>}</td>
    <td className="numeric sessions-number sessions-result">{row.result}</td>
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

function PracticeComposer({ id, command, ready, launch }: { id: string; command: Command; ready: boolean; launch: (request: CreateTableRequest) => void }) {
  const [seatCount, setSeatCount] = useState(6), [depth, setDepth] = useState(100);
  const [smallBlind, setSmallBlind] = useState(10), [bigBlind, setBigBlind] = useState(20), [ante, setAnte] = useState(0);
  const [minimumBB, setMinimumBB] = useState(20), [maximumBB, setMaximumBB] = useState(200);
  const [strategy, setStrategy] = useState(defaultPlayingStrategy), [seatChanges, setSeatChanges] = useState(true);
  // Practice is untimed unless the player asks for an Action Time Limit.
  const [timeLimit, setTimeLimit] = useState<ActionTimeLimitSeconds | null>(null);
  const valid = [smallBlind, bigBlind, ante, depth, minimumBB, maximumBB].every(Number.isSafeInteger) && smallBlind > 0 && bigBlind >= smallBlind && ante >= 0 && depth >= minimumBB && minimumBB > 0 && depth <= maximumBB && Number.isSafeInteger(bigBlind * maximumBB);
  const bots = seatCount - 1, others = `You and ${bots} ${bots === 1 ? 'bot' : 'bots'}`;
  const seats = Array.from({ length: seatCount }, (_, i): SeatMark => i === 0 ? 'viewer' : 'taken');
  return <Composer id={id} label="New practice table" seats={seats} felt={`${tableFormat(seatCount)} table: ${others.replace('You', 'you')}`} summary={feltCentre(smallBlind, bigBlind, bigBlind * depth)}>
    <form onSubmit={e => { e.preventDefault(); if (!valid) return; launch({ requestId: crypto.randomUUID(), configuration: { ...defaultConfiguration, seatCount, smallBlind, bigBlind, ante, minimumBuyIn: bigBlind * minimumBB, defaultBuyIn: bigBlind * depth, maximumBuyIn: bigBlind * maximumBB, allowSeatChanges: seatChanges }, bots: Array.from({ length: bots }, (_, i) => ({ name: `Bot ${i + 1}`, playingStrategy: strategy })), ...(timeLimit ? { options: { actionTimeLimitSeconds: timeLimit } } : {}) }); }}>
      <fieldset disabled={command.busy || !ready}>
        <p className="composer-summary"><strong>{tableFormat(seatCount)} Hold’em</strong><span>{others}{timeLimit ? ` · ${timeLimit}s to act` : ''}</span></p>
        <Segmented legend="Table format" name="practice-size" options={sizes} value={seatCount} onChange={setSeatCount} />
        <Segmented legend="Starting stack" name="practice-stack" options={[50, 100, 200].map(n => ({ value: n, label: `${n} BB` }))} value={depth} onChange={setDepth} />
        <BlindsField smallBlind={smallBlind} bigBlind={bigBlind} onChange={(small, big) => { setSmallBlind(small); setBigBlind(big); }} />
        <details className="composer-more"><summary>Customize table & bots<Icon name="chevron" size={15} /></summary><div className="details-content">
          <div className="form-pair"><label>Seats<select value={seatCount} onChange={e => setSeatCount(Number(e.target.value))}>{Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 2}>{i + 2} seats</option>)}</select></label><label>Starting stack · BB<input required type="number" min={minimumBB} max={maximumBB} step="1" value={depth} onChange={e => setDepth(Number(e.target.value))} /></label></div>
          <div className="form-pair"><label>Small blind<input required type="number" min="1" step="1" value={smallBlind} onChange={e => setSmallBlind(Number(e.target.value))} /></label><label>Big blind<input required type="number" min={smallBlind} step="1" value={bigBlind} onChange={e => setBigBlind(Number(e.target.value))} /></label></div>
          <div className="form-pair"><label>Minimum buy-in · BB<input required type="number" min="1" max={depth} step="1" value={minimumBB} onChange={e => setMinimumBB(Number(e.target.value))} /></label><label>Maximum buy-in · BB<input required type="number" min={depth} step="1" value={maximumBB} onChange={e => setMaximumBB(Number(e.target.value))} /></label></div>
          <label>Ante<input required type="number" min="0" step="1" value={ante} onChange={e => setAnte(Number(e.target.value))} /></label>
          <label>Bot playing strategy<StrategySelect value={strategy} onChange={setStrategy} /></label>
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
function OnlineComposer({ id, command, ready, displayName, launch }: { id: string; command: Command; ready: boolean; displayName?: string; launch: (request: CreateTableRequest) => void }) {
  const [setup, setSetup] = useState(defaultOnlineSetup);
  const problem = onlineSetupProblem(setup);
  // The password's own problem shows under it; the form's summary notice covers everything else.
  const passwordProblem = tablePasswordProblem(setup.tablePassword);
  const number = (key: keyof typeof setup) => (e: { target: { value: string } }) => setSetup({ ...setup, [key]: Number(e.target.value) });
  const resize = (seatCount: number) => setSetup({ ...setup, seatCount, bots: Math.min(setup.bots, seatCount - 1) });
  const seats = Array.from({ length: setup.seatCount }, (_, i): SeatMark => i === 0 ? 'viewer' : i <= setup.bots ? 'taken' : 'open');
  const botCount = setup.bots ? ` · ${setup.bots} ${setup.bots === 1 ? 'bot' : 'bots'}` : '';
  return <Composer id={id} label="New online table" seats={seats} felt={`${tableFormat(setup.seatCount)} table with ${setup.seatCount} seats${botCount}`} summary={feltCentre(setup.smallBlind, setup.bigBlind, setup.bigBlind * setup.startingStackBB)}>
    <form onSubmit={e => { e.preventDefault(); const request = onlineCreationRequest(setup, crypto.randomUUID()); if (request) launch(request); }}>
      <fieldset disabled={command.busy || !ready}>
        <p className="composer-summary"><strong>{tableFormat(setup.seatCount)} Hold’em</strong><span>{setup.seatCount} seats{botCount} · {setup.actionTimeLimitSeconds}s to act</span></p>
        <Segmented legend="Table format" name="online-size" options={sizes} value={setup.seatCount} onChange={resize} />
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
          <div className="form-pair"><label>Bots<select value={setup.bots} onChange={number('bots')}>{Array.from({ length: setup.seatCount }, (_, i) => <option key={i} value={i}>{i === 0 ? 'No bots' : i === 1 ? '1 bot' : `${i} bots`}</option>)}</select></label>{setup.bots > 0 && <label>Bot playing strategy<StrategySelect value={setup.botStrategy} onChange={botStrategy => setSetup({ ...setup, botStrategy })} /></label>}</div>
        </div></details>
        {problem && problem !== passwordProblem && <p className="notice-error" role="alert">{problem}</p>}
        <CurrentTableRefusal error={command.error} />
        <button className="primary start-practice" type="submit" disabled={!!problem}>{command.busy ? 'Creating your table…' : 'Create online table'}<Icon name="arrow" size={19} /></button>
        <p className="composer-note"><Icon name="info" size={15} /><span>{displayName ? `You join first as ${displayName} and choose your seat.` : 'You join first and choose your seat.'} You’ll get a link to share.</span></p>
      </fieldset>
    </form>
  </Composer>;
}
