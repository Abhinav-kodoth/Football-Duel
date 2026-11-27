export const STATS = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical'];

const other = (p) => (p === 'A' ? 'B' : 'A');


export function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createGame(cards, perPlayer, rng = Math.random, maxRounds = 10) {
  if (cards.length < perPlayer * 2) throw new Error('Not enough cards to deal');
  const dealt = shuffle(cards, rng).slice(0, perPlayer * 2);
  return {
    hands: { A: dealt.slice(0, perPlayer), B: dealt.slice(perPlayer) },
    turn: 'A', // whose turn it is to pick a stat
    round: 0,
    maxRounds,
  };
}

// Returns 'A' | 'B' | 'draw' | null (null = game still running)
export function getWinner(state) {
  if (state.hands.A.length === 0) return 'B';
  if (state.hands.B.length === 0) return 'A';
  if (state.maxRounds && state.round >= state.maxRounds) {
    const a = state.hands.A.length;
    const b = state.hands.B.length;
    return a > b ? 'A' : b > a ? 'B' : 'draw';
  }
  return null;
}

// Returns { state, result } without mutating the old state.
export function playRound(state, stat) {
  if (!STATS.includes(stat)) throw new Error(`Unknown stat: ${stat}`);
  if (getWinner(state)) throw new Error('Game is already over');

  const attacker = state.turn;
  const defender = other(attacker);
  const [aCard, ...aRest] = state.hands[attacker];
  const [dCard, ...dRest] = state.hands[defender];
  const aVal = aCard.stats[stat];
  const dVal = dCard.stats[stat];

  let hands, turn, winner;

  if (aVal > dVal) {
    winner = attacker;
    hands = { [attacker]: [...aRest, aCard, dCard], [defender]: dRest };
    turn = attacker;
  } else if (dVal > aVal) {
    winner = defender;
    hands = { [defender]: [...dRest, dCard, aCard], [attacker]: aRest };
    turn = defender;
  } else {
    // Tie: each card goes to the bottom of its owner's deck, turn passes
    winner = null;
    hands = { [attacker]: [...aRest, aCard], [defender]: [...dRest, dCard] };
    turn = defender;
  }

  return {
    state: { ...state, hands, turn, round: state.round + 1 },
    result: {
      round: state.round + 1,
      attacker,
      stat,
      cards: { [attacker]: aCard, [defender]: dCard },
      values: { [attacker]: aVal, [defender]: dVal },
      winner, // 'A' | 'B' | null (tie)
    },
  };
}