# Chess Calculator

Find the best chess move, with the reasons in plain language.

Set up any position, by dragging pieces, pasting a FEN or PGN, or using the position editor. Stockfish then suggests the move for the side to move, draws it as an arrow, and explains why it works. An **Elo thinking** slider (200–3000) changes the suggestion from the engine's top choice to a move a player at that level would find. Every move you play is graded, from Brilliant to Blunder.

Everything runs in your browser. The engine is Stockfish 19 compiled to WebAssembly, so no server is involved and nothing leaves your device.

## Features

- **Interactive board.** Drag and drop or click to move, with legal-move hints, animated moves, a promotion picker and move sounds. Right-click and drag to draw your own arrows; right-click a square to circle it. Shift, Alt and Ctrl change the color.
- **Engine analysis.** Live evaluation bar, depth and speed, up to 5 engine lines, and arrows for the suggested move (amber) and the engine's top choice (teal, when they differ). Hover an engine line to preview it on the board.
- **Explanations.** The app looks at the position before and after the move and at the engine's line. It names captures and exchanges, forks, pins, skewers, discovered attacks, sacrifices, checks, threats it creates, threats it stops (including mate threats), castling, development, center control, passed pawns, open files and king activity. It also gives the expected reply, the follow-up idea, and how the move compares with the next best option.
- **Elo thinking, 200 to 3000.** At 3000 you get the engine's best move. Lower levels look only as far ahead as a player of that rating usually does, prefer natural moves such as captures and checks, and pick among the engine's sound candidates. A suggestion is never worse than an inaccuracy.
- **Move grades.** Brilliant, Great, Best, Excellent, Good, Book, Interesting (a sound sacrifice that wasn't the most precise move), Inaccuracy, Mistake, Blunder, Missed win and Only move, shown on the board and in the move list. Grades come from the drop in winning chances. Bad moves get a sentence on what they allow and what was better. Accuracy for each side, plus the opening name from a built-in book.
- **Game results.** When the game ends, the winner's king gets a crown and the mated king a mate badge (½ badges on both kings for a draw). Stalemate, insufficient material, threefold repetition and the fifty-move rule are all recognised.
- **Looks.** Green, walnut or slate board; Neo or Classic pieces; glossy or flat move badges (Settings).
- **Game tools.** Move list navigation (arrow keys, Home, End), take back, flip (`F`), play the suggestion (`Space`), FEN and PGN import and export, a position editor, and "suggest for White only / Black only". Your game and settings are saved in the browser.
- **Bookmarklet.** A floating, draggable, resizable window with the compact app, on any website. See below.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Open the address Vite prints, usually http://localhost:5173.

Other scripts:

```bash
npm test          # unit tests for explanations, grading, Elo model, openings
npm run build     # production build in dist/
npm run preview   # serve dist/ locally
```

`npm run dev` and `npm run build` copy the Stockfish files from `node_modules/stockfish` into `public/engine/` first.

## Deploy

`dist/` is a static site that works from any folder, with no special server headers needed. The repository includes `.github/workflows/deploy.yml`, which publishes to GitHub Pages on every push to `claude/affectionate-davinci-dhbk9z` (the repository's default branch). To turn it on, open the repository's **Settings → Pages** and set **Source** to **GitHub Actions**.

## The bookmarklet

Open `bookmarklet.html` on the deployed site (the **Bookmarklet** link at the top of the app) and drag the gold button to your bookmarks bar. Clicking the bookmark on any page opens a small Chess Calculator window:

- drag the title bar to move it
- use **−** and **+**, or drag the bottom-right corner, to scale it down or up
- **▾** folds it to its title bar, **×** closes it, and clicking the bookmark again hides or shows it
- position, size and your game are remembered

The window is an iframe of `embed.html` from the site the bookmarklet came from, so the engine and saved data work on every page. Sites with a strict `frame-src` content security policy can block it. The bookmarklet does not read the page it opens on; you enter moves yourself.

## How it is built

| Path | What it does |
| --- | --- |
| `src/engine/engine.ts` | UCI client for the Stockfish Web Worker. Streams MultiPV lines and records a snapshot per depth. A new search cleanly replaces an old one. |
| `src/app/analyzer.ts` | Schedules engine work: the position on the board first, then quick background checks of the game's other positions so every move can be graded. Caches results per position. |
| `src/core/explain.ts` | Turns a move plus the engine line into reasons. Uses static exchange evaluation, null-move threat detection, and line, fork and pin geometry. |
| `src/core/elo.ts` | The Elo model: search horizon, error tolerance and preferences per rating. |
| `src/core/classify.ts` | Move grades and accuracy, from win-percentage loss. |
| `src/core/openings.ts` | A compact opening book for names and book moves. |
| `src/ui/board.ts` | The board: dragging, animation, arrows, marks, badges and promotion. It scales to its container. |
| `src/embed/loader.ts` | The self-contained bookmarklet source. |

The engine uses the "lite" single-threaded Stockfish 19 build (about 1.9 MB), which runs on any static host. If the page is cross-origin isolated (served with COOP/COEP headers), the multi-threaded lite build is used instead.

## Credits and license

- [Stockfish](https://stockfishchess.org/) (GPL-3.0), via [stockfish.js](https://github.com/nmrugg/stockfish.js) by Nathan Rugg
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) for move rules
- Classic pieces: the "cburnett" set by Colin M.L. Burnett (GPLv2+ / BSD / GFDL)
- Flat move badges and the ½ draw badge: drawn for this project (GPL-3.0)
- Fonts: Spectral and Atkinson Hyperlegible Next (SIL Open Font License), self-hosted through Fontsource

Because it ships Stockfish, this project's code is licensed under the **GNU GPL v3** (see `LICENSE`).

**Third-party artwork, not covered by the GPL.** The Neo pieces (`src/assets/pieces/neo`), the glossy move badges (`src/assets/badges`) and the crown and mate badges (`src/assets/results`) are chess.com artwork, supplied by the project owner. They belong to chess.com and are not licensed for reuse here. To publish the app without them, delete those folders and switch the defaults in `src/app/settings.ts` to the Classic pieces and flat badges, which are free to use.
