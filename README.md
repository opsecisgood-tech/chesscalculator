# Chess Calculator

Find the best chess move, with the reasons in plain language.

Pick the color you're playing, then make the moves on the board. A banner above the board says whose turn it is, in that side's colors: **Your turn** with the move to play, or **Opponent's turn** while you enter their reply. Stockfish draws the suggestion as an arrow and explains why it works. A strength slider (200–3000 Elo) changes the suggestion from the engine's top choice to a move a player at that level would find. Every move is graded, from Brilliant to Blunder.

Want something other than a fresh game? **Edit board** lets you add, move and remove pieces, or start from an opening or endgame.

New to chess? Open the **Coach** page (`coach.html`, the **Courses** and **Play coach** tabs at the top). Courses teach you step by step with exercises on the board. Play coach is a friendly opponent that explains, in plain words, what each of your moves did and what would have been better. The calculator, the courses and the coach each have their own link, so you can keep them open in separate browser tabs.

Everything runs in your browser. The engine is Stockfish 19 compiled to WebAssembly, so no server is involved and nothing leaves your device.

## Features

- **Your side, your turn.** Choose White or Black; your pieces go at the bottom. Choose who goes first, you or your opponent (New game remembers it). The turn banner turns white or black with the side to move, and shows "You won!", "You lost" or "It's a draw" when the game ends. Your opponent's best move stays hidden unless you peek.
- **Courses 1–6.** Short lessons with exercises you play on the board: 1. How the pieces move (collect stars with each piece), 2. Capturing (pawns capture diagonally, piece values, free pieces), 3. Defending your pieces (spot the attack, move away, protect, block, three ways out of check), 4. Check and checkmate (mate in one, famous mates, stalemate, then checkmate a king that runs away with two rooks, a queen or a rook), 5. Openings (center, develop, castle, mistakes to avoid, the Italian Game, and a move the engine judges), 6. Tactics (fork, pin, skewer, double attack). Wrong moves get a reason ("That's check, but my king can escape to b8"), hints come in steps, and each lesson earns one to three stars.
- **A tutor that adapts.** The coach keeps count of the kinds of mistakes you make in games (leaving pieces unprotected, missing free pieces, missing or allowing checkmate, opening blunders) and recommends the lesson for your weakest spot, on the course map and after a game. After three wins in a row it offers a stronger coach; after three losses, an easier one. It's all rules plus Stockfish in your browser: no AI service, account or server. Progress is saved on your device.
- **Play coach.** A free practice opponent at five levels, from Brand new (it leaves pieces hanging for you to find) to Tough. After each of your moves it tells you what happened in simple terms: a piece you left unprotected, a free piece you missed, a checkmate you could have played or allowed, or praise for a good habit. Its own moves come with warnings about threats against you and chances you have. It pauses after big mistakes so you can try again, gives hints in three steps, and explains check, checkmate and stalemate. A beginner's corner covers piece values, good habits and six checkmate practice positions. Everything runs in your browser.
- **Board layout.** Switch between **Chess.com** (the usual board) and **Duolingo** (the board mirrored left to right, so the king and queen trade places). It's the same game either way: the engine, the moves and the grades don't change, and the choice is remembered.
- **Edit board.** Spare pieces sit above and below the board: drag one onto a square, or tap it and then tap squares. Drag pieces around or off the board, tap one and tap where it goes, or use the bin. Pick who moves next, or start from presets (starting position, just the kings, six openings, four endgames). Castling rights follow the pieces automatically.
- **Interactive board.** Drag and drop or click to move, with legal-move hints, animated moves, a promotion picker and move sounds. Right-click and drag to draw your own arrows; right-click a square to circle it. Shift, Alt and Ctrl change the color.
- **Engine analysis.** Live evaluation bar, depth and speed, up to 5 engine lines, and arrows for the suggested move (amber), the engine's top choice (dashed teal, when they differ) and your opponent's best move (pink, when you peek). Arrows grow out of the piece they move; knight moves bend into an L. Hover an engine line to preview it on the board.
- **Explanations.** The app looks at the position before and after the move and at the engine's line. It names captures and exchanges, forks, pins, skewers, discovered attacks, sacrifices, checks, threats it creates, threats it stops (including mate threats), castling, development, center control, passed pawns, open files and king activity. It also gives the expected reply, the follow-up idea, and how the move compares with the next best option.
- **Strength, 200 to 3000.** At 3000 you get the engine's best move. Lower levels look only as far ahead as a player of that rating usually does, prefer natural moves such as captures and checks, and pick among the engine's sound candidates. A suggestion is never worse than an inaccuracy.
- **Move grades.** Brilliant, Great, Best, Excellent, Good, Book, Interesting (a sound sacrifice that wasn't the most precise move), Inaccuracy, Mistake, Blunder, Missed win and Only move, shown on the board and in the move list. Grades come from the drop in winning chances. A slider in Settings, from Tough to Generous, changes how easily moves earn Brilliant, Great, Best and Book, with a live count for the current game. Bad moves get a sentence on what they allow and what was better. Accuracy for each side, plus the opening name from a built-in book.
- **Game results.** When the game ends, the winner's king gets a crown and the mated king a mate badge (½ badges on both kings for a draw). Stalemate, insufficient material, threefold repetition and the fifty-move rule are all recognised.
- **Looks.** Green, walnut or slate board; glossy or flat move badges (Settings).
- **Game tools.** Move list navigation (arrow keys, Home, End), take back, flip (`F`), play the suggestion (`Space`), FEN and PGN import and export. Your game and settings are saved in the browser.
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
npm test          # unit tests: explanations, grading, Elo model, openings, coach, every lesson exercise
npm run build     # production build in dist/
npm run preview   # serve dist/ locally
```

`npm run dev` and `npm run build` copy the Stockfish files from `node_modules/stockfish` into `public/engine/` first.

## Deploy

`dist/` is a static site that works from any folder, with no special server headers needed. The repository includes `.github/workflows/deploy.yml`, which publishes to GitHub Pages on every push to `claude/affectionate-davinci-dhbk9z` (the repository's default branch). To turn it on, open the repository's **Settings → Pages** and set **Source** to **GitHub Actions**.

## The bookmarklet

Open `bookmarklet.html` on the deployed site (the **Bookmarklet** link at the top of the calculator, or at the bottom on a phone) and drag the gold button to your bookmarks bar. Clicking the bookmark on any page opens a small Chess Calculator window:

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
- Flat move badges and the ½ draw badge: drawn for this project (GPL-3.0)
- Font: Nunito (SIL Open Font License), self-hosted through Fontsource

Because it ships Stockfish, this project's code is licensed under the **GNU GPL v3** (see `LICENSE`).

**Third-party artwork, not covered by the GPL.** The Neo pieces (`src/assets/pieces/neo`), the glossy move badges (`src/assets/badges`) and the crown and mate badges (`src/assets/results`) are chess.com artwork, supplied by the project owner. They belong to chess.com and are not licensed for reuse here. To publish the app without them, replace the piece images in `src/assets/pieces/neo` with a freely licensed set (for example "cburnett" by Colin M.L. Burnett) and set the default badge style in `src/app/settings.ts` to the flat badges, which are free to use.
