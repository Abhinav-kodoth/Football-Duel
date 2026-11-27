import fs from 'node:fs';
import { STATS } from '../game/logic.js';

export function validateCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0) throw new Error('No cards');
  const ids = new Set();
  for (const c of cards) {
    if (c.id == null || !c.name) throw new Error(`Card missing id or name: ${JSON.stringify(c)}`);
    if (ids.has(c.id)) throw new Error(`Duplicate card id: ${c.id}`);
    ids.add(c.id);
    for (const s of STATS) {
      const v = c.stats?.[s];
      if (!Number.isInteger(v) || v < 1 || v > 99) {
        throw new Error(`Card ${c.name}: bad ${s} value (${v})`);
      }
    }
  }
  return cards;
}

export function loadCards(file = new URL('./cards.json', import.meta.url)) {
  return validateCards(JSON.parse(fs.readFileSync(file, 'utf8')));
}