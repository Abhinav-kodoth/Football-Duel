// What ONE player is allowed to see of the game state.
// The server must only ever send this to clients, never the raw state.
export function viewFor(state, seat) {
  const opponent = seat === 'A' ? 'B' : 'A';
  return {
    you: seat,
    turn: state.turn,
    round: state.round,
    maxRounds: state.maxRounds,
    myCard: state.hands[seat][0] ?? null, // only my own top card
    counts: {
      you: state.hands[seat].length,
      opponent: state.hands[opponent].length, // a number, never the cards
    },
  };
}
