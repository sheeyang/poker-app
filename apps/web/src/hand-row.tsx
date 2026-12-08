import { useState, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import type { TableMode } from '@poker/contracts';
import type { Card as CardCode } from '@poker/contracts';
import { Card } from './cards.js';
import type { HistoryContext } from './table-address.js';
import type { HandRow as ReviewHand } from './sitting-sheet.js';
import type { HandRow as TableHand } from './table-history.js';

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
 * One Hand of the User's review, in a Sitting's sheet and Find hands: its number, time and their Position; their cards
 * beside the board, then each of their decisions on its own line (the street, the action, the pot it faced and its
 * Decision Score once a finished summary covers it); their result. Pointing at or focusing a decision dims the board cards
 * still to come at it. Its number opens the Replay of the Hand, and the whole row is the link's target; each decision
 * opens it at that decision. It has no winners: that is Table History's row.
 */
export function ReviewRow({ row, links }: { row: ReviewHand; links: RowLinks }) {
  const [seen, setSeen] = useState<number>();
  return <tr className="sheet-hand sheet-review-hand">
    <th scope="row"><span className="sheet-hand-id">
      <HistoryLink {...links} className="sheet-hand-open" handId={row.handId}>{row.label}</HistoryLink>
      <span className="numeric">{row.time} · {row.position}</span>
    </span></th>
    <td>
      <HandCards holeCards={row.holeCards} board={row.board} seen={seen} />
      {row.decisions.length === 0 ? <span className="sheet-no-decision">{row.noDecision}</span>
        : <ol className="sheet-review-decisions" aria-label="Your decisions">{row.decisions.map(decision => <li key={decision.key}
          onPointerEnter={() => setSeen(decision.boardSeen)} onPointerLeave={() => setSeen(undefined)} onFocus={() => setSeen(decision.boardSeen)} onBlur={() => setSeen(undefined)}>
          <HistoryLink {...links} className={`sheet-review-decision${decision.dimmed ? ' is-dimmed' : ''}`} handId={row.handId} step={decision.step}
            label={`${row.label}, ${decision.street}: ${decision.action}, facing ${decision.pot}${decision.scoreLabel ? `, ${decision.scoreLabel}` : ''}. Open the Replay at this decision`}>
            <span className="sheet-review-street">{decision.street}</span>
            <span className="sheet-review-action">{decision.action}</span>
            <span className="sheet-review-pot numeric">{decision.pot}</span>
            <span className={`sheet-review-score numeric${decision.score === undefined ? ' is-unscored' : ''}`}>{decision.score ?? '—'}</span>
          </HistoryLink>
        </li>)}</ol>}
    </td>
    <td className="numeric sheet-result">{row.result}</td>
  </tr>;
}

/** The review's column heads over its decisions, aligned with each decision's line. */
export function ReviewHead() {
  return <span className="sheet-review-head"><span>Your decisions</span><span>Pot faced</span><span>Score</span></span>;
}

/**
 * The viewer's cards ("Watched" in a Watched Hand), a hairline, then the board; a board held back until the replay's
 * result step says so. With `seen`, the board cards after the first `seen` were still to come and are dimmed.
 */
function HandCards({ holeCards, board, seen }: { holeCards: readonly CardCode[] | undefined; board: readonly CardCode[] | undefined; seen?: number | undefined }) {
  return <span className="sheet-cards">
    {holeCards ? <span className="sheet-hole" role="group" aria-label="Your cards">{holeCards.map(card => <Card key={card} card={card} small />)}</span> : <span className="sheet-watched">Watched</span>}
    {!board ? <span className="sheet-no-board">Board at the result step</span>
      : board.length
        ? <span className="sheet-board" role="group" aria-label="Final board">{board.map((card, index) => <span key={card} className={`sheet-board-card${seen !== undefined && index >= seen ? ' is-to-come' : ''}`}><Card card={card} small /></span>)}</span>
        : <span className="sheet-no-board">No flop</span>}
  </span>;
}

/**
 * One Hand of Table History, which tells what happened at the table: its number, when it completed and the viewer's
 * Position; their cards beside the board; who won (`wonBy`); their result. Its number opens the Hand's replay in place,
 * under the row (`open`), and closes it again. A Watched Hand is marked and muted by colour.
 */
export function TableHandRow({ row, links, wonBy, open }: { row: TableHand; links: RowLinks; wonBy: ReactNode; open: boolean }) {
  return <tr className={`sheet-hand${row.dealtIn ? '' : ' is-watched'}${open ? ' is-open' : ''}`} aria-current={open ? 'true' : undefined}>
    <th scope="row"><span className="sheet-hand-id">
      <HistoryLink {...links} className="sheet-hand-open" handId={open ? undefined : row.handId} label={open ? `${row.label}, close its replay` : undefined}>{row.label}</HistoryLink>
      <span className="numeric">{row.time}{row.position ? ` · ${row.position}` : ''}</span>
    </span></th>
    <td><HandCards holeCards={row.holeCards} board={row.board} /></td>
    <td className="sheet-won-by">{wonBy}</td>
    <td className="numeric sheet-result">{row.result ?? <span className="muted">—</span>}</td>
  </tr>;
}
