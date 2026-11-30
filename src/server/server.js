import { loadCards } from '../data/loadCards.js';
import { createServer } from './app.js';

const port = process.env.PORT || 3000;
const { httpServer } = createServer({ cards: loadCards(), perPlayer: 5, maxRounds: 10 });

httpServer.listen(port, () => console.log(`Football Duel running at http://localhost:${port}`));
