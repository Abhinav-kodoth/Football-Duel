// What can a player work out about BOTH hands, using only public information?
//
// Every round, both top cards are revealed to both players. A hand is a queue: the top card is
// played and the winner puts the cards on the bottom of their queue. So if we replay the public
// history, we can follow where every revealed card went. Cards nobody has seen yet stay `null`.
//
// This is the same bookkeeping a careful human does ("he won that card off me, so it's at the
// bottom of his pile"), just done perfectly.

export function trackHands(history, handSize) {
  const queue = { A: Array(handSize).fill(null), B: Array(handSize).fill(null) }; // null = never seen
  const cards = new Map();   // id -> card, for every card that has been revealed
  const seen = new Set();    // ids of every card revealed so far

  for (const round of history) {
    const a = round.cards.A;
    const b = round.cards.B;
    cards.set(a.id, a);
    cards.set(b.id, b);
    seen.add(a.id);
    seen.add(b.id);

    queue.A.shift();         // both top cards leave their hands...
    queue.B.shift();
    if (round.winner === 'A') queue.A.push(a.id, b.id);        // ...the winner keeps both, own card first
    else if (round.winner === 'B') queue.B.push(b.id, a.id);
    else { queue.A.push(a.id); queue.B.push(b.id); }           // tie: each card goes back to its owner
  }
  return { A: queue.A, B: queue.B, cards, seen };
}
