import { randomUUID } from 'node:crypto';

// A session token is the player's identity. It is a secret: whoever holds it can act as that player.
const FORMAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const newToken = () => randomUUID(); // 122 random bits, unguessable
export const isValidToken = (t) => typeof t === 'string' && FORMAT.test(t);
