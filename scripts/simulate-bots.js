// Plays bots against each other on the real card data, to measure whether the levels really differ.
//   node scripts/simulate-bots.js            (3000 games per pairing)
//   node scripts/simulate-bots.js 10000      (more games = smaller error bars)
import { createGame, playRound, getWinner } from '../src/game/logic.js';
import { viewFor } from '../src/game/view.js';
import { chooseStat, LEVELS } from '../src/bot/strategies.js';
import { loadCards } from '../src/data/loadCards.js';

const GAMES = Number(process.argv[2] ?? 3000);
const pool = loadCards();

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One full game. levels = { A: 'pro', B: 'rookie' }. Returns 'A' | 'B' | 'draw'.
// Note what each bot is handed: ITS OWN view + the public history + the pool. Nothing else.
function playGame(levels, rng) {
  let state = createGame(pool, 5, rng, 10);
  const history = [];
  while (!getWinner(state)) {
    const seat = state.turn;
    const stat = chooseStat({ level: levels[seat], view: viewFor(state, seat), history, pool, rng });
    const { state: next, result } = playRound(state, stat);
    history.push(result);
    state = next;
  }
  return getWinner(state);
}

// level X vs level Y, half the games with X in seat A, half in seat B (cancels the first-move advantage)
function match(x, y, seedBase) {
  let w = 0, d = 0, l = 0;
  for (let g = 0; g < GAMES; g++) {
    const rng = mulberry32(seedBase + g);
    const xIsA = g % 2 === 0;
    const winner = playGame(xIsA ? { A: x, B: y } : { A: y, B: x }, rng);
    if (winner === 'draw') d++;
    else if ((winner === 'A') === xIsA) w++;
    else l++;
  }
  return { w, d, l };
}

console.log(`${GAMES} games per pairing, 5 cards each, 10 rounds, 500-card pool\n`);
console.log('row level vs column level:  wins / draws / losses   (score = wins + half the draws)\n');
console.log(['', ...LEVELS].map((s) => s.padEnd(26)).join(''));
LEVELS.forEach((x, i) => {
  const cells = LEVELS.map((y, j) => {
    if (x === y) return '-'.padEnd(26);
    const { w, d, l } = match(x, y, 1000 * (i * 3 + j) + 1);
    const score = ((w + d / 2) / GAMES * 100).toFixed(1);
    return `${w}/${d}/${l}  (${score}%)`.padEnd(26);
  });
  console.log([x.padEnd(26), ...cells].join(''));
});
