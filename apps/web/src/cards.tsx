const suits: Record<string, { symbol: string; name: string }> = { s: { symbol: '♠', name: 'spades' }, h: { symbol: '♥', name: 'hearts' }, d: { symbol: '♦', name: 'diamonds' }, c: { symbol: '♣', name: 'clubs' } };

const cardParts = (card: string) => {
  const suit = suits[card.slice(-1).toLowerCase()], rank = card.slice(0, -1).replace('T', '10');
  return { rank, symbol: suit?.symbol, red: suit && ['♥', '♦'].includes(suit.symbol) ? 'red-suit' : '', label: `${rank} of ${suit?.name ?? card}` };
};

/** A card on one line of text, its rank beside its suit, so a whole board fits in a row of Table History's list. */
export function FlatCard({ card }: { card: string }) {
  const { rank, symbol, red, label } = cardParts(card);
  return <span className={`flat-card ${red}`} role="img" aria-label={label}>{rank}<span>{symbol}</span></span>;
}

/**
 * A playing card; face down without `card`. `faces`: the card has a front and a back, so the table's motion can turn
 * it over (a face-down one has only its back until the view reveals it). `attrs`: anchors for that motion.
 */
export function Card({ card, small = false, faces = false, attrs }: { card?: string; small?: boolean; faces?: boolean; attrs?: Record<`data-${string}`, string> }) {
  const { rank, symbol, red, label } = card ? cardParts(card) : { rank: undefined, symbol: undefined, red: '', label: 'Face-down card' };
  const front = card && <><span className="card-index">{rank}</span><span className="card-suit">{symbol}</span><span className="card-index card-index-bottom" aria-hidden="true">{rank}</span></>;
  if (faces) return <span className={`playing-card two-faced ${small ? 'card-small' : ''} ${red}`} role="img" aria-label={label} {...attrs}>
    {card ? <><span className="card-face">{front}</span><span className="card-back-face is-under" /></> : <span className="card-back-face" />}
  </span>;
  return <span className={`playing-card ${small ? 'card-small' : ''} ${card ? '' : 'card-back'} ${red}`} role="img" aria-label={label} {...attrs}>{front}</span>;
}
