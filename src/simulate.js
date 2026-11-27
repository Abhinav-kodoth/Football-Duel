import { createGame, playRound, getWinner, STATS } from './game/logic.js';
import { loadCards } from './data/loadCards.js';

const cards = loadCards();
let state = createGame(cards, 5);

while (!getWinner(state)) {
  const stat = STATS[Math.floor(Math.random() * STATS.length)];
  const { state: next, result } = playRound(state, stat);
  console.log(
    `R${result.round} ${result.attacker} picks ${stat}: ` +
    `${result.cards.A.name} (${result.values.A}) vs ${result.cards.B.name} (${result.values.B}) → ${result.winner ?? 'tie'}`
  );
  state = next;
}

console.log('Result:', getWinner(state));
console.log('Cards left → A:', state.hands.A.length, 'B:', state.hands.B.length);