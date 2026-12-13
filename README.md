# Chess trainer

A chess trainer that runs entirely in the browser. The interface is in Russian and English; the switch is
in the page header.

| Tab | What happens |
| --- | --- |
| Tactics | About 25,000 puzzles from the Lichess database, from 400 to 2800 and above, picked close to your trainer rating. 24 themes: mates, forks, pins, deflection, zugzwang and so on. You can jump to any rating instead of climbing there. |
| My mistakes | Pick Chess.com or Lichess and type your username. The page downloads your latest games, runs them through Stockfish, finds your blunders and mistakes and turns each one into a task: find a better move. |

Once a puzzle is solved or a mistake is fixed, "Play on" lets you continue the position against the engine;
its strength follows your trainer rating. In "My mistakes" the board stays free after the answer is shown:
making a move there starts playing on by itself. Each move you make there is graded against the engine's best move
(best, good, inaccuracy, mistake, blunder), the better move is shown as an arrow, and "Hint" shows the best
move before you play. A bar next to the board shows the engine's evaluation from your side, plus meaning you are better (it stays
blank while a puzzle is being solved, so it does not give the answer away). Arrows and circles are drawn on
the board with the right mouse button.

The two arrows in the panel next to the board (and the left and right arrow keys) step back and forward: through the game
played so far when playing on, through the moves of a solved puzzle, and through the printed line in a
mistake task. A move made from an earlier position of yours continues the game from there.

The page also says why a move is bad. From the engine's lines it works out what the opponent does in reply
(takes a piece that was left attacked, forks, mates), what is lost by the end of the line and what the
better move would have won. These sentences come from fixed rules over the engine's lines, so they cover
material and mating threats, not positional ideas.

Puzzles and positions you get wrong come back for review after 10 minutes, then 1, 3, 7 and 16 days.
Progress is kept in the browser (`localStorage`); there is no server side and no account.

Live: https://chess-trenazher.fly.dev (the machine sleeps when idle, so the first page load takes a few seconds).

## Run it

It is a static site, so any static file server pointed at `public/` works:

```
git clone https://github.com/kolac300/chess-trainer
cd chess-trainer
python -m http.server 8000 --directory public
```

Open http://127.0.0.1:8000. Opening `index.html` straight from disk does not work: the browser will not
start the engine worker or load the data files from a `file://` page.

## What is where

- [public/index.html](public/index.html), [public/styles.css](public/styles.css): the page.
- [public/app.js](public/app.js): everything else. The board, the puzzle flow, the rating, spaced
  repetition, loading games from Chess.com and Lichess and the search for blunders and mistakes.
- [public/i18n.js](public/i18n.js): every text of the interface in both languages.
- [public/data/puzzles/](public/data/puzzles/): the puzzle set, one file per 100 rating points, up to 1,000
  puzzles each. Each entry has a position, the solution line, a rating and a theme. `index.json` says how
  many puzzles of each theme a file has; the page downloads only the files near the player's rating.
- [tools/build-puzzles.mjs](tools/build-puzzles.mjs): rebuilds that folder from the Lichess puzzle database.
- [public/engine/](public/engine/): Stockfish 19 Lite, the single-threaded WASM build from
  [stockfish.js](https://github.com/nmrugg/stockfish.js) (npm `stockfish@19.0.1`). It runs in a Web Worker.
- [nginx.conf](nginx.conf), [Dockerfile](Dockerfile), [fly.toml](fly.toml): hosting.

chess.js, chessground and the fonts load from CDNs, so the page needs internet access even when served locally.

Games come from the public APIs of [Chess.com](https://www.chess.com/news/view/published-data-api) and
[Lichess](https://lichess.org/api), which any site may call from the browser without a key. No username is built in: whoever opens the page types
their own, and it is remembered in that browser only. A PGN file from any other source can be loaded instead.

## How blunders and mistakes are found

Each run takes the newest games that have not been analysed yet (5, 10 or 20; on Chess.com it looks back up to six months, on Lichess up to 300 games).
Every position of a game gets a quick engine look (depth 12 or 0.2 s, whichever comes first). A move of
yours that loses a lot is checked again more deeply (depth 16 or 0.9 s). It counts as a blunder when the
engine's estimate of your winning chances drops sharply or the evaluation drops by three pawns or more,
and as a mistake when the drop is smaller: about two thirds of that, or two pawns. Positions that
were already lost, and moves after which you are still clearly winning, are skipped.

## Deploy

The site runs on [Fly.io](https://fly.io) as one small nginx machine.

```
fly deploy --ha=false
```

For your own copy, change `app` in [fly.toml](fly.toml) and run `fly apps create <name>` first.

## Credits and license

- Puzzles: the [Lichess puzzle database](https://database.lichess.org/#puzzles), CC0.
- Engine: [Stockfish](https://stockfishchess.org) in the [stockfish.js](https://github.com/nmrugg/stockfish.js) build, GPL-3.0.
- Board: [chessground](https://github.com/lichess-org/chessground), GPL-3.0, with the cburnett piece set.
- Rules and PGN parsing: [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause.

The code in this repository is under GPL-3.0, see [LICENSE](LICENSE).
