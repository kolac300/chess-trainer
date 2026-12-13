import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js';
import { Chessground } from 'https://cdn.jsdelivr.net/npm/chessground@9.2.1/dist/chessground.min.js';

const $ = (s) => document.querySelector(s);
const now = () => Date.now();
const DAY = 864e5;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return f[a > 10 && a < 20 ? 2 : b === 1 ? 0 : b > 1 && b < 5 ? 1 : 2]; };
const mvTag = (san) => { const s = document.createElement('span'); s.className = 'mv'; s.textContent = san; return s; };
const setText = (el, ...parts) => { el.replaceChildren(...parts.map((p) => (typeof p === 'string' ? document.createTextNode(p) : p))); };

/* ---------- board ---------- */
const frame = $('#frame');
let onUserMove = () => {};
const cg = Chessground($('#board'), {
  coordinates: false,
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
let shownOrientation = '';
function show(ch, { orientation, last, movable, shapes = [] }) {
  cg.set({
    fen: ch.fen(), orientation, turnColor: colorOf(ch), check: ch.inCheck(), lastMove: pair(last),
    movable: { color: movable ? colorOf(ch) : undefined, dests: movable ? destsOf(ch) : new Map() },
    drawable: { autoShapes: shapes },
  });
  if (orientation !== shownOrientation) { shownOrientation = orientation; drawCoords(orientation); }
  const t = $('#turn'); const i = document.createElement('i'); if (ch.turn() === 'b') i.className = 'black';
  setText(t, i, ch.isCheckmate() ? 'Мат' : ch.turn() === 'w' ? 'Ход белых' : 'Ход чёрных');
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
const THEMES = {
  all: ['Все темы', ''],
  mateIn1: ['Мат в 1 ход', 'Проверяй каждый шах: один из них может оказаться матом.'],
  mateIn2: ['Мат в 2 хода', 'Первый ход почти всегда шах или жертва, после которой у короля не остаётся полей.'],
  mateIn3: ['Мат в 3 хода', 'Каждый ход форсированный: шах, жертва или угроза, от которой нет защиты.'],
  backRankMate: ['Мат по последней горизонтали', 'Король заперт своими пешками, и ладья или ферзь ставят мат на последней горизонтали.'],
  smotheredMate: ['Спёртый мат', 'Король зажат своими же фигурами, и мат ставит конь.'],
  hangingPiece: ['Незащищённая фигура', 'Фигуру никто не защищает, и её можно просто забрать.'],
  fork: ['Вилка', 'Одна фигура нападает сразу на две цели, и обе спасти нельзя.'],
  pin: ['Связка', 'Связанная фигура не может уйти, потому что за ней стоит более ценная.'],
  skewer: ['Линейный удар', 'Ценная фигура вынуждена уйти с линии, и ты забираешь ту, что стояла за ней.'],
  discoveredAttack: ['Вскрытое нападение', 'Фигура уходит с линии и открывает удар той, что стояла за ней.'],
  doubleCheck: ['Двойной шах', 'Шах сразу от двух фигур: закрыться или взять нельзя, королю приходится уходить.'],
  deflection: ['Отвлечение', 'Фигуру соперника заставляют бросить поле или линию, которые она защищала.'],
  attraction: ['Завлечение', 'Фигуру соперника заманивают на поле, где её ждёт удар.'],
  capturingDefender: ['Уничтожение защитника', 'Сначала убирается фигура, которая защищает нужное тебе поле.'],
  trappedPiece: ['Ловля фигуры', 'У фигуры нет безопасных отступлений, остаётся на неё напасть.'],
  sacrifice: ['Жертва', 'Материал отдаётся сейчас, чтобы через пару ходов получить больше.'],
  promotion: ['Превращение пешки', 'Пешка проходит в ферзи, и соперник не успевает её остановить.'],
  intermezzo: ['Промежуточный ход', 'Вместо очевидного ответа сначала делается ход с угрозой, на которую приходится отвечать.'],
  quietMove: ['Тихий ход', 'Ход без шаха и взятия, который создаёт неотразимую угрозу.'],
  defensiveMove: ['Точная защита', 'Единственный ход, который отражает все угрозы.'],
  zugzwang: ['Цугцванг', 'У соперника нет полезных ходов: любой ход ухудшает его позицию.'],
  interference: ['Перекрытие', 'Фигура встаёт между двумя фигурами соперника и разрывает их связь.'],
  clearance: ['Освобождение поля', 'Фигура уходит, обычно с темпом, чтобы освободить поле или линию для другой.'],
  xRayAttack: ['Рентген', 'Фигура бьёт или защищает сквозь другую, стоящую на той же линии.'],
};
const T = Object.assign({ rating: 800, n: 0, streak: 0, day: '', today: 0, theme: 'all', sinceReview: 0, seen: {} }, store.get('ct1.tactics', {}));
if (!THEMES[T.theme]) T.theme = 'all';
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
for (const [key, [name]] of Object.entries(THEMES)) themeEl.add(new Option(name, key));
themeEl.value = T.theme;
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
  try { await ensurePool(); } catch { if (!PUZ.size) { $('#t-fb').textContent = 'Не удалось загрузить задачи. Обнови страницу.'; return; } }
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
  const blurb = THEMES[st.p.t][1];
  st.fb = st.failed ? ['', 'Задача вернётся на повторение. ' + blurb] : ['ok', 'Верно. ' + blurb];
}
function tacticsMove(from, to) {
  const st = cur; if (!st || !st.canMove) return;
  const exp = st.p.moves[st.step];
  const promo = isPromo(st.ch, from, to) ? (exp.startsWith(from + to) && exp[4] ? exp[4] : 'q') : undefined;
  const mv = tryMove(st.ch, from, to, promo);
  if (!mv) return renderTactics();
  const uci = mv.from + mv.to + (mv.promotion || '');
  if (uci !== exp && !st.ch.isCheckmate()) {
    st.ch.undo(); recordPuzzle(st, false);
    st.fb = ['bad', 'Не то. Попробуй ещё раз.']; flash('bad');
    return renderTactics();
  }
  st.last = uci; st.step++; st.shapes = [];
  if (st.step >= st.p.moves.length || st.ch.isCheckmate()) {
    recordPuzzle(st, true); finishPuzzle(st); flash('ok');
    return renderTactics();
  }
  st.canMove = false; st.fb = ['ok', 'Так. Продолжай.'];
  renderTactics();
  setTimeout(() => { if (cur === st && !st.solving) playLine(st); }, 450);
}
function tacticsHint() {
  const st = cur; if (!st || !st.canMove) return;
  recordPuzzle(st, false);
  st.shapes = [{ orig: st.p.moves[st.step].slice(0, 2), brush: 'yellow' }];
  st.fb = ['', 'Ходить нужно этой фигурой.'];
  renderTactics();
}
function tacticsSolve() {
  const st = cur; if (!st || st.done || !st.step) return;
  recordPuzzle(st, false); st.canMove = false; st.solving = true;
  const stepOn = () => {
    if (cur !== st) return;
    if (st.step >= st.p.moves.length) { finishPuzzle(st); st.fb = ['', 'Решение показано. ' + THEMES[st.p.t][1]]; return renderTactics(); }
    const u = st.p.moves[st.step];
    tryMove(st.ch, u.slice(0, 2), u.slice(2, 4), u[4]);
    st.last = u; st.step++; st.shapes = [];
    renderTactics();
    setTimeout(stepOn, 800);
  };
  stepOn();
}
function renderTactics() {
  const st = cur; if (!st) return;
  onUserMove = tacticsMove;
  show(st.ch, { orientation: st.me, last: st.last, movable: st.canMove, shapes: st.shapes });
  const eb = $('#t-eyebrow');
  const parts = [(T.theme !== 'all' || st.done) ? THEMES[st.p.t][0] : 'Задача'];
  const r = document.createElement('span'); r.className = 'tag'; r.textContent = st.p.r; parts.push(r);
  if (st.review) { const t = document.createElement('span'); t.className = 'tag review'; t.textContent = 'повторение'; parts.push(t); }
  setText(eb, ...parts);
  $('#t-prompt').textContent = st.done ? (st.failed ? 'Запомни идею' : 'Решено') : 'Найди лучший ход';
  $('#t-detail').textContent = st.done ? '' : 'Ты играешь ' + (st.me === 'white' ? 'белыми' : 'чёрными') + '.';
  const fb = $('#t-fb'); fb.className = 'fb ' + st.fb[0]; fb.textContent = st.fb[1];
  $('#t-next').hidden = !st.done;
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
    const p = this.chain.then(() => this.ready).then(run);
    this.chain = p.catch(() => {});
    return p;
  }
}
const engine = new Engine();
engine.ready.then(
  () => { $('#engine-status').textContent = engine.name || 'Stockfish'; },
  () => { $('#engine-status').textContent = 'Движок не загрузился. Разбор партий недоступен, задачи работают.'; },
);
const wc = (e) => (e.mate != null ? Math.sign(e.cp) : 2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, e.cp)))) - 1);
const fmtEval = (e) => { // e is from the player's point of view
  if (e.mate != null) return e.cp > 0 ? 'мат в ' + Math.max(1, Math.abs(e.mate)) : 'тебе мат в ' + Math.max(1, Math.abs(e.mate));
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
  if (!games.length) { err.textContent = 'В этом тексте нет партий в формате PGN.'; err.hidden = false; return; }
  let me = nick.trim().toLowerCase();
  if (me) {
    games = games.filter((g) => (g.h.White || '').toLowerCase() === me || (g.h.Black || '').toLowerCase() === me);
    if (!games.length) { err.textContent = 'В файле нет партий игрока ' + nick.trim() + '. Проверь ник.'; err.hidden = false; return; }
  } else {
    const cnt = {}; for (const g of games) for (const n of [g.h.White, g.h.Black]) if (n) cnt[n.toLowerCase()] = (cnt[n.toLowerCase()] || 0) + 1;
    me = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || (games[0].h.White || '').toLowerCase();
  }
  games = games.filter((g) => !B.games.includes(gid(g))).slice(-limit);
  if (!games.length) { err.textContent = 'Эти партии уже разобраны.'; err.hidden = false; return; }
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
          evB: b, evA: a, loss, me: myColor === 'w' ? 'white' : 'black', moveNo: Math.floor((k - 1) / 2) + 1,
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
  $('#b-progress-title').textContent = j.failed ? 'Движок не загрузился' : j.done ? 'Разбор закончен' : 'Разбираю партии';
  $('#b-progress-text').textContent = j.failed ? 'Обнови страницу и попробуй ещё раз.'
    : j.done ? `Партий: ${j.total}. Найдено зевков и ошибок: ${j.found}.`
    : `Партия ${j.i} из ${j.total}. Найдено: ${j.found}.`;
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
  const st = curB; if (!st || !st.canMove || st.busy) return;
  const it = st.it;
  const mv = tryMove(st.ch, from, to, isPromo(st.ch, from, to) ? 'q' : undefined);
  if (!mv) return renderBlunders();
  const uci = mv.from + mv.to + (mv.promotion || '');
  const good = (text) => { recordBlunder(st, true); st.done = true; st.canMove = false; st.last = uci; st.fb = ['ok', text]; flash('ok'); renderBlunders(); };
  const bad = (text) => { st.ch.undo(); recordBlunder(st, false); st.fb = ['bad', text]; flash('bad'); renderBlunders(); };
  if (uci === it.best) return good('Верно, это лучший ход.');
  if (uci === it.played) return bad('Это ход из партии. Найди другой.');
  st.busy = true; st.canMove = false; st.last = uci; st.fb = ['', 'Проверяю ход…']; renderBlunders();
  let e; try { e = pov(await engine.eval(st.ch.fen(), DEEP), it.me === 'white' ? 1 : -1); } catch { e = null; }
  if (curB !== st) return;
  st.busy = false; st.canMove = true; st.last = undefined;
  if (!e) return bad('Движок недоступен, сверяю только с лучшим ходом. Попробуй другой ход.');
  if (wc(it.evB) - wc(e) <= 0.12 || it.evB.cp - e.cp <= 80) return good(`Хороший ход (${fmtEval(e)}). Движок выбрал бы ${it.bestSan}.`);
  bad(`${mv.san} тоже слабо: ${fmtEval(e)}. Ищи дальше.`);
}
function renderBlunders() {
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
    $('#b-summary-text').textContent = `Позиций: ${B.items.length}. Повторить: ${due}. Выучено: ${learned}.`;
  }
  if (!st) {
    show(new Chess(), { orientation: 'white', movable: false });
    if (has && !running) {
      const next = B.items.filter((i) => i.due).sort((a, b) => a.due - b.due)[0];
      $('#b-idle-text').textContent = next ? 'Следующая позиция вернётся ' + new Date(next.due).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + '.' : 'Все позиции выучены. Добавь новые партии.';
      $('#b-again').hidden = !next;
    }
    return;
  }
  const it = st.it;
  if (st.why) {
    const after = new Chess(it.fen); tryMove(after, it.played.slice(0, 2), it.played.slice(2, 4), it.played[4]);
    show(after, { orientation: it.me, last: it.played, movable: false, shapes: it.refute ? [{ orig: it.refute.slice(0, 2), dest: it.refute.slice(2, 4), brush: 'red' }] : [] });
  } else show(st.ch, { orientation: it.me, last: st.last || (st.done ? undefined : it.prev), movable: st.canMove, shapes: st.shapes });
  const tag = (text) => { const t = document.createElement('span'); t.className = 'tag'; t.textContent = text; return t; };
  const eb = [it.opp ? 'Против ' + it.opp : 'Партия', tag('ход ' + it.moveNo), tag(it.kind === 'mistake' ? 'ошибка' : 'зевок')];
  if (it.sample) { const t = document.createElement('span'); t.className = 'tag review'; t.textContent = 'пример'; eb.push(t); }
  setText($('#b-eyebrow'), ...eb);
  $('#b-prompt').textContent = st.done ? (st.failed ? 'Запомни ход' : 'Исправлено') : 'Найди ход лучше';
  const how = it.evA.mate != null && it.evA.cp < 0 ? `После него тебе ставят мат в ${Math.max(1, Math.abs(it.evA.mate))}.`
    : it.evB.mate != null && it.evB.cp > 0 ? `А был мат в ${Math.max(1, Math.abs(it.evB.mate))}.`
    : `Оценка упала с ${fmtEval(it.evB)} до ${fmtEval(it.evA)}.`;
  if (st.why) setText($('#b-detail'), 'После ', mvTag(it.san), it.refuteSan ? ' соперник отвечает ' : ' позиция проиграна.', ...(it.refuteSan ? [mvTag(it.refuteSan), '.'] : []));
  else setText($('#b-detail'), 'В партии ты сыграл ', mvTag(it.san), '. ', how);
  const fb = $('#b-fb'); fb.className = 'fb ' + st.fb[0]; fb.textContent = st.fb[1];
  $('#b-next').hidden = !st.done;
  $('#b-best').hidden = st.done;
  $('#b-why').textContent = st.why ? 'Вернуться к позиции' : 'Чем плох мой ход';
  $('#b-best').disabled = st.busy;
  const link = $('#b-link'); link.hidden = !it.link;
  if (it.link) { link.href = it.link; link.textContent = 'Партия на ' + (it.link.startsWith('https://lichess.org/') ? 'Lichess' : 'Chess.com'); }
}
$('#b-next').onclick = () => nextBlunder();
$('#b-again').onclick = () => nextBlunder(true);
$('#b-why').onclick = () => { if (curB) { curB.why = !curB.why; renderBlunders(); } };
$('#b-best').onclick = () => {
  const st = curB; if (!st || st.busy) return;
  recordBlunder(st, false); st.done = true; st.canMove = false; st.why = false;
  st.shapes = [{ orig: st.it.best.slice(0, 2), dest: st.it.best.slice(2, 4), brush: 'green' }];
  st.fb = ['', 'Лучше было ' + st.it.bestSan + '. Позиция вернётся на повторение.'];
  renderBlunders();
};
$('#b-cancel').onclick = () => { if (job) { job.cancelled = true; job.done = true; renderBlunders(); } };
$('#b-add').onclick = () => { importOpen = !importOpen; renderBlunders(); };
let clearArmed = 0;
$('#b-clear').onclick = (e) => {
  if (now() - clearArmed > 4000) { clearArmed = now(); e.target.textContent = 'Нажми ещё раз, чтобы удалить'; setTimeout(() => { e.target.textContent = 'Удалить всё'; }, 4000); return; }
  clearArmed = 0; e.target.textContent = 'Удалить всё';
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
  chesscom: { name: 'Chess.com', nick: /^[A-Za-z0-9_-]{3,25}$/, size: 'от 3 до 25 знаков', load: fetchChessCom },
  lichess: { name: 'Lichess', nick: /^[A-Za-z0-9_-]{2,30}$/, size: 'от 2 до 30 знаков', load: fetchLichess },
};
if (!SITES[B.site]) B.site = 'chesscom';
siteEl.value = B.site;
siteEl.onchange = () => { B.site = siteEl.value; saveB(); $('#b-err').hidden = true; };
let loading = false;
async function importByNick() {
  if (loading) return;
  const site = SITES[siteEl.value] || SITES.chesscom, nick = nickEl.value.trim(), limit = +$('#limit').value, btn = $('#b-mine');
  $('#b-err').hidden = true;
  if (!site.nick.test(nick)) return showErr(nick ? `Ник на ${site.name}: ${site.size}, латинские буквы, цифры, дефис и подчёркивание.` : `Введи свой ник на ${site.name}.`);
  loading = true; btn.disabled = true; btn.textContent = 'Загружаю…';
  try {
    const { total, text } = await site.load(nick, limit);
    if (!total) showErr(`У игрока ${nick} пока нет партий на ${site.name}.`);
    else if (!text) showErr('Все последние партии уже разобраны. Сыграй ещё и возвращайся.');
    else analyze(text, { nick, limit, sample: false });
  } catch (e) {
    showErr(e.status === 404 ? `Игрок ${nick} не найден на ${site.name}. Проверь ник и площадку.`
      : e.status === 429 ? `${site.name} просит подождать. Попробуй через минуту.`
      : `Не удалось загрузить партии с ${site.name}. Проверь интернет и попробуй ещё раз.`);
  }
  loading = false; btn.disabled = false; btn.textContent = 'Разобрать';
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
  $('#p-tactics').hidden = mode !== 'tactics'; $('#p-blunders').hidden = mode !== 'blunders';
  for (const m of ['tactics', 'blunders']) { const t = $('#tab-' + m); if (m === mode) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); }
  frame.classList.remove('ok', 'bad');
  if (mode === 'tactics') { if (cur) renderTactics(); else if (INDEX) nextPuzzle(); }
  else { if (!curB && B.items.length) nextBlunder(); else renderBlunders(); }
}
addEventListener('hashchange', route);
addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || /^(INPUT|TEXTAREA|SELECT|BUTTON|A|SUMMARY)$/.test(e.target.tagName)) return;
  const b = mode === 'tactics' ? $('#t-next') : $('#b-next'); if (!b.hidden) b.click();
});

window.ct = { cg, state: () => ({ cur, curB, job, T, B, engine }) }; // for poking around in the console
renderStats(0); updateCount();
show(new Chess(), { orientation: 'white', movable: false });
try { const r = await fetch('data/puzzles/index.json'); if (!r.ok) throw new Error('HTTP ' + r.status); INDEX = await r.json(); }
catch { $('#t-fb').textContent = 'Не удалось загрузить задачи. Обнови страницу.'; }
route();
