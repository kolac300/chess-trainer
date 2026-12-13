// Builds public/data/puzzles/ from the open Lichess puzzle database (CC0).
//
//   curl -LO https://database.lichess.org/lichess_db_puzzle.csv.zst
//   zstd -d lichess_db_puzzle.csv.zst
//   node tools/build-puzzles.mjs lichess_db_puzzle.csv
//
// The database has millions of puzzles. This keeps the best-liked ones: up to PER_BAND for every 100
// rating points, spread over the themes the trainer knows. Each band goes into its own file (400.json
// holds 400-499 and everything below, the last one holds everything above), and index.json says how
// many puzzles of each theme a band has, so the page only downloads the bands near the player's rating.

import { createReadStream, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const STEP = 100, LOWEST = 400, HIGHEST = 2800, PER_BAND = 1000;
const KEEP = 400;        // candidates kept per band and theme while reading
const MAX_PLIES = 8;     // the opponent's first move plus up to four moves of the solver

// theme -> its share of a band. Common motifs get more puzzles than exotic ones.
const THEMES = {
  mateIn1: 3, mateIn2: 3, mateIn3: 2, backRankMate: 2, smotheredMate: 1,
  hangingPiece: 3, fork: 3, pin: 3, skewer: 3, discoveredAttack: 3, doubleCheck: 2,
  deflection: 2, attraction: 2, capturingDefender: 2, trappedPiece: 2, sacrifice: 2, promotion: 2,
  intermezzo: 1, quietMove: 1, defensiveMove: 1, zugzwang: 1, interference: 1, clearance: 1, xRayAttack: 1,
};

const src = process.argv[2];
if (!src || !src.endsWith('.csv')) { console.error('usage: node tools/build-puzzles.mjs lichess_db_puzzle.csv'); process.exit(1); }
const out = new URL('../public/data/puzzles/', import.meta.url);

const bandOf = (r) => Math.max(LOWEST, Math.min(HIGHEST, Math.floor(r / STEP) * STEP));
const bands = new Map(); // band -> Map(theme -> candidates)
const prune = (list) => { list.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)); list.length = Math.min(list.length, KEEP); };

let read = 0, good = 0;
for await (const line of createInterface({ input: createReadStream(src), crlfDelay: Infinity })) {
  // PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,...
  const [id, fen, moves, rating, deviation, popularity, plays, themes] = line.split(',');
  if (id === 'PuzzleId' || !themes) continue;
  read++;
  const r = +rating, pop = +popularity, n = +plays;
  if (+deviation > 95 || pop < 80 || n < 300) continue;   // the rating is settled and solvers liked the puzzle
  const mv = moves.split(' ');
  if (mv.length < 2 || mv.length > MAX_PLIES || mv.length % 2) continue;
  const known = themes.split(' ').filter((t) => t in THEMES);
  if (!known.length) continue;
  good++;
  const p = { id, fen, moves: mv, r, score: pop + 4 * Math.log10(n), used: false };
  const band = bandOf(r);
  if (!bands.has(band)) bands.set(band, new Map());
  const byTheme = bands.get(band);
  for (const t of known) {
    if (!byTheme.has(t)) byTheme.set(t, []);
    const list = byTheme.get(t);
    list.push(p);
    if (list.length > KEEP * 3) prune(list);
  }
}
if (!good) { console.error('no puzzles found in ' + src); process.exit(1); }

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const index = { step: STEP, total: 0, bands: {} };
for (const band of [...bands.keys()].sort((a, b) => a - b)) {
  const byTheme = bands.get(band);
  for (const list of byTheme.values()) prune(list);
  const picked = [], counts = {};
  // go round the themes, each taking its share of the best puzzles left, until the band is full
  for (let took = true; took && picked.length < PER_BAND;) {
    took = false;
    for (const [t, share] of Object.entries(THEMES)) {
      const list = byTheme.get(t) || [];
      for (let k = 0; k < share && picked.length < PER_BAND; k++) {
        const p = list.find((x) => !x.used);
        if (!p) break;
        p.used = true; took = true;
        picked.push({ id: p.id, fen: p.fen, moves: p.moves, r: p.r, t });
        counts[t] = (counts[t] || 0) + 1;
      }
    }
  }
  picked.sort((a, b) => a.r - b.r || (a.id < b.id ? -1 : 1));
  writeFileSync(new URL(band + '.json', out), '[\n' + picked.map((p) => JSON.stringify(p)).join(',\n') + '\n]\n');
  index.bands[band] = { n: picked.length, themes: counts };
  index.total += picked.length;
  console.log(String(band).padStart(5), String(picked.length).padStart(5), Object.entries(counts).map(([t, c]) => t + ':' + c).join(' '));
}
writeFileSync(new URL('index.json', out), JSON.stringify(index) + '\n');
console.log(`read ${read}, passed the filters ${good}, kept ${index.total} in ${Object.keys(index.bands).length} bands`);
