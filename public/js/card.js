// Pure helpers for the card UI. No DOM in here, so they can be unit-tested in Node.

export const STAT_META = [
  { key: 'pace',      short: 'PAC', label: 'Pace' },
  { key: 'shooting',  short: 'SHO', label: 'Shooting' },
  { key: 'passing',   short: 'PAS', label: 'Passing' },
  { key: 'dribbling', short: 'DRI', label: 'Dribbling' },
  { key: 'defending', short: 'DEF', label: 'Defending' },
  { key: 'physical',  short: 'PHY', label: 'Physical' },
];

export const statLabel = (key) => STAT_META.find((s) => s.key === key)?.label ?? key;

// Rarity is cosmetic and derived from the rating. With our 79-91 range this gives roughly
// 3% legend, 8% elite, 23% rare and 66% common cards.
export function tierOf(overall) {
  if (overall >= 89) return 'legend';
  if (overall >= 86) return 'elite';
  if (overall >= 83) return 'rare';
  return 'common';
}

// Two letters for the avatar: first+last word of a name, or first two letters of a single word.
export function initials(name) {
  const words = String(name ?? '').split(/[\s-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

// What a round meant for ME. result.winner is a seat ('A' | 'B' | null for a tie).
export function outcomeFor(result, me) {
  const opp = me === 'A' ? 'B' : 'A';
  const kind = result.winner === null ? 'tie' : result.winner === me ? 'win' : 'lose';
  return { kind, stat: result.stat, mine: result.values[me], theirs: result.values[opp] };
}

export const opposite = (kind) => (kind === 'win' ? 'lose' : kind === 'lose' ? 'win' : 'tie');

const VERDICT_TEXT = {
  win: 'You win the card!',
  lose: 'You lose the card',
  tie: 'Tie: nobody gains a card',
};
export const verdictText = (kind) => VERDICT_TEXT[kind];

export function describeRound(result, me) {
  const o = outcomeFor(result, me);
  return `R${result.round} · ${statLabel(o.stat)} ${o.mine} vs ${o.theirs} → ${VERDICT_TEXT[o.kind]}`;
}

// The single rule for "may I tap a stat on my card right now?".
// The server enforces the same rule; this only decides what the page offers.
export function canPick({ mode, view, online, oppAway, busy }) {
  return mode === 'turn' && !!view && view.turn === view.you && online && !oppAway && !busy;
}

// How the opponent is labelled on screen when it is a bot
const BOT_NAMES = { rookie: 'Rookie Bot', pro: 'Pro Bot', legend: 'Legend Bot' };
export const botName = (level) => BOT_NAMES[level] ?? 'Bot';
