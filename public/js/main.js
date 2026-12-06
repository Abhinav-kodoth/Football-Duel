import { STAT_META, tierOf, initials, outcomeFor, opposite, describeRound, verdictText, canPick, botName } from './card.js';

// ======================================================================
// Identity: a token kept in sessionStorage (survives a refresh of this tab).
// `auth` is a function so the token is re-read on every (re)connect.
// `io` is the global from /socket.io/socket.io.js
// ======================================================================
const loadToken = () => { try { return sessionStorage.getItem('token') || undefined; } catch { return undefined; } };
const saveToken = (t) => { try { sessionStorage.setItem('token', t); } catch { /* storage blocked */ } };
const socket = io({ auth: (cb) => cb({ token: loadToken() }) });

// ======================================================================
// Everything this page remembers
// ======================================================================
let mode = 'lobby';   // lobby | waiting | turn | reveal | over | ended
let view = null;      // the server's latest view for me (only what I may see)
let pending = null;   // the next view, applied when I press Continue
let online = false;   // is my socket connected right now?
let oppAway = false;  // is my opponent disconnected?
let awayMs = 0;       // how long the server waits for them
let busy = false;     // I tapped a stat and am waiting for the result
let rematch = { you: false, opponent: false };  // who has asked to play again
let oppLeft = false;  // my opponent has left the room for good
let vsBot = null;     // 'rookie' | 'pro' | 'legend' when playing the bot, else null
let loggedRound = 0;  // avoids logging the same round twice after a reconnect

let revealTimer = null;   // the short delay between "flip starts" and "verdict shown"
let settle = null;        // what to do when that delay ends

// ======================================================================
// Small helpers
// ======================================================================
const $ = (id) => document.getElementById(id);
const send = (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
const showError = (msg) => { $('error').textContent = msg || ''; };
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;   // textContent, never innerHTML: names are data, not markup
  if (cls) e.className = cls;
  return e;
};
const button = (label, onClick, cls) => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};
const setStatus = (text, kind = '') => {
  const s = $('status');
  s.textContent = text;
  s.className = `status ${kind}`.trim();
};

// Remember whether this is a bot game (the server tells us in every view) and label the opponent
function noteView(v) {
  vsBot = v?.vsBot ?? null;
  const name = vsBot ? botName(vsBot) : 'Opponent';
  $('oppName').textContent = name;
  $('oppSlotLabel').textContent = name;
}

// Rebuild the round log from the server's history (so a refresh does not lose it)
function rebuildLog(history, me) {
  $('log').replaceChildren();
  for (const result of history) $('log').prepend(el('li', describeRound(result, me)));
  loggedRound = history.length ? history[history.length - 1].round : 0;
}

// ======================================================================
// Building cards
// ======================================================================

// One football card. Stat tiles are buttons but start disabled; drawControls() enables them
// on my card when it is my turn.
function buildCard(card) {
  const art = el('article', null, `fc tier-${tierOf(card.overall)}`);

  const rating = el('div', null, 'fc-rating');
  rating.append(el('span', card.overall, 'ovr'), el('span', card.position ?? '', 'pos'));
  const top = el('div', null, 'fc-top');
  top.append(rating, el('div', initials(card.name), 'fc-avatar'));

  const sub = el('p', null, 'fc-sub');
  if (card.club) sub.append(el('span', card.club));
  if (card.nationality) sub.append(el('span', card.nationality));

  const grid = el('div', null, 'fc-stats');
  for (const { key, short, label } of STAT_META) {
    const tile = el('button', null, 'stat');
    tile.type = 'button';
    tile.disabled = true;
    tile.dataset.stat = key;
    tile.setAttribute('aria-label', `${label} ${card.stats[key]}`);
    tile.append(el('span', card.stats[key], 'v'), el('span', short, 'k'));
    grid.append(tile);
  }

  art.append(top, el('h3', card.name, 'fc-name'), sub, grid);
  return art;
}

// A card slot. The back face is what you see before a card is revealed.
// With card = null the front stays empty: a hidden card has NO data in the page at all.
function makeFlip(card, { flipped = false, instant = false } = {}) {
  const flip = el('div', null, 'flip');
  const inner = el('div', null, 'flip-inner');
  const back = el('div', null, 'face back');
  back.append(el('div', '?', 'back-art'));
  const front = el('div', null, 'face front');
  if (card) front.append(buildCard(card));
  inner.append(back, front);
  flip.append(inner);
  if (instant) flip.classList.add('instant');
  if (flipped) flip.classList.add('flipped');
  return flip;
}

// Colour a revealed card (and the stat that was compared) as winner / loser / tie
function applyVerdict(flip, kind, stat) {
  const card = flip.querySelector('.fc');
  if (!card) return;
  card.classList.add(kind);
  card.querySelector(`.stat[data-stat="${stat}"]`)?.classList.add('picked');
}

// ======================================================================
// Drawing the screen: everything is a function of the state above
// ======================================================================
function drawScore(v, roundNumber) {
  $('youCount').textContent = v.counts.you;
  $('oppCount').textContent = v.counts.opponent;
  $('roundLabel').textContent = `Round ${roundNumber}/${v.maxRounds}`;
}

// The share panel (link + QR) is only useful while waiting for an opponent
function drawShare() {
  const code = $('roomCode').textContent;
  $('share').hidden = mode !== 'waiting';
  if (mode !== 'waiting' || !code) return;
  $('link').value = `${location.origin}/?join=${code}`;
  const qr = $('qr');
  if (qr.dataset.code !== code) {        // only reload the image when the room changes
    qr.src = `/qr/${code}.svg`;
    qr.dataset.code = code;
  }
}

// Buttons, tappable stats and the banner, from (mode, view, online, oppAway, busy)
function drawControls() {
  const box = $('controls');
  box.replaceChildren();
  if (mode === 'reveal') box.append(button('Continue', onContinue, 'primary'));
  if (mode === 'over') {
    if (!oppLeft) {
      const again = button(rematch.you ? 'Waiting for opponent…' : 'Play again', requestRematch, 'primary');
      again.disabled = rematch.you;
      box.append(again);
    }
    box.append(button('Back to lobby', leaveRoom, oppLeft ? 'primary' : 'ghost'));
  }
  if (mode === 'ended') box.append(button('Back to lobby', leaveRoom, 'primary'));

  const pickable = canPick({ mode, view, online, oppAway, busy });
  const mine = $('mine');
  mine.classList.toggle('pickable', pickable);
  mine.querySelectorAll('.stat').forEach((tile) => { tile.disabled = !pickable; });

  drawShare();

  $('banner').textContent = bannerText();
}

function bannerText() {
  if (!online) return 'Connection lost. Reconnecting…';
  if (mode === 'over' && oppLeft) return 'Your opponent left the room.';
  if (oppAway && (mode === 'turn' || mode === 'reveal' || mode === 'over')) {
    return `Opponent disconnected. Waiting up to ${Math.round(awayMs / 1000)}s for them to return…`;
  }
  if (mode === 'over' && rematch.opponent && !rematch.you) return 'Your opponent wants a rematch!';
  if (mode === 'over' && rematch.you && !rematch.opponent) return 'Rematch requested. Waiting for your opponent…';
  return '';
}

function showEmptyTable() {
  $('mine').replaceChildren(makeFlip(null));
  $('theirs').replaceChildren(makeFlip(null));
}

function renderTurn() {
  cancelReveal();
  mode = 'turn';
  busy = false;
  const myTurn = view.turn === view.you;
  drawScore(view, view.round + 1);
  const waiting = vsBot ? `${botName(vsBot)} is thinking…` : 'Opponent is choosing a stat…';
  setStatus(myTurn ? 'Your turn: tap a stat on your card' : waiting, myTurn ? 'go' : '');
  $('mine').replaceChildren(makeFlip(view.myCard, { flipped: true, instant: true }));
  $('theirs').replaceChildren(makeFlip(null)); // face-down: nothing inside to find
  drawControls();
}

// ---- the reveal after a round (also restores the screen after a reconnect) ----
function cancelReveal() { clearTimeout(revealTimer); revealTimer = null; settle = null; }
function settleNow() {
  if (!settle) return;
  const run = settle;
  cancelReveal();
  run();
}

function showReveal(result, winner, next, { animate = true } = {}) {
  cancelReveal();
  const me = next.you;
  const opp = me === 'A' ? 'B' : 'A';
  const mine = outcomeFor(result, me).kind;
  noteView(next);

  busy = false;
  pending = next;
  mode = winner !== null ? 'over' : 'reveal';

  const myFlip = makeFlip(result.cards[me], { flipped: true, instant: true });
  const theirFlip = makeFlip(result.cards[opp], { flipped: !animate, instant: !animate });
  $('mine').replaceChildren(myFlip);
  $('theirs').replaceChildren(theirFlip);

  if (animate) {
    void theirFlip.offsetWidth;                    // let the browser draw the face-down state first
    theirFlip.classList.add('flipped');            // ...then the CSS transition turns the card over
    setStatus('Revealing…');
  }

  // Things that would spoil the flip (verdict colours, new card counts) wait for it to finish
  const finish = () => {
    applyVerdict(myFlip, mine, result.stat);
    applyVerdict(theirFlip, opposite(mine), result.stat);
    drawScore(next, result.round);
    if (winner !== null) {
      setStatus(
        winner === 'draw' ? 'Game over: draw' : winner === me ? 'Game over: you win! 🏆' : 'Game over: you lose',
        winner === 'draw' ? 'tie' : winner === me ? 'win' : 'lose',
      );
    } else {
      setStatus(verdictText(mine), mine);
    }
  };

  if (result.round !== loggedRound) {
    $('log').prepend(el('li', describeRound(result, me)));
    loggedRound = result.round;
  }

  drawControls();
  if (animate) {
    settle = finish;
    revealTimer = setTimeout(settleNow, 750);
  } else {
    finish();
  }
}

function onContinue() {
  view = pending;
  renderTurn();
  socket.emit('ready');          // "I have read the result": in a bot game, this lets the bot move
}

function showLobby() {
  cancelReveal();
  mode = 'lobby'; view = null; pending = null; oppAway = false; oppLeft = false; busy = false; loggedRound = 0;
  noteView(null);
  rematch = { you: false, opponent: false };
  $('lobby').hidden = false;
  $('game').hidden = true;
  $('log').replaceChildren();
  $('banner').textContent = '';
  showError();
}

function enterGame(code) {
  $('lobby').hidden = true;
  $('game').hidden = false;
  $('invite').hidden = true;
  $('roomCode').textContent = code;
}

function showWaiting() {
  cancelReveal();
  mode = 'waiting';
  $('roundLabel').textContent = '';
  $('youCount').textContent = '–';
  $('oppCount').textContent = '–';
  setStatus('Waiting for an opponent…');
  showEmptyTable();
  drawControls();
}

async function requestRematch() {
  showError();
  const res = await send('request_rematch');
  if (!res.ok) showError(res.error);     // on success, rematch_status / game_started arrive
}

async function leaveRoom() {
  await send('leave_room');
  showLobby();
}

// ======================================================================
// Things I do
// ======================================================================
$('create').onclick = async () => {
  showError();
  const res = await send('create_room');
  if (!res.ok) return showError(res.error);
  enterGame(res.code);
  showWaiting();
};

// Solo play: one button per difficulty
document.querySelectorAll('.level-row button').forEach((b) => {
  b.onclick = async () => {
    showError();
    const res = await send('create_bot_room', { level: b.dataset.level });
    if (!res.ok) return showError(res.error);
    enterGame(res.code);          // game_started has already arrived and drawn the first round
  };
});

const joinRoom = async () => {
  showError();
  const res = await send('join_room', { code: $('code').value });
  if (!res.ok) return showError(res.error);
  enterGame(res.code);
};
$('join').onclick = joinRoom;
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
$('code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase(); });

$('leave').onclick = leaveRoom;

$('copy').onclick = async () => {
  const input = $('link');
  try {
    await navigator.clipboard.writeText(input.value);   // only exists on https or localhost
  } catch {
    input.select();                                     // fallback: select it so Ctrl+C works
    document.execCommand('copy');
  }
  $('copy').textContent = 'Copied!';
  setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1500);
};

// Tapping a stat on MY card plays it. One listener on the slot handles all six tiles.
$('mine').addEventListener('click', async (e) => {
  const tile = e.target.closest('button.stat');
  if (!tile || tile.disabled) return;
  showError();
  busy = true;                     // blocks a second tap while the first is in flight
  tile.classList.add('picked');
  drawControls();
  const res = await send('play_stat', { stat: tile.dataset.stat });
  if (!res.ok) {                   // on success, round_result arrives and takes over
    busy = false;
    tile.classList.remove('picked');
    showError(res.error);
    drawControls();
  }
});

// Opened via a share link like /?join=K7QF ? Pre-fill the code, but let the player press Join.
const invited = (new URLSearchParams(location.search).get('join') || '').toUpperCase();
if (/^[A-Z2-9]{4}$/.test(invited)) {
  $('code').value = invited;
  $('invite').textContent = `You were invited to room ${invited}. Press Join to start.`;
  $('invite').hidden = false;
}
if (location.search) history.replaceState(null, '', location.pathname); // so a refresh doesn't redo this

// ======================================================================
// Things the server tells me
// ======================================================================
socket.on('session', ({ token }) => saveToken(token));

socket.on('connect', () => { online = true; drawControls(); });
socket.on('disconnect', () => { online = false; if (mode !== 'lobby') drawControls(); });

// Sent after EVERY connect (first visit, refresh, or automatic reconnect).
// The server says where I stand and the page syncs to it. null = "you are in no room".
socket.on('resume', (d) => {
  if (!d) { if (mode !== 'lobby') showLobby(); return; }
  enterGame(d.code);
  awayMs = d.graceMs;
  oppAway = d.status !== 'waiting' && !d.opponentConnected;
  oppLeft = false;
  rematch = d.rematch ?? { you: false, opponent: false };
  if (d.view) noteView(d.view);
  rebuildLog(d.history ?? [], d.seat);
  if (d.status === 'waiting') {
    showWaiting();
  } else if (d.last) {
    view = d.view;
    showReveal(d.last.result, d.last.winner, d.view, { animate: false });
  } else {
    view = d.view;
    renderTurn();
  }
});

socket.on('game_started', (v) => {
  view = v;
  noteView(v);
  oppAway = false;
  oppLeft = false;
  rematch = { you: false, opponent: false };
  loggedRound = 0;
  $('log').replaceChildren();            // a new game starts with an empty log
  renderTurn();
});

socket.on('rematch_status', (r) => { rematch = r; drawControls(); });

// The server deleted my room because nobody did anything for a long time
socket.on('room_expired', () => {
  showLobby();
  showError('That room was closed because it was inactive for too long.');
});

socket.on('round_result', ({ result, winner, view: next }) => showReveal(result, winner, next));

socket.on('opponent_status', ({ connected, graceMs }) => {
  oppAway = !connected;
  if (graceMs) awayMs = graceMs;
  drawControls();
});

socket.on('opponent_left', () => {
  settleNow();                       // let a reveal in progress finish first
  if (mode === 'over') {                 // game already finished: keep the result, drop the rematch option
    oppLeft = true;
    oppAway = false;
    drawControls();
    return;
  }
  mode = 'ended';
  oppAway = false;
  setStatus('Opponent left the game.');
  drawControls();
});
