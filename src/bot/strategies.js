import { STATS } from '../game/logic.js';
import { trackHands } from './memory.js';

export const LEVELS = ['rookie', 'pro', 'legend'];
export const isValidLevel = (level) => LEVELS.includes(level);

const otherSeat = (seat) => (seat === 'A' ? 'B' : 'A');

// How good is playing `value` in `stat` against a card drawn from `candidates`?
// A win scores 1, a tie 0.5, a loss 0, averaged over every candidate: a probability-like score.
export function expectedScore(stat, value, candidates) {
  if (candidates.length === 0) return 0.5;
  let total = 0;
  for (const c of candidates) {
    const theirs = c.stats[stat];
    total += value > theirs ? 1 : value === theirs ? 0.5 : 0;
  }
  return total / candidates.length;
}

// Highest score wins; on a tie the larger margin wins; then the earlier stat in STATS order.
function pickBest(options) {
  return options.reduce((best, o) =>
    o.score > best.score || (o.score === best.score && o.margin > best.margin) ? o : best).stat;
}

// The bot's whole interface. It gets ONLY what a human player could know:
//   view    - what viewFor() gives that seat: own top card, card counts, whose turn
//   history - the public list of revealed rounds
//   pool    - the set of cards that exist in this game (public: it's the same famous players)
// It is never given the opponent's hand, so it cannot cheat even by accident.
export function chooseStat({ level, view, history = [], pool, rng = Math.random }) {
  if (!isValidLevel(level)) throw new Error(`Unknown bot level: ${level}`);
  const mine = view.myCard;
  if (!mine) throw new Error('The bot has no card to play');

  // ROOKIE: no thinking at all.
  if (level === 'rookie') return STATS[Math.floor(rng() * STATS.length)];

  const me = view.you;
  const others = pool.filter((c) => c.id !== mine.id);   // the opponent's card is one of the others

  // PRO: pick the stat where my card is strongest *compared with the whole pool*.
  // (A raw 85 in defending beats most cards; an 85 in pace beats far fewer. The raw number alone misleads.)
  if (level === 'pro') {
    return pickBest(STATS.map((stat) => ({
      stat, score: expectedScore(stat, mine.stats[stat], others), margin: 0,
    })));
  }

  // LEGEND: pro + memory. Replay the history to see where revealed cards went.
  const handSize = (view.counts.you + view.counts.opponent) / 2;   // total cards never change
  const hands = trackHands(history, handSize);
  const nextOpp = hands[otherSeat(me)][0];                          // the opponent's next top card

  if (nextOpp != null) {
    // I have seen that exact card before, so I know what it will be: pick the stat that beats it.
    const known = hands.cards.get(nextOpp);
    return pickBest(STATS.map((stat) => {
      const v = mine.stats[stat];
      const t = known.stats[stat];
      return { stat, score: v > t ? 1 : v === t ? 0.5 : 0, margin: v - t };
    }));
  }

  // Unknown card: it can only be one never revealed so far, so rule out everything already seen.
  const unseen = others.filter((c) => !hands.seen.has(c.id));
  return pickBest(STATS.map((stat) => ({
    stat, score: expectedScore(stat, mine.stats[stat], unseen), margin: 0,
  })));
}
