import { useState, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import type { TableMode } from '@poker/contracts';
import { Card } from './cards.js';
import type { HistoryContext } from './table-address.js';
import type { DecisionButton, ListedHand } from './sitting-sheet.js';

/**
 * A link into a table's Table History, at one Hand's replay when given, and at one of its Replay Steps. `context` carries
 * what the address keeps as the viewer moves around Table History; `fromHere`, on the Practice and Online pages, makes this
 * page, with its sheet and filters, the one Table History's back link returns to.
 */
export function HistoryLink({ mode, tableSessionId, handId, step, context, fromHere, className, label, children }: { mode: TableMode; tableSessionId: string; handId?: string; step?: string; context?: HistoryContext; fromHere?: boolean; className?: string; label?: string; children: ReactNode }) {
  const here = useRouterState({ select: state => state.location.pathname + state.location.searchStr });
  const from = fromHere ? here : context?.from;
  const search = { ...(handId ? { hand: handId, ...(step ? { step } : {}) } : {}), ...(context?.hands ? { hands: context.hands } : {}), ...(from ? { from } : {}) };
  return mode === 'online'
    ? <Link className={className} aria-label={label} to="/online/$tableSessionId/history" params={{ tableSessionId }} search={search}>{children}</Link>
    : <Link className={className} aria-label={label} to="/practice/$tableSessionId/history" params={{ tableSessionId }} search={search}>{children}</Link>;
}

/** Where a list's links into Table History lead back to: the page they are on, or the context Table History already keeps. */
export interface RowLinks { readonly mode: TableMode; readonly tableSessionId: string; readonly fromHere?: boolean; readonly context?: HistoryContext }

/**
 * The Hand's cards as the app draws them: the viewer's hole cards ("Watched" in a Watched Hand), a hairline, then the
 * board; cards still to come at the decision pointed at stay face up, dimmed. A board held back until the replay's result
 * step says so.
 */
function HandCards({ row, seen }: { row: ListedHand; seen: number | undefined }) {
  return <span className="sheet-cards">
    {row.holeCards ? <span className="sheet-hole" role="group" aria-label="Your cards">{row.holeCards.map(card => <Card key={card} card={card} small />)}</span> : <span className="sheet-watched">Watched</span>}
    {!row.board ? <span className="sheet-no-board">Board at the result step</span>
      : row.board.length
        ? <span className="sheet-board" role="group" aria-label="Final board">{row.board.map((card, index) => <span key={card} className={`sheet-board-card${seen !== undefined && index >= seen ? ' is-to-come' : ''}`}><Card card={card} small /></span>)}</span>
        : <span className="sheet-no-board">No flop</span>}
  </span>;
}

/** Every decision as a line of text, each a link into the Replay of its Hand at that decision. Pointing at one shows what was still to come. */
function Decisions({ row, links, focus }: { row: ListedHand; links: RowLinks; focus: (decision: DecisionButton | undefined) => void }) {
  if (!row.decisions.length) return row.noDecision ? <span className="sheet-no-decision">{row.noDecision}</span> : null;
  return <ol className="sheet-decisions" aria-label="Your decisions">{row.decisions.map(decision => <li key={decision.key} onPointerEnter={() => focus(decision)} onPointerLeave={() => focus(undefined)} onFocus={() => focus(decision)} onBlur={() => focus(undefined)}>
    <HistoryLink {...links} className={`sheet-decision${decision.dimmed ? ' is-dimmed' : ''}`} handId={row.handId} step={decision.step} label={`${row.label}, ${decision.streetName}: ${decision.action}${decision.scoreLabel ? `, ${decision.scoreLabel}` : ''}. Open the Replay at this decision`}>
      <abbr title={decision.title}>{decision.street}</abbr> {decision.action}{decision.score !== undefined && <span className="numeric sheet-decision-score" aria-hidden="true">{decision.score}</span>}
    </HistoryLink>
  </li>)}</ol>;
}

/**
 * One Hand of a list of Hands, the same in a Sitting's sheet, Find hands and Table History: its number, when it completed
 * and the viewer's Position; their cards and decisions; the result. Its number opens the Replay of the Hand, and the whole
 * row is the link's target. Table History adds its Won by cell (`wonBy`), marks a Watched Hand, and opens the Hand in place
 * (`open`), where the Hand's number closes it again.
 */
export function HandRowView({ row, links, wonBy, watched = false, open = false }: { row: ListedHand; links: RowLinks; wonBy?: ReactNode; watched?: boolean; open?: boolean }) {
  const [seen, setSeen] = useState<number>();
  return <tr className={`sheet-hand${watched ? ' is-watched' : ''}${open ? ' is-open' : ''}`} aria-current={open ? 'true' : undefined}>
    <th scope="row"><span className="sheet-hand-id">
      <HistoryLink {...links} className="sheet-hand-open" handId={open ? undefined : row.handId} label={open ? `${row.label}, close its replay` : undefined}>{row.label}</HistoryLink>
      <span className="numeric">{row.time}{row.position ? ` · ${row.position}` : ''}</span>
    </span></th>
    <td><HandCards row={row} seen={seen} /><Decisions row={row} links={links} focus={decision => setSeen(decision?.boardSeen)} /></td>
    {wonBy !== undefined && <td className="sheet-won-by">{wonBy}</td>}
    <td className="numeric sheet-result">{row.result ?? <span className="muted">—</span>}</td>
  </tr>;
}
