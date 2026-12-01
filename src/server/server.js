import { loadCards } from '../data/loadCards.js';
import { createServer } from './app.js';

const port = process.env.PORT || 3000;
// How long (ms) a dropped player has to come back before the game is abandoned
const graceMs = process.env.GRACE_MS ? Number(process.env.GRACE_MS) : undefined;

const { httpServer } = createServer({ cards: loadCards(), perPlayer: 5, maxRounds: 10, graceMs });

httpServer.listen(port, () => console.log(`Football Duel running at http://localhost:${port}`));
