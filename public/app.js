import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js';
import { Chessground } from 'https://cdn.jsdelivr.net/npm/chessground@9.2.1/dist/chessground.min.js';
import { PIECES, STR, THEME_TEXT } from './i18n.js';

const $ = (s) => document.querySelector(s);
const now = () => Date.now();
const DAY = 864e5;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- language ---------- */
let lang = store.get('ct1.lang', '');
if (!STR[lang]) lang = (navigator.languages || [navigator.language || '']).some((l) => /^ru/i.test(l)) ? 'ru' : 'en';
const t = (key, vars) => { let s = STR[lang][key] ?? key; if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', v); return s; };
// Feedback is kept as a function and worded only when it is shown, so it follows a language switch.
const later = (key, vars) => () => t(key, vars);
const say = (x) => [].concat(typeof x === 'function' ? x() : x); // always a list of parts for setText
const themeName = (k) => THEME_TEXT[lang][k][0], themeBlurb = (k) => THEME_TEXT[lang][k][1];
const THEME_KEYS = Object.keys(THEME_TEXT.ru);

const mvTag = (san) => { const s = document.createElement('span'); s.className = 'mv'; s.textContent = san; return s; };
const setText = (el, ...parts) => { el.replaceChildren(...parts.map((p) => (typeof p === 'string' ? document.createTextNode(p) : p))); };

/* ---------- board ---------- */
const frame = $('#frame');
let onUserMove = () => {};
const cg = Chessground($('#board'), {
  coordinates: false,
  disableContextMenu: true,
  drawable: { enabled: true, visible: true }, // arrows and circles with the right mouse button
  animation: { duration: 220 },
  movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => onUserMove(o, d) } },
  premovable: { enabled: false },
  draggable: { showGhost: true },
});
new ResizeObserver(() => cg.redrawAll()).observe($('#board'));

const colorOf = (ch) => (ch.turn() === 'w' ? 'white' : 'black');
const destsOf = (ch) => { const m = new Map(); for (const mv of ch.moves({ verbose: true })) { if (!m.has(mv.from)) m.set(mv.from, []); m.get(mv.from).push(mv.to); } return m; };
const pair = (uci) => (uci ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined);
const isPromo = (ch, from, to) => ch.get(from)?.type === 'p' && /[18]$/.test(to);
let shownOrientation = '', shownFen = '';
function show(ch, { orientation, last, movable, shapes = [], bar = true, deep = false }) {
  const fen = ch.fen();
  if (fen !== shownFen) { shownFen = fen; cg.setShapes([]); } // the player's own arrows belong to one position
  cg.set({
    fen, orientation, turnColor: colorOf(ch), check: ch.inCheck(), lastMove: pair(last),
    movable: { color: movable ? colorOf(ch) : undefined, dests: movable ? destsOf(ch) : new Map() },
    drawable: { autoShapes: shapes },
  });
  if (orientation !== shownOrientation) { shownOrientation = orientation; drawCoords(orientation); }
  updateBar(fen, orientation, bar, deep);
  renderNav();
  const i = document.createElement('i'); if (ch.turn() === 'b') i.className = 'black';
  setText($('#turn'), i, t(ch.isCheckmate() ? 'mate' : ch.turn() === 'w' ? 'whiteToMove' : 'blackToMove'));
}
function drawCoords(o) {
  const box = $('#coords'); box.replaceChildren();
  const files = 'abcdefgh'.split(''), ranks = '87654321'.split('');
  if (o === 'black') { files.reverse(); ranks.reverse(); }
  ranks.forEach((r, i) => { const s = document.createElement('span'); s.textContent = r; s.style.cssText = `left:3px;top:calc(${i * 12.5}% + 3px)`; if (i % 2) s.className = 'on-dark'; box.append(s); });
  files.forEach((f, i) => { const s = document.createElement('span'); s.textContent = f; s.style.cssText = `right:calc(${(7 - i) * 12.5}% + 3px);bottom:3px`; if (i % 2 === 0) s.className = 'on-dark'; box.append(s); });
}
function flash(kind) { frame.classList.remove('ok', 'bad'); void frame.offsetWidth; if (kind) { frame.classList.add(kind); setTimeout(() => frame.classList.remove(kind), kind === 'ok' ? 900 : 450); } }
function tryMove(ch, from, to, promotion) { try { return ch.move({ from, to, promotion }); } catch { return null; } }

/* ---------- spaced repetition ---------- */
const STEPS = [10 * 60e3, DAY, 3 * DAY, 7 * DAY, 16 * DAY];
function reschedule(rec, ok) {
  if (ok && rec.box >= STEPS.length - 1) { rec.box = STEPS.length; rec.due = 0; return; } // learned
  rec.box = ok ? (rec.box ?? 0) + 1 : 0;
  rec.due = now() + STEPS[rec.box];
}

/* ---------- tactics ---------- */
const T = Object.assign({ rating: 800, n: 0, streak: 0, day: '', today: 0, theme: 'all', sinceReview: 0, seen: {} }, store.get('ct1.tactics', {}));
if (!THEME_KEYS.includes(T.theme)) T.theme = 'all';
const saveT = () => store.set('ct1.tactics', T);
// Puzzles live in data/puzzles/: one file per 100 rating points, and index.json that says how many puzzles
// of each theme a band has. Only the bands near the player's rating are downloaded.
let INDEX = null;
const PUZ = new Map();        // id -> puzzle, from the bands loaded so far
const bandLoads = new Map();  // band -> promise of its download
let cur = null;      // current puzzle state
let mode = 'tactics';
const today = () => new Date().toLocaleDateString('sv');

function renderStats(delta) {
  if (T.day !== today()) { T.day = today(); T.today = 0; }
  $('#s-rating').textContent = Math.round(T.rating);
  const d = $('#s-delta');
  d.textContent = delta ? (delta > 0 ? '+' : '−') + Math.abs(delta) : '';
  d.className = delta > 0 ? 'up' : 'down';
  $('#s-streak').textContent = T.streak;
  $('#s-today').textContent = T.today;
  $('#s-due').textContent = Object.values(T.seen).filter((r) => r.p && r.due && r.due <= now()).length;
}
const themeEl = $('#theme'), levelEl = $('#level');
themeEl.onchange = () => { T.theme = themeEl.value; saveT(); nextPuzzle(); };
for (let r = 600; r <= 2800; r += 200) levelEl.add(new Option(r, r));
levelEl.onchange = () => { // jump straight to another level instead of climbing there puzzle by puzzle
  if (!levelEl.value) return;
  T.rating = +levelEl.value; T.n = 0; levelEl.value = ''; saveT(); renderStats(0); nextPuzzle();
};

function loadBand(b) {
  if (!bandLoads.has(b)) {
    bandLoads.set(b, fetch(`data/puzzles/${b}.json`)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then((list) => { for (const p of list) { p.b = b; PUZ.set(p.id, p); } })
      .catch((e) => { bandLoads.delete(b); throw e; }));
  }
  return bandLoads.get(b);
}
// Downloads bands outward from the player's rating until there are enough unsolved puzzles of the chosen theme.
async function ensurePool() {
  const all = Object.keys(INDEX.bands).map(Number).sort((a, b) => a - b);
  const center = Math.max(all[0], Math.min(all[all.length - 1], Math.floor(T.rating / INDEX.step) * INDEX.step));
  const order = all.filter((b) => T.theme === 'all' || INDEX.bands[b].themes[T.theme]).sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || a - b);
  await Promise.all(order.slice(0, 3).map(loadBand));
  for (let i = 2; i < order.length; i++) {
    await loadBand(order[i]);
    const reach = Math.abs(order[i] - center);
    let fresh = 0;
    for (const p of PUZ.values()) if (Math.abs(p.b - center) <= reach && (T.theme === 'all' || p.t === T.theme) && !T.seen[p.id]) fresh++;
    if (fresh >= 30) break;
  }
}
function pickPuzzle() {
  const match = (p) => (T.theme === 'all' || p.t === T.theme) && p.id !== cur?.p.id;
  const due = Object.values(T.seen).filter((r) => r.p && r.due && r.due <= now() && match(r.p)).sort((a, b) => a.due - b.due);
  const fresh = [...PUZ.values()].filter((p) => match(p) && !T.seen[p.id]);
  if (due.length && (T.sinceReview >= 3 || !fresh.length)) { T.sinceReview = 0; return { p: due[0].p, review: true }; }
  T.sinceReview++;
  if (fresh.length) {
    const near = fresh.map((p) => [Math.abs(p.r - T.rating) + Math.random() * 60, p]).sort((a, b) => a[0] - b[0]);
    return { p: near[Math.floor(Math.random() * Math.min(8, near.length))][1], review: false };
  }
  const pool = [...PUZ.values()].filter(match); // everything is solved: repeat something
  return { p: pool[Math.floor(Math.random() * pool.length)], review: true };
}
let picking = 0;
async function nextPuzzle() {
  const turn = ++picking;
  try { await ensurePool(); } catch { if (!PUZ.size) { $('#t-fb').textContent = t('puzzlesFailed'); return; } }
  if (turn !== picking) return; // a newer request is already on its way
  const pick = pickPuzzle();
  if (!pick.p) return;
  const p = pick.p, ch = new Chess(p.fen);
  const me = ch.turn() === 'w' ? 'black' : 'white';
  const st = cur = { p, ch, me, review: pick.review, step: 0, last: undefined, canMove: false, done: false, recorded: false, failed: false, shapes: [], fb: ['', ''], delta: 0 };
  renderTactics();
  setTimeout(() => { if (cur !== st) return; playLine(st); }, 550);
}
function playLine(st) { // plays the opponent's move at st.step
  const u = st.p.moves[st.step];
  tryMove(st.ch, u.slice(0, 2), u.slice(2, 4), u[4]);
  st.last = u; st.step++; st.canMove = true;
  if (mode === 'tactics') renderTactics();
}
function recordPuzzle(st, ok) {
  if (st.recorded) return;
  st.recorded = true; st.failed = !ok;
  const rec = T.seen[st.p.id] || {};
  if (!st.review) {
    const exp = 1 / (1 + 10 ** ((st.p.r - T.rating) / 400));
    const k = T.n < 15 ? 48 : 24;
    const before = Math.round(T.rating);
    T.rating = Math.max(400, Math.min(3000, T.rating + k * ((ok ? 1 : 0) - exp)));
    st.delta = Math.round(T.rating) - before;
    T.n++;
    if (ok) { rec.box = STEPS.length; rec.due = 0; } else reschedule(rec, false);
  } else reschedule(rec, ok);
  if (rec.due) rec.p = { id: st.p.id, fen: st.p.fen, moves: st.p.moves, r: st.p.r, t: st.p.t }; else delete rec.p; // kept so it can come back even when its band is not loaded
  T.seen[st.p.id] = rec;
  T.streak = ok ? T.streak + 1 : 0;
  if (T.day !== today()) { T.day = today(); T.today = 0; }
  if (ok) T.today++;
  saveT();
}
function finishPuzzle(st) {
  st.done = true; st.canMove = false;
  st.fb = st.failed ? ['', () => t('comesBack') + ' ' + themeBlurb(st.p.t)] : ['ok', () => t('correct') + ' ' + themeBlurb(st.p.t)];
}
function tacticsMove(from, to) {
  const st = cur; if (!st) return;
  if (st.done) { const pos = st.view != null && histLine(st.ch)[st.view]; if (pos) { startPlay(new Chess(pos.fen), st.me); playMove(from, to); } return; }
  if (!st.canMove) return;
  const exp = st.p.moves[st.step];
  const promo = isPromo(st.ch, from, to) ? (exp.startsWith(from + to) && exp[4] ? exp[4] : 'q') : undefined;
  const mv = tryMove(st.ch, from, to, promo);
  if (!mv) return renderTactics();
  const uci = mv.from + mv.to + (mv.promotion || '');
  if (uci !== exp && !st.ch.isCheckmate()) {
    st.ch.undo(); recordPuzzle(st, false);
    st.fb = ['bad', later('wrong')]; flash('bad');
    explainWrong(st, st.ch.fen(), uci);
    return renderTactics();
  }
  st.last = uci; st.step++; st.shapes = [];
  if (st.step >= st.p.moves.length || st.ch.isCheckmate()) {
    recordPuzzle(st, true); finishPuzzle(st); flash('ok');
    return renderTactics();
  }
  st.canMove = false; st.fb = ['ok', later('goOn')];
  renderTactics();
  setTimeout(() => { if (cur === st && !st.solving) playLine(st); }, 450);
}
// Asks the engine what the opponent does after a wrong try and adds it to the "not that one" message.
async function explainWrong(st, fen, uci) {
  const mark = st.fb, after = runLine(fen, [uci])[0]?.after;
  if (!after || new Chess(after).isGameOver()) return;
  let e; try { e = await engine.eval(after, DEEP); } catch { return; }
  if (cur !== st || st.fb !== mark || !e.best) return; // the player has already moved on
  const mine = pov(e, fen.split(' ')[1] === 'w' ? 1 : -1), mateN = mine.mate != null && mine.cp < 0 ? Math.max(1, Math.abs(mine.mate)) : 0;
  const pv = linePv(e);
  st.fb = ['bad', () => [t('wrongShort'), ' ', ...(replyParts(fen, uci, pv, mateN) || [])]];
  if (mode === 'tactics') renderTactics();
}
function tacticsHint() {
  const st = cur; if (!st || !st.canMove) return;
  recordPuzzle(st, false);
  st.shapes = [{ orig: st.p.moves[st.step].slice(0, 2), brush: 'yellow' }];
  st.fb = ['', later('hintPiece')];
  renderTactics();
}
function tacticsSolve() {
  const st = cur; if (!st || st.done || !st.step) return;
  recordPuzzle(st, false); st.canMove = false; st.solving = true;
  const stepOn = () => {
    if (cur !== st) return;
    if (st.step >= st.p.moves.length) { finishPuzzle(st); st.fb = ['', () => t('solutionShown') + ' ' + themeBlurb(st.p.t)]; return renderTactics(); }
    const u = st.p.moves[st.step];
    tryMove(st.ch, u.slice(0, 2), u.slice(2, 4), u[4]);
    st.last = u; st.step++; st.shapes = [];
    renderTactics();
    setTimeout(stepOn, 800);
  };
  stepOn();
}
function renderTactics() {
  const st = cur; if (!st || play) return;
  onUserMove = tacticsMove;
  const pos = st.done && st.view != null ? histLine(st.ch)[st.view] : null; // an earlier position, opened with the arrows under the board
  if (pos) { const b = new Chess(pos.fen); show(b, { orientation: st.me, last: pos.last, movable: colorOf(b) === st.me && !b.isGameOver() && engineState !== 'failed' }); }
  else show(st.ch, { orientation: st.me, last: st.last, movable: st.canMove, shapes: st.shapes, bar: st.done }); // no evaluation while a puzzle is being solved: "mate in 1" on the bar would give it away
  const eb = $('#t-eyebrow');
  const parts = [(T.theme !== 'all' || st.done) ? themeName(st.p.t) : t('puzzle')];
  const r = document.createElement('span'); r.className = 'tag'; r.textContent = st.p.r; parts.push(r);
  if (st.review) { const g = document.createElement('span'); g.className = 'tag review'; g.textContent = t('reviewTag'); parts.push(g); }
  setText(eb, ...parts);
  $('#t-prompt').textContent = t(st.done ? (st.failed ? 'rememberIdea' : 'solved') : 'findBest');
  $('#t-detail').textContent = st.done ? '' : t(st.me === 'white' ? 'youPlayWhite' : 'youPlayBlack');
  const fb = $('#t-fb'); fb.className = 'fb ' + st.fb[0]; setText(fb, ...say(st.fb[1]));
  $('#t-next').hidden = !st.done;
  $('#t-play').hidden = !st.done || st.ch.isGameOver() || engineState === 'failed';
  $('#t-hint').hidden = st.done; $('#t-solve').hidden = st.done;
  $('#t-hint').disabled = !st.canMove; $('#t-solve').disabled = !st.step;
  renderStats(st.recorded ? st.delta : 0);
}
$('#t-next').onclick = nextPuzzle;
$('#t-hint').onclick = tacticsHint;
$('#t-solve').onclick = tacticsSolve;

/* ---------- engine ---------- */
const ENGINE_URL = 'engine/stockfish-19-lite-single.js'; // single-threaded WASM build; it fetches the .wasm that sits next to it
const FAST = { depth: 12, ms: 200 }, DEEP = { depth: 16, ms: 900 }; // search stops at whichever limit comes first
class Engine {
  constructor() { this.chain = Promise.resolve(); this.onLine = () => {}; this.ready = this.boot(); }
  async boot() {
    await new Promise((res, rej) => {
      let w; try { w = new Worker(ENGINE_URL); } catch (e) { return rej(e); }
      const fail = (e) => { clearTimeout(t); w.terminate(); rej(e); };
      const t = setTimeout(() => fail(new Error('timeout')), 45000);
      w.onerror = fail;
      w.onmessage = (e) => {
        const line = String(e.data);
        if (line.startsWith('id name ')) this.name = line.slice(8);
        if (line === 'uciok') { clearTimeout(t); w.onerror = null; this.w = w; w.onmessage = (ev) => this.onLine(String(ev.data)); res(); }
      };
      w.postMessage('uci');
    });
  }
  // returns { cp, mate } from White's point of view, plus best move and pv
  eval(fen, { depth, ms }) {
    const run = () => new Promise((res) => {
      const ch = new Chess(fen), sign = ch.turn() === 'w' ? 1 : -1;
      if (ch.isCheckmate()) return res({ cp: -sign * 100000, mate: 0, best: null, pv: [] });
      if (ch.isGameOver()) return res({ cp: 0, mate: null, best: null, pv: [] });
      let last = { cp: 0, mate: null, pv: [] };
      this.onLine = (line) => {
        if (line.startsWith('info') && line.includes(' pv ') && !line.includes('bound')) {
          const m = /score (cp|mate) (-?\d+)/.exec(line);
          if (m) { const v = +m[2] * sign; last = m[1] === 'cp' ? { cp: v, mate: null } : { cp: Math.sign(v) * (100000 - Math.abs(v)), mate: v }; last.pv = line.split(' pv ')[1].trim().split(' '); }
        } else if (line.startsWith('bestmove')) { this.onLine = () => {}; res({ ...last, best: line.split(' ')[1] }); }
      };
      this.w.postMessage('position fen ' + fen);
      this.w.postMessage(`go depth ${depth} movetime ${ms}`);
    });
    return this.queue(run);
  }
  // A move to play against the player. Skill Level (0-20) makes the engine weaker; it is put back to full strength
  // before anything else runs, because the same engine also reviews games.
  move(fen, skill) {
    return this.queue(() => new Promise((res) => {
      this.onLine = (line) => {
        if (!line.startsWith('bestmove')) return;
        this.onLine = () => {};
        this.w.postMessage('setoption name Skill Level value 20');
        res(line.split(' ')[1]);
      };
      this.w.postMessage('setoption name Skill Level value ' + skill);
      this.w.postMessage('position fen ' + fen);
      this.w.postMessage('go depth 12 movetime 400');
    }));
  }
  queue(run) { // requests run strictly one after another
    const p = this.chain.then(() => this.ready).then(run);
    this.chain = p.catch(() => {});
    return p;
  }
}
const engine = new Engine();
let engineState = 'loading';
const renderEngine = () => {
  $('#engine-status').textContent = engineState === 'ready' ? engine.name || 'Stockfish' : t(engineState === 'failed' ? 'engineFailed' : 'engineLoading');
  $('#evalbar').hidden = engineState === 'failed';
};
engine.ready.then(() => { engineState = 'ready'; renderEngine(); }, () => { engineState = 'failed'; renderEngine(); });
const wc = (e) => (e.mate != null ? Math.sign(e.cp) : 2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, e.cp)))) - 1);
const fmtEval = (e) => { // e is from the player's point of view
  if (e.mate != null) return t(e.cp > 0 ? 'mateIn' : 'matedIn', { n: Math.max(1, Math.abs(e.mate)) });
  const v = e.cp / 100; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
};
const pov = (e, s) => ({ cp: e.cp * s, mate: e.mate == null ? null : e.mate * s });
// b, a: evaluation before and after the move, from the player's side. slack loosens the thresholds for the fast first pass.
// Returns 2 for a blunder, 1 for a mistake (a smaller loss), 0 for a move that is fine.
function severity(b, a, slack = 0) {
  const missedShortMate = b.mate != null && b.cp > 0 && Math.abs(b.mate) <= 2;
  if (b.cp < -700) return 0;                        // the game was already lost
  if (wc(a) >= 0.6 && !missedShortMate) return 0;   // still clearly winning
  const chances = wc(b) - wc(a), pawns = (b.cp - a.cp) / 100;
  if (chances >= 0.3 - slack || pawns >= 3 - slack * 10) return 2;
  if (chances >= 0.2 - slack || pawns >= 2 - slack * 10) return 1;
  return 0;
}

/* ---------- evaluation bar ---------- */
const BAR = { depth: 14, ms: 300 };
// Deep evaluations by position. The bar, the grading of moves and the hint all read from here, and a task puts in
// what the game review already found, so the same position never gets two different best moves or numbers.
const deepCache = new Map();
function deepEval(fen) {
  if (!deepCache.has(fen)) { if (deepCache.size > 400) deepCache.clear(); const p = engine.eval(fen, DEEP); deepCache.set(fen, p); p.catch(() => deepCache.delete(fen)); }
  return deepCache.get(fen);
}
let barFen = '', barSeq = 0, barSide = 1;
function updateBar(fen, orientation, on, deep = false) { // deep: reuse the slower, more exact evaluation the play-on mode needs anyway
  const bar = $('#evalbar');
  bar.classList.toggle('flipped', orientation === 'black'); bar.classList.toggle('off', !on);
  bar.title = t('barTitle'); barSide = orientation === 'black' ? -1 : 1;
  const key = on ? fen : '';
  if (key === barFen) return;
  barFen = key; const seq = ++barSeq;
  if (!on) { $('#evalfill').style.height = '50%'; $('#evalnum').textContent = ''; bar.setAttribute('aria-label', ''); return; }
  (deep || deepCache.has(fen) ? deepEval(fen) : engine.eval(fen, BAR)).then((e) => { if (seq === barSeq) drawBar(e); }, () => {});
}
function drawBar(e) { // e is from White's point of view
  $('#evalfill').style.height = ((wc(e) + 1) * 50).toFixed(1) + '%';
  // The number is the engine's evaluation in pawns from the side of the player (the bottom of the board), the same way
  // the texts give it: plus means the player is better, minus the opponent; M3 is mate in 3.
  const v = Math.abs(e.cp) / 100, mine = e.cp * barSide, sign = mine > 0 ? '+' : mine < 0 ? '−' : '';
  const text = e.mate === 0 ? '#' : sign + (e.mate != null ? 'M' + Math.abs(e.mate) : v >= 10 ? String(Math.round(v)) : v.toFixed(1));
  const num = $('#evalnum'); num.textContent = text; num.className = e.cp >= 0 ? 'white' : 'black'; // it sits at the end of the side that is better
  $('#evalbar').setAttribute('aria-label', text);
}

/* ---------- playing a position on against the engine ---------- */
// Every move the player makes here is graded against the engine's best move, as in a game review, and a hint can be asked for.
let play = null; // { ch, me, last, thinking, review, hint, view }; view: index of an earlier position being looked at, or null
function startPlay(from, me) {
  play = { ch: new Chess(from.fen()), me, last: undefined, thinking: false, review: null, hint: null, view: null };
  $('#p-tactics').hidden = true; $('#p-blunders').hidden = true; $('#p-play').hidden = false;
  frame.classList.remove('ok', 'bad');
  renderPlay();
  if (play.ch.isGameOver()) return;
  if (colorOf(play.ch) === me) deepEval(play.ch.fen()).catch(() => {}); else engineMove();
}
const GRADES = ['revBest', 'revGood', 'revInacc', 'revMistake', 'revBlunder'];
function renderPlay() {
  const p = play; if (!p) return;
  onUserMove = playMove;
  const past = p.view != null ? histLine(p.ch)[p.view] : null, board = past ? new Chess(past.fen) : p.ch;
  const over = board.isGameOver(), mine = colorOf(board) === p.me, r = p.review;
  const arrow = past ? null : p.hint ? [p.hint, 'green'] : r && r.grade >= 2 && r.best ? [r.best, 'blue'] : null; // green: play this now; blue: this was better
  show(board, { orientation: p.me, last: past ? past.last : p.last, movable: mine && !over && !p.thinking, deep: true,
    shapes: arrow ? [{ orig: arrow[0].slice(0, 2), dest: arrow[0].slice(2, 4), brush: arrow[1] }] : [] });
  $('#p-prompt').textContent = t(past ? 'viewPast' : !over ? (mine && !p.thinking ? 'yourMove' : 'engineThinks') : !board.isCheckmate() ? 'draw' : mine ? 'youLost' : 'youWon');
  $('#p-detail').textContent = past ? (mine && !over ? t('viewMove') : '') : over ? '' : t(p.me === 'white' ? 'youPlayWhite' : 'youPlayBlack');
  const fb = $('#p-fb'); let parts = [], cls = '';
  if (p.hint) parts = rich('hintBest', { x: mvTag(sanOf(p.ch.fen(), p.hint)) });
  else if (r) {
    cls = r.grade < 2 ? 'ok' : r.grade > 2 ? 'bad' : '';
    parts = rich(GRADES[r.grade], { san: mvTag(r.san), best: mvTag(r.bestSan) });
    if (r.grade >= 3 && r.reply) { // what the mistake allowed, worded by what the engine then really played
      let why = null; try { why = r.reply === r.pv[0] ? replyParts(r.fen, r.uci, r.pv, r.mateN) : r.pv[0] ? rich('playMissed', { y: mvTag(sanOf(r.after, r.pv[0])) }) : null; } catch { why = null; }
      if (why) parts.push(' ', ...why);
    }
  }
  fb.className = 'fb ' + cls; setText(fb, ...parts);
  $('#p-undo').disabled = p.thinking || !p.ch.history().length;
  $('#p-hint').disabled = p.thinking || over || !mine || !!past || engineState === 'failed';
}
// Grades a move: 0 best, 1 good, 2 inaccuracy, 3 mistake, 4 blunder. fen: the position before it.
async function reviewMove(fen, mv) {
  const uci = mv.from + mv.to + (mv.promotion || ''), s = mv.color === 'w' ? 1 : -1;
  let eb, ea; try { [eb, ea] = await Promise.all([deepEval(fen), deepEval(mv.after)]); } catch { return null; }
  const b = pov(eb, s), a = pov(ea, s), sev = severity(b, a);
  let grade = 0;
  const drop = wc(b) - wc(a), pawns = (b.cp - a.cp) / 100;
  // two searches of the same position differ by a quarter of a pawn easily, so a smaller loss than that still counts as the best move
  if (eb.best && eb.best !== uci && (drop >= 0.05 || pawns >= 0.5)) grade = sev ? sev + 2 : b.cp >= -700 && wc(a) < 0.6 && drop >= 0.1 ? 2 : 1;
  return { grade, fen, uci, san: mv.san, after: mv.after, best: eb.best, bestSan: eb.best ? sanOf(fen, eb.best) : '',
    pv: linePv(ea), mateN: a.mate != null && a.cp < 0 ? Math.max(1, Math.abs(a.mate)) : 0, reply: null };
}
async function playMove(from, to) {
  const p = play; if (!p || p.thinking) return;
  if (p.view != null) { while (p.ch.history().length > p.view) p.ch.undo(); p.view = null; p.review = null; p.hint = null; p.last = undefined; } // a move from an earlier position: the game goes on from there
  const fen = p.ch.fen(), mv = tryMove(p.ch, from, to, isPromo(p.ch, from, to) ? 'q' : undefined);
  if (!mv) return renderPlay();
  p.last = mv.from + mv.to; p.hint = null; p.review = null;
  p.thinking = true; renderPlay();
  const review = await reviewMove(fen, mv);
  if (play !== p) return;
  p.review = review;
  if (p.ch.isGameOver()) { p.thinking = false; return renderPlay(); }
  engineMove();
}
async function engineMove() {
  const p = play;
  p.thinking = true; renderPlay();
  const skill = Math.max(0, Math.min(20, Math.round((T.rating - 800) / 100))); // weaker engine for a lower trainer rating
  let best; try { best = await engine.move(p.ch.fen(), skill); } catch { best = null; }
  if (play !== p) return;
  p.thinking = false;
  if (best && tryMove(p.ch, best.slice(0, 2), best.slice(2, 4), best[4])) { p.last = best; if (p.review) p.review.reply = best; }
  renderPlay();
}
$('#p-hint').onclick = async () => { // the engine's best move in this position, as a green arrow
  const p = play; if (!p || p.thinking || p.ch.isGameOver()) return;
  const fen = p.ch.fen(); let e; try { e = await deepEval(fen); } catch { return; }
  if (play !== p || p.ch.fen() !== fen || !e.best) return;
  p.hint = e.best; renderPlay();
};
$('#p-undo').onclick = () => { // back to the player's previous turn: the engine's reply and the player's move before it
  const p = play; if (!p || p.thinking) return;
  if (colorOf(p.ch) === p.me && p.ch.history().length >= 2) p.ch.undo();
  p.ch.undo(); p.last = undefined; p.review = null; p.hint = null; p.view = null;
  renderPlay();
  if (!p.ch.isGameOver() && colorOf(p.ch) !== p.me) engineMove();
};
$('#p-exit').onclick = () => route();

/* ---------- arrows under the board: a move back, a move forward ---------- */
// Every position of a game held in a chess.js object, with the move that led to each.
function histLine(ch) {
  const h = ch.history({ verbose: true });
  return h.length ? [{ fen: h[0].before }, ...h.map((m) => ({ fen: m.after, last: m.from + m.to }))] : [{ fen: ch.fen() }];
}
// What the arrows walk through right now: { list, i, set }. In play-on it is the game played so far, in a solved puzzle
// its moves, in a mistake task the line printed under it. null: nothing to walk through (an unsolved task would be given away).
function navInfo() {
  if (play) {
    const p = play; if (p.thinking) return null;
    const list = histLine(p.ch), end = list.length - 1;
    return { list, i: p.view ?? end, set: (k) => { p.view = k === end ? null : k; renderPlay(); } };
  }
  if (mode === 'tactics') {
    const st = cur; if (!st || !st.done) return null;
    const list = histLine(st.ch), end = list.length - 1;
    return { list, i: st.view ?? end, set: (k) => { st.view = k === end ? undefined : k; renderTactics(); } };
  }
  const st = curB; if (!st || !(st.done || st.why) || st.busy) return null;
  const list = taskLine(st), home = st.why ? 1 : list.findIndex((x) => x.fen === st.ch.fen()); // home: the position the task shows by itself
  return { list, i: st.view ?? home, set: (k) => { st.view = k === home ? undefined : k; renderBlunders(); } };
}
function stepNav(d) {
  const n = navInfo(); if (!n) return;
  const k = Math.max(0, Math.min(n.list.length - 1, n.i < 0 ? (d < 0 ? 0 : 1) : n.i + d)); // i is -1 after a move of the player's own that is not on the line
  if (k !== n.i) n.set(k);
}
function renderNav() {
  const n = navInfo();
  // the arrows sit in the panel of each view; they are hidden where there is nothing to walk through, and only greyed out while the engine thinks
  for (const el of document.querySelectorAll('.nav')) el.hidden = !n && !play;
  for (const el of document.querySelectorAll('.nav-back')) el.disabled = !n || n.i === 0 || n.list.length < 2;
  for (const el of document.querySelectorAll('.nav-fwd')) el.disabled = !n || n.i >= n.list.length - 1;
}
for (const el of document.querySelectorAll('.nav-back')) el.onclick = () => stepNav(-1);
for (const el of document.querySelectorAll('.nav-fwd')) el.onclick = () => stepNav(1);
$('#t-play').onclick = () => { if (cur?.done) startPlay(cur.ch, cur.me); };
$('#b-play').onclick = () => { if (curB?.done) startPlay(curB.ch, curB.it.me); };

/* ---------- why a move is bad: sentences built from the engine's lines ---------- */
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
// Fills a text from i18n.js with values. A value may be a DOM node (a move tag), so the result is a list of parts for setText.
const rich = (key, vars = {}) => STR[lang][key].split(/(\{\w+\})/).filter(Boolean).map((s) => { const m = /^\{(\w+)\}$/.exec(s); const v = m ? vars[m[1]] ?? '' : s; return typeof v === 'number' ? String(v) : v; });
const lineTag = (text) => { const s = document.createElement('span'); s.className = 'line'; s.textContent = text; return s; };
const linePv = (e) => (e.best && e.pv[0] === e.best ? e.pv.slice(0, 10) : e.best ? [e.best] : []); // what is kept of an engine line
function runLine(fen, ucis) { // plays a line as far as it is legal
  const ch = new Chess(fen), steps = [];
  for (const u of ucis) { const mv = u && tryMove(ch, u.slice(0, 2), u.slice(2, 4), u[4]); if (!mv) break; steps.push(mv); }
  return steps;
}
// How many moves of a line to use: `base`, and on while pieces are still being taken, so it does not stop in the middle of an exchange.
const cutLine = (steps, base) => { let n = Math.min(base, steps.length); while (n < steps.length && n < base + 4 && steps[n - 1].captured) n++; return n; };
function lineText(fen, steps) { // "14. Nf3 a5 15. Bd3"
  const f = fen.split(' '); let no = +f[5] || 1, white = f[1] === 'w';
  return steps.map((m, i) => { const s = white ? no + '. ' + m.san : i === 0 ? no + '... ' + m.san : m.san; if (!white) no++; white = !white; return s; }).join(' ');
}
const countOf = (fen, color) => { const c = { q: 0, r: 0, b: 0, n: 0, p: 0 }; for (const row of new Chess(fen).board()) for (const x of row) if (x && x.color === color && x.type !== 'k') c[x.type]++; return c; };
// What the player (colour `me`) is left without and what was won over a line, with like-for-like trades cancelled.
function swing(fenBefore, fenAfter, me) {
  let promoted = false;
  const gone = (color) => { const a = countOf(fenBefore, color), b = countOf(fenAfter, color), out = []; for (const k of 'qrbnp') { for (let i = b[k]; i < a[k]; i++) out.push(k); if (b[k] > a[k]) promoted = true; } return out; };
  const lost = gone(me), won = gone(me === 'w' ? 'b' : 'w');
  if (promoted) return null; // a promotion changes the counts in ways these words do not cover
  const kind = (k) => (k === 'b' ? 'n' : k); // a bishop for a knight is an even trade
  for (let i = lost.length - 1; i >= 0; i--) { const j = won.findIndex((w) => kind(w) === kind(lost[i])); if (j >= 0) { lost.splice(i, 1); won.splice(j, 1); } }
  const pts = (list) => list.reduce((s, k) => s + VAL[k], 0);
  return { lost, won, net: pts(won) - pts(lost) };
}
function listPieces(types) { // "a rook and 2 pawns"
  const P = PIECES[lang], parts = [];
  for (const k of 'qrbnp') { const n = types.filter((x) => x === k).length; if (n) parts.push(n === 1 ? P.one[k] : n === 2 ? P.two[k] : P.many(n, k)); }
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + P.and + parts[parts.length - 1] : parts[0] || '';
}
// Pieces of colour `victim` that the piece on `sq` attacks and that matter: the king, anything worth more than the attacker, anything undefended.
function forked(ch, sq, victim) {
  const attacker = ch.get(sq), hunter = victim === 'w' ? 'b' : 'w', out = [];
  if (!attacker) return out;
  for (const row of ch.board()) for (const x of row) {
    if (!x || x.color !== victim || x.type === 'p' || !ch.attackers(x.square, hunter).includes(sq)) continue;
    if (x.type === 'k' || VAL[x.type] > VAL[attacker.type] || !ch.attackers(x.square, victim).length) out.push(x.type);
  }
  return out.sort((a, b) => VAL[b] - VAL[a]);
}
// What the opponent's best reply does to a move. pv: the engine's line after the move; mateN: mate in that many moves against the mover, or 0.
function replyParts(fen, played, pv, mateN) {
  const [my, y] = runLine(fen, [played, ...pv]);
  if (!y) return null;
  const P = PIECES[lang], Y = mvTag(y.san);
  if (mateN) return rich(y.san.includes('#') ? 'whyMate1' : 'whyMateN', { n: mateN, y: Y });
  if (y.captured) {
    if (y.to === my.to) return rich(my.captured ? 'whyRecapture' : 'whyHung', { piece: P.acc[y.captured], y: Y });
    return rich(new Chess(fen).attackers(y.to, y.color).length ? 'whyNotSaved' : 'whyTakes', { piece: P.acc[y.captured], sq: y.to, y: Y });
  }
  const hit = forked(new Chess(y.after), y.to, my.color);
  if (hit.length >= 2) return rich('whyFork', { y: Y, a: P.nom[hit[0]], b: P.nom[hit[1]] });
  return rich(y.promotion ? 'whyPromo' : y.san.includes('+') ? 'whyCheck' : 'whyReply', { y: Y });
}
// The lines a task prints, cut where the explanation cuts them: after the move from the game, and after the best move.
const badLine = (it) => { const steps = runLine(it.fen, [it.played, ...(it.pvA?.length ? it.pvA : it.refute ? [it.refute] : [])]); return steps.slice(0, Math.max(2, cutLine(steps, 7))); };
const goodLine = (it) => { const steps = runLine(it.fen, it.pvB?.length && it.pvB[0] === it.best ? it.pvB : [it.best]); return steps.slice(0, Math.max(1, cutLine(steps, 6))); };
// The move from the game: what the opponent does, what it costs, and the line.
function explainBad(it) {
  const pv = it.pvA?.length ? it.pvA : it.refute ? [it.refute] : [];
  const steps = runLine(it.fen, [it.played, ...pv]);
  if (steps.length < 2) return [rich('whyNoReply', { san: mvTag(it.san) })];
  const mateN = it.evA.mate != null && it.evA.cp < 0 ? Math.max(1, Math.abs(it.evA.mate)) : 0;
  const out = [replyParts(it.fen, it.played, pv, mateN)], n = cutLine(steps, 7);
  if (!mateN && it.pvA?.length) {
    const s = swing(it.fen, steps[n - 1].after, steps[0].color);
    if (s && s.net <= -1 && s.lost.length) out.push(rich(s.won.length ? 'swingTrade' : 'swingLose', { lost: listPieces(s.lost), won: listPieces(s.won) }));
    else if (s && s.net > -1) out.push(rich('swingPos', { b: fmtEval(it.evB), a: fmtEval(it.evA) }));
  }
  if (n > 2) out.push(rich('lineLabel', { line: lineTag(lineText(it.fen, steps.slice(0, n))) }));
  return out;
}
// The best move: what it does, what it wins, and the line.
function explainGood(it) {
  const steps = runLine(it.fen, it.pvB?.length && it.pvB[0] === it.best ? it.pvB : [it.best]);
  const x = steps[0]; if (!x) return [];
  const before = new Chess(it.fen), me = x.color, opp = me === 'w' ? 'b' : 'w', P = PIECES[lang], X = mvTag(x.san), out = [];
  const mateN = it.evB.mate != null && it.evB.cp > 0 ? Math.max(1, Math.abs(it.evB.mate)) : 0;
  const hit = forked(new Chess(x.after), x.to, opp), threats = before.attackers(x.from, opp);
  const inDanger = !'kp'.includes(x.piece) && threats.length && (!before.attackers(x.from, me).length || threats.some((s) => VAL[before.get(s).type] < VAL[x.piece]));
  if (mateN) out.push(rich(mateN === 1 ? 'goodMate1' : 'goodMateN', { n: mateN, x: X }));
  else if (x.captured) out.push(rich(before.attackers(x.to, opp).length ? 'goodTake' : 'goodFree', { piece: P.acc[x.captured], x: X }));
  else if (hit.length >= 2) out.push(rich('goodFork', { x: X, a: P.nom[hit[0]], b: P.nom[hit[1]] }));
  else if (inDanger) out.push(rich('goodEscape', { x: X, piece: P.nom[x.piece] }));
  else if (x.san.includes('+')) out.push(rich('goodCheck', { x: X }));
  const n = cutLine(steps, 6);
  if (!mateN && it.pvB?.length) {
    const s = swing(it.fen, steps[n - 1].after, me);
    if (s && s.net >= 1 && s.won.length) out.push(rich(s.lost.length ? 'gainTrade' : 'gainWin', { won: listPieces(s.won), lost: listPieces(s.lost) }));
  }
  if (n > 1) out.push(rich('lineLabel', { line: lineTag(lineText(it.fen, steps.slice(0, n))) }));
  return out;
}
function renderExplain(box, build) {
  let list = []; try { list = build().filter(Boolean); } catch { list = []; } // an odd position must not break the page
  box.replaceChildren(...list.map((parts) => { const p = document.createElement('p'); setText(p, ...parts); return p; }));
  box.hidden = !list.length;
}

/* ---------- my blunders ---------- */
const B = Object.assign({ site: 'chesscom', nick: '', items: [], games: [] }, store.get('ct1.blunders', {}));
const saveB = () => store.set('ct1.blunders', B);
let curB = null;   // { it, ch, ... }
let job = null;    // running analysis
let importOpen = false;

const splitPgn = (text) => text.replace(/\r/g, '').split(/\n(?=\[Event )/).map((s) => s.trim()).filter((s) => s.startsWith('['));
const headersOf = (pgn) => { const h = {}; for (const m of pgn.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/gm)) h[m[1]] = m[2]; return h; };
const lichessUrl = (h) => (/^https:\/\/lichess\.org\/[\w/]+$/.test(h.Site || '') ? h.Site : ''); // Lichess puts the game page into Site
const gid = (g) => g.h.Link || lichessUrl(g.h) || [g.h.White, g.h.Black, g.h.Date, g.h.UTCTime, g.pgn.length].join('|'); // g: { pgn, h }
const sanOf = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; } };

async function analyze(text, { nick, limit, sample }) {
  const err = $('#b-err'); err.hidden = true;
  let games = splitPgn(text).map((pgn) => ({ pgn, h: headersOf(pgn) })).filter((g) => (!g.h.Variant || /standard/i.test(g.h.Variant)) && !g.h.FEN);
  if (!games.length) { err.textContent = t('noPgn'); err.hidden = false; return; }
  let me = nick.trim().toLowerCase();
  if (me) {
    games = games.filter((g) => (g.h.White || '').toLowerCase() === me || (g.h.Black || '').toLowerCase() === me);
    if (!games.length) { err.textContent = t('noPlayerGames', { nick: nick.trim() }); err.hidden = false; return; }
  } else {
    const cnt = {}; for (const g of games) for (const n of [g.h.White, g.h.Black]) if (n) cnt[n.toLowerCase()] = (cnt[n.toLowerCase()] || 0) + 1;
    me = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || (games[0].h.White || '').toLowerCase();
  }
  games = games.filter((g) => !B.games.includes(gid(g))).slice(-limit);
  if (!games.length) { err.textContent = t('alreadyDone'); err.hidden = false; return; }
  if (!sample && B.items.some((i) => i.sample)) { B.items = B.items.filter((i) => !i.sample); B.games = B.games.filter((g) => !g.startsWith('Primer|')); curB = null; }
  if (job) job.cancelled = true;
  const j = job = { total: games.length, i: 0, ply: 0, plies: 0, found: 0, cancelled: false, done: false, failed: false };
  importOpen = false; renderBlunders();
  try {
    await engine.ready;
    for (const g of games) {
      j.i++;
      const game = new Chess();
      let hist = [];
      try { game.loadPgn(g.pgn); hist = game.history({ verbose: true }); } catch {}
      if (hist.length < 6) { B.games.push(gid(g)); saveB(); continue; } // unreadable or abandoned at once: nothing to learn, do not pick it again
      const myColor = (g.h.White || '').toLowerCase() === me ? 'w' : 'b', s = myColor === 'w' ? 1 : -1;
      const fens = [hist[0].before, ...hist.map((m) => m.after)];
      const E = []; j.plies = fens.length;
      for (let k = 0; k < fens.length; k++) {
        E[k] = await engine.eval(fens[k], FAST);
        if (j.cancelled) return;
        j.ply = k + 1; renderProgress();
        const m = hist[k - 1];
        if (k === 0 || m.color !== myColor) continue;
        // the move from position k-1 to k was mine
        const played = m.from + m.to + (m.promotion || '');
        if (!severity(pov(E[k - 1], s), pov(E[k], s), 0.05) || E[k - 1].best === played) continue;
        const eb = await engine.eval(fens[k - 1], DEEP), ea = await engine.eval(fens[k], DEEP);
        if (j.cancelled) return;
        const b = pov(eb, s), a = pov(ea, s), loss = wc(b) - wc(a);
        const sev = severity(b, a);
        if (!sev || eb.best === played) continue;
        B.items.push({
          kind: sev === 2 ? 'blunder' : 'mistake',
          id: gid(g) + '#' + k, fen: fens[k - 1], prev: k > 1 ? hist[k - 2].from + hist[k - 2].to : '',
          played, san: m.san, best: eb.best, bestSan: sanOf(fens[k - 1], eb.best), refute: ea.best || '', refuteSan: ea.best ? sanOf(fens[k], ea.best) : '',
          pvA: linePv(ea), pvB: linePv(eb), evB: b, evA: a, loss, me: myColor === 'w' ? 'white' : 'black', moveNo: Math.floor((k - 1) / 2) + 1,
          opp: String((myColor === 'w' ? g.h.Black : g.h.White) || '').slice(0, 40), date: g.h.Date || '',
          link: /^https:\/\/www\.chess\.com\//.test(g.h.Link || '') ? g.h.Link : lichessUrl(g.h), sample: !!sample, box: 0, due: now(),
        });
        j.found++; saveB();
        if (mode === 'blunders') { if (!curB) nextBlunder(); else renderBlunders(); }
        updateCount();
      }
      B.games.push(gid(g)); saveB();
    }
  } catch { j.failed = true; }
  j.done = true;
  if (mode === 'blunders') renderBlunders();
}
function renderProgress() {
  const j = job; if (!j || mode !== 'blunders') return;
  $('#b-progress-title').textContent = t(j.failed ? 'engineDown' : j.done ? 'reviewDone' : 'reviewing');
  $('#b-progress-text').textContent = j.failed ? t('reloadRetry') : t(j.done ? 'progressDone' : 'progressRun', { i: j.i, total: j.total, found: j.found });
  $('#b-bar').style.width = (j.done ? 100 : ((j.i - 1) + (j.plies ? j.ply / j.plies : 0)) / j.total * 100) + '%';
  $('#b-cancel').hidden = j.done;
}
const dueItems = () => B.items.filter((i) => i.due && i.due <= now()).sort((a, b) => a.due - b.due || b.loss - a.loss);
function updateCount() { const n = dueItems().length, c = $('#tab-count'); c.hidden = !n; c.textContent = n; }
function nextBlunder(force) {
  let list = dueItems().filter((i) => i !== curB?.it);
  if (!list.length && force) list = B.items.filter((i) => i !== curB?.it).sort((a, b) => (a.due || Infinity) - (b.due || Infinity));
  const it = list[0];
  curB = it ? { it, ch: new Chess(it.fen), canMove: true, done: false, recorded: false, why: false, shapes: [], fb: ['', ''], busy: false } : null;
  renderBlunders();
}
function recordBlunder(st, ok) { if (st.recorded) return; st.recorded = true; st.failed = !ok; reschedule(st.it, ok); saveB(); updateCount(); }
async function blunderMove(from, to) {
  const st = curB; if (!st || st.busy) return;
  const it = st.it;
  if (st.done) { const v = taskBoard(st); if (canPlayOn(st, v.ch)) { startPlay(v.ch, it.me); playMove(from, to); } return; } // a move on a finished task goes straight into playing on
  if (!st.canMove || st.why || st.view != null) return;
  const mv = tryMove(st.ch, from, to, isPromo(st.ch, from, to) ? 'q' : undefined);
  if (!mv) return renderBlunders();
  const uci = mv.from + mv.to + (mv.promotion || '');
  const good = (text) => { recordBlunder(st, true); st.done = true; st.canMove = false; st.last = uci; st.fb = ['ok', text]; flash('ok'); renderBlunders(); };
  const bad = (text) => { st.ch.undo(); recordBlunder(st, false); st.fb = ['bad', text]; flash('bad'); renderBlunders(); };
  if (uci === it.best) return good(later('bestMoveYes'));
  if (uci === it.played) return bad(later('gameMove'));
  st.busy = true; st.canMove = false; st.last = uci; st.fb = ['', later('checking')]; renderBlunders();
  let raw = null, e; try { raw = await deepEval(st.ch.fen()); e = pov(raw, it.me === 'white' ? 1 : -1); } catch { e = null; }
  if (curB !== st) return;
  st.busy = false; st.canMove = true; st.last = undefined;
  if (!e) return bad(later('engineUnavailable'));
  if (wc(it.evB) - wc(e) <= 0.12 || it.evB.cp - e.cp <= 80) return good(() => t('goodMove', { ev: fmtEval(e), best: it.bestSan }));
  const pv = linePv(raw), mateN = e.mate != null && e.cp < 0 ? Math.max(1, Math.abs(e.mate)) : 0;
  bad(() => [t('alsoWeak', { san: mv.san, ev: fmtEval(e) }), ' ', ...(replyParts(it.fen, uci, pv, mateN) || [])]);
}
// A finished task whose board shows the player's own turn: the pieces stay free, and a move starts playing on.
const canPlayOn = (st, board) => st.done && engineState !== 'failed' && !board.isGameOver() && colorOf(board) === st.it.me;
// The positions the arrows under the board walk through in a task: the line printed under it.
function taskLine(st) {
  const it = st.it;
  return [{ fen: it.fen, last: it.prev }, ...(st.why ? badLine(it) : goodLine(it)).map((m) => ({ fen: m.after, last: m.from + m.to }))];
}
// What the board shows for a task: a position opened with the arrows, the move from the game with its refutation, or the task itself.
function taskBoard(st) {
  const it = st.it, pos = st.view != null ? taskLine(st)[st.view] : null;
  if (pos) return { ch: new Chess(pos.fen), last: pos.last, shapes: [] };
  if (st.why) { const after = new Chess(it.fen); tryMove(after, it.played.slice(0, 2), it.played.slice(2, 4), it.played[4]); return { ch: after, last: it.played, shapes: it.refute ? [{ orig: it.refute.slice(0, 2), dest: it.refute.slice(2, 4), brush: 'red' }] : [] }; }
  return { ch: st.ch, last: st.last || (st.done ? undefined : it.prev), shapes: st.shapes };
}
// Puts what the game review found for a task into the evaluation cache: the position before the move and the one after it.
function seedItem(it) {
  const s = it.me === 'white' ? 1 : -1, after = runLine(it.fen, [it.played])[0]?.after;
  deepCache.set(it.fen, Promise.resolve({ ...pov(it.evB, s), best: it.best, pv: it.pvB?.length ? it.pvB : [it.best] }));
  if (after) deepCache.set(after, Promise.resolve({ ...pov(it.evA, s), best: it.refute || null, pv: it.pvA?.length ? it.pvA : it.refute ? [it.refute] : [] }));
}
function renderBlunders() {
  if (play) return;
  onUserMove = blunderMove;
  const st = curB, has = B.items.length > 0, running = job && !job.done;
  $('#b-train').hidden = !st; $('#b-actions').hidden = !st;
  $('#b-idle').hidden = !!st || !has || running;
  $('#b-progress').hidden = !job;
  $('#b-summary').hidden = !has;
  $('#b-import').hidden = has && !importOpen;
  if (job) renderProgress();
  if (has) {
    const due = dueItems().length, learned = B.items.filter((i) => !i.due).length;
    $('#b-summary-text').textContent = t('summary', { n: B.items.length, due, learned });
  }
  if (!st) {
    show(new Chess(), { orientation: 'white', movable: false });
    if (has && !running) {
      const next = B.items.filter((i) => i.due).sort((a, b) => a.due - b.due)[0];
      $('#b-idle-text').textContent = next ? t('nextBack', { when: new Date(next.due).toLocaleString(lang === 'ru' ? 'ru' : 'en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) }) : t('allLearned');
      $('#b-again').hidden = !next;
    }
    return;
  }
  const it = st.it;
  seedItem(it);
  const v = taskBoard(st);
  show(v.ch, { orientation: it.me, last: v.last, movable: (st.canMove && !st.why && st.view == null) || canPlayOn(st, v.ch), shapes: v.shapes });
  const tag = (text) => { const t = document.createElement('span'); t.className = 'tag'; t.textContent = text; return t; };
  const eb = [it.opp ? t('against', { opp: it.opp }) : t('game'), tag(t('moveNo', { n: it.moveNo })), tag(t(it.kind === 'mistake' ? 'mistake' : 'blunder'))];
  if (it.sample) { const g = tag(t('sample')); g.className = 'tag review'; eb.push(g); }
  setText($('#b-eyebrow'), ...eb);
  $('#b-prompt').textContent = t(st.done ? (st.failed ? 'rememberMove' : 'fixed') : 'findBetter');
  const how = it.evA.mate != null && it.evA.cp < 0 ? t('howMated', { n: Math.max(1, Math.abs(it.evA.mate)) })
    : it.evB.mate != null && it.evB.cp > 0 ? t('howMissedMate', { n: Math.max(1, Math.abs(it.evB.mate)) })
    : t('howDrop', { b: fmtEval(it.evB), a: fmtEval(it.evA) });
  setText($('#b-detail'), t('youPlayed'), mvTag(it.san), '. ', how);
  // "why my move is bad" explains the move from the game; once the task is over, the best move is explained too
  renderExplain($('#b-explain'), () => (st.why ? explainBad(it) : st.done ? explainGood(it) : []));
  const fb = $('#b-fb'); fb.className = 'fb ' + st.fb[0]; setText(fb, ...say(st.fb[1]));
  $('#b-next').hidden = !st.done;
  $('#b-play').hidden = !st.done || st.ch.isGameOver() || engineState === 'failed';
  $('#b-best').hidden = st.done;
  $('#b-why').textContent = t(st.why ? 'backToPos' : 'whyBad');
  $('#b-best').disabled = st.busy;
  const link = $('#b-link'); link.hidden = !it.link;
  if (it.link) { link.href = it.link; link.textContent = t('gameOn', { site: it.link.startsWith('https://lichess.org/') ? 'Lichess' : 'Chess.com' }); }
}
$('#b-next').onclick = () => nextBlunder();
$('#b-again').onclick = () => nextBlunder(true);
$('#b-why').onclick = () => { if (curB) { curB.why = !curB.why; curB.view = undefined; renderBlunders(); } };
$('#b-best').onclick = () => {
  const st = curB; if (!st || st.busy) return;
  recordBlunder(st, false); st.done = true; st.canMove = false; st.why = false; st.view = undefined;
  st.shapes = [{ orig: st.it.best.slice(0, 2), dest: st.it.best.slice(2, 4), brush: 'green' }];
  st.fb = ['', () => t('betterWas', { san: st.it.bestSan })];
  renderBlunders();
};
$('#b-cancel').onclick = () => { if (job) { job.cancelled = true; job.done = true; renderBlunders(); } };
$('#b-add').onclick = () => { importOpen = !importOpen; renderBlunders(); };
let clearArmed = 0;
$('#b-clear').onclick = (e) => {
  if (now() - clearArmed > 4000) { clearArmed = now(); e.target.textContent = t('clickAgain'); setTimeout(() => { e.target.textContent = t('deleteAll'); }, 4000); return; }
  clearArmed = 0; e.target.textContent = t('deleteAll');
  if (job) job.cancelled = true; job = null; B.items = []; B.games = []; curB = null; saveB(); updateCount(); renderBlunders();
};

/* import form */
const nickEl = $('#nick'), siteEl = $('#site');
nickEl.value = B.nick;
nickEl.oninput = () => { B.nick = nickEl.value.trim(); saveB(); };
const showErr = (text) => { const e = $('#b-err'); e.textContent = text; e.hidden = false; };

// Both sites have a public API that any page may call from the browser without a key.
// Each loader returns the player's newest games that are not analysed yet as one PGN text, oldest first,
// and total: how many games it looked at.
const getOk = async (url) => { const r = await fetch(url); if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status }); return r; };
const getJson = async (url) => (await getOk(url)).json();
// Chess.com: archives are one URL per month the player has games in. Looks back up to six of them.
const CHESSCOM = 'https://api.chess.com/pub/player/';
async function fetchChessCom(nick, limit) {
  const { archives = [] } = await getJson(CHESSCOM + encodeURIComponent(nick.toLowerCase()) + '/games/archives');
  const months = archives.filter((u) => typeof u === 'string' && u.startsWith(CHESSCOM)).slice(-6).reverse();
  const fresh = []; let total = 0;
  for (const url of months) {
    const games = ((await getJson(url)).games || []).filter((g) => g.rules === 'chess' && g.pgn).map((g) => ({ pgn: g.pgn, h: headersOf(g.pgn), t: g.end_time || 0 })).filter((g) => !g.h.FEN);
    total += games.length;
    fresh.push(...games.filter((g) => !B.games.includes(gid(g))));
    if (fresh.length >= limit) break;
  }
  return { total, text: fresh.sort((a, b) => a.t - b.t).slice(-limit).map((g) => g.pgn.trim()).join('\n\n') };
}
// Lichess: one request, newest games first, standard chess only. It asks for enough games to get past the ones analysed earlier.
const LICHESS = 'https://lichess.org/api/games/user/';
async function fetchLichess(nick, limit) {
  const max = Math.min(300, limit + B.games.filter((id) => id.startsWith('https://lichess.org/')).length);
  const r = await getOk(`${LICHESS}${encodeURIComponent(nick)}?max=${max}&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence&clocks=false&evals=false&opening=false`);
  const games = splitPgn(await r.text()).map((pgn) => ({ pgn, h: headersOf(pgn) }));
  const fresh = games.filter((g) => !B.games.includes(gid(g))).slice(0, limit).reverse();
  return { total: games.length, text: fresh.map((g) => g.pgn).join('\n\n') };
}
const SITES = {
  chesscom: { name: 'Chess.com', nick: /^[A-Za-z0-9_-]{3,25}$/, min: 3, max: 25, load: fetchChessCom },
  lichess: { name: 'Lichess', nick: /^[A-Za-z0-9_-]{2,30}$/, min: 2, max: 30, load: fetchLichess },
};
if (!SITES[B.site]) B.site = 'chesscom';
siteEl.value = B.site;
siteEl.onchange = () => { B.site = siteEl.value; saveB(); $('#b-err').hidden = true; };
let loading = false;
async function importByNick() {
  if (loading) return;
  const site = SITES[siteEl.value] || SITES.chesscom, nick = nickEl.value.trim(), limit = +$('#limit').value, btn = $('#b-mine');
  $('#b-err').hidden = true;
  if (!site.nick.test(nick)) return showErr(nick ? t('nickBad', { site: site.name, min: site.min, max: site.max }) : t('nickEmpty', { site: site.name }));
  loading = true; btn.disabled = true; btn.textContent = t('loadingBtn');
  try {
    const { total, text } = await site.load(nick, limit);
    if (!total) showErr(t('noGames', { nick, site: site.name }));
    else if (!text) showErr(t('allAnalyzed'));
    else analyze(text, { nick, limit, sample: false });
  } catch (e) {
    showErr(t(e.status === 404 ? 'notFound' : e.status === 429 ? 'rateLimit' : 'loadFail', { nick, site: site.name }));
  }
  loading = false; btn.disabled = false; btn.textContent = t('analyze');
}
$('#b-form').onsubmit = (e) => { e.preventDefault(); importByNick(); };

const startImport = (text, sample) => analyze(text, { nick: sample ? 'Primer' : nickEl.value, limit: +$('#limit').value, sample });
$('#file').onchange = async (e) => { const f = e.target.files[0]; if (f) startImport(await f.text()); e.target.value = ''; };
const drop = $('#drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = async (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) startImport(await f.text()); };
$('#pgn-go').onclick = () => startImport($('#pgn-text').value);
// a made-up game between two weak engine settings, used only as a labelled example
const SAMPLE_PGN = "[Event \"Пример партии\"]\n[Site \"?\"]\n[Date \"2026.12.13\"]\n[Round \"?\"]\n[White \"Primer\"]\n[Black \"Sopernik\"]\n[Result \"0-1\"]\n\n1. e3 e6 2. b3 d5 3. Bb2 b6 4. c4 dxc4 5. Nf3 cxb3 6. axb3 Nh6 7. b4 a6 8. b5 a5 9. Qc2 Nf5 10. e4 Nd6 11. h4 Nd7 12. h5 h6 13. Nc3 Bb7 14. O-O-O Nc5 15. Nd4 Qf6 16. Nf5 exf5 17. Qa4 O-O-O 18. Qc4 Nxc4 19. Bxc4 fxe4 20. Na4 Qf5 21. g4 Qf4 22. Nc3 e3 23. f3 exd2+ 24. Kb1 Qxc4 25. Rhg1 Bxf3 26. Rg3 Bxd1 27. g5 Bc2+ 28. Ka1 Qa4+ 29. Nxa4 d1=Q+ 30. Ka2 Qb1+ 31. Ka3 Na6+ 32. Nc5 Nb4 33. Nd3 Nxd3# 0-1";
$('#b-sample').onclick = () => startImport(SAMPLE_PGN, true);

/* ---------- routing ---------- */
function route() {
  mode = location.hash === '#blunders' ? 'blunders' : 'tactics';
  play = null; // leaving the play-on mode, whether by its Back button or by a tab
  $('#p-tactics').hidden = mode !== 'tactics'; $('#p-blunders').hidden = mode !== 'blunders'; $('#p-play').hidden = true;
  for (const m of ['tactics', 'blunders']) { const t = $('#tab-' + m); if (m === mode) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); }
  frame.classList.remove('ok', 'bad');
  if (mode === 'tactics') { if (cur) renderTactics(); else if (INDEX) nextPuzzle(); }
  else { if (!curB && B.items.length) nextBlunder(); else renderBlunders(); }
}
addEventListener('hashchange', route);
addEventListener('keydown', (e) => {
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.altKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.preventDefault(); return stepNav(e.key === 'ArrowLeft' ? -1 : 1); }
  if (e.key !== 'Enter' || play || /^(INPUT|TEXTAREA|SELECT|BUTTON|A|SUMMARY)$/.test(e.target.tagName)) return;
  const b = mode === 'tactics' ? $('#t-next') : $('#b-next'); if (!b.hidden) b.click();
});

/* ---------- language switch ---------- */
function applyLang() {
  document.documentElement.lang = lang;
  document.title = t('title');
  $('meta[name="description"]').content = t('desc');
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-t-aria]')) el.setAttribute('aria-label', t(el.dataset.tAria));
  for (const el of document.querySelectorAll('.navbtn')) el.title = t(el.dataset.tAria);
  for (const el of document.querySelectorAll('[data-t-ph]')) el.placeholder = t(el.dataset.tPh);
  for (const o of $('#limit').options) o.textContent = t('nGames', { n: o.value });
  themeEl.replaceChildren(...THEME_KEYS.map((k) => new Option(themeName(k), k)));
  themeEl.value = T.theme;
  for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  renderEngine();
}
for (const b of document.querySelectorAll('.lang button')) {
  b.onclick = () => {
    if (b.dataset.lang === lang) return;
    lang = b.dataset.lang; store.set('ct1.lang', lang);
    applyLang(); $('#b-err').hidden = true;
    if (play) renderPlay(); else if (mode === 'blunders') renderBlunders(); else if (cur) renderTactics(); else show(new Chess(), { orientation: 'white', movable: false });
  };
}

window.ct = { cg, state: () => ({ cur, curB, play, job, T, B, engine, lang }) }; // for poking around in the console
applyLang(); renderStats(0); updateCount();
show(new Chess(), { orientation: 'white', movable: false });
try { const r = await fetch('data/puzzles/index.json'); if (!r.ok) throw new Error('HTTP ' + r.status); INDEX = await r.json(); }
catch { $('#t-fb').textContent = t('puzzlesFailed'); }
route();
