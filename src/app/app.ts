/** Wires the board, the engine, the explanations and the panels together. */
import { Chess, validateFen, type PieceSymbol, type Square } from 'chess.js';
import { Engine, type EngineLine } from '../engine/engine';
import { Analyzer, legalCount, type PositionResult } from './analyzer';
import { Editor } from './editor';
import { loadSettings, saveSettings, type BoardLayout, type Settings, type Side } from './settings';
import { Game } from '../core/game';
import { SIDE, fenKey, formatLine, parseUci, pvToSan, START_FEN, turnOf, withTurn } from '../core/chessutil';
import { ELO_MAX, ELO_MIN, THINK_TIMES, candidateCount, levelName, pickMove, type Pick } from '../core/elo';
import { formatScore, lineScore, negate, toWhite, type Score } from '../core/evaluation';
import { describeReply, explainMove, type Explanation, type ReasonKind } from '../core/explain';
import { accuracyFromLosses, gradeMove, type Grade, type GradeResult } from '../core/classify';
import { isBookPosition, openingName } from '../core/openings';
import { gameOutcome, resultMarks, type Outcome } from '../core/result';
import { Board, type Arrow } from '../ui/board';
import { EvalBar } from '../ui/evalbar';
import { GRADE_COLOR, gradeIcon, resultIcon, setBadgeStyle } from '../ui/icons';
import { applyPieces, pieceUrl, type PieceCode } from '../ui/pieces';
import { esc, figurine } from '../ui/notation';
import { playSound } from '../ui/sound';

export type Mode = 'full' | 'embed';

const GAME_KEY = 'chesscalc:game:v1';

const COLORS = {
  pick: '#f4a531',
  engine: '#36b39b',
  line: '#5f95e0',
  them: '#e4657f',
};

const ICON = {
  flip: '<path d="M7.5 3 3 7.5h3.3V17h2.4V7.5H12zM16.5 21l4.5-4.5h-3.3V7h-2.4v9.5H12z"/>',
  start: '<path d="M6 5h2v14H6zM19 5v14l-9-7z"/>',
  back: '<path d="M16 5v14l-9-7z"/>',
  forward: '<path d="M8 5v14l9-7z"/>',
  end: '<path d="M16 5h2v14h-2zM5 5v14l9-7z"/>',
  undo: '<path d="M9.5 6.5V3L3.5 8.5l6 5.5v-3.6c4.7 0 7.9 1.5 10 4.9-.8-4.8-3.7-8.4-10-8.8z"/>',
  gear: '<path d="M10.3 2h3.4l.5 2.6 1.6.9 2.5-.9 1.7 2.9-2 1.8v1.9l2 1.7-1.7 3-2.5-.9-1.6.9-.5 2.6h-3.4l-.5-2.6-1.6-.9-2.5.9-1.7-3 2-1.7V9.3l-2-1.8 1.7-2.9 2.5.9 1.6-.9zM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" transform="translate(0 1)"/>',
  plus: '<path d="M10.6 4h2.8v6.6H20v2.8h-6.6V20h-2.8v-6.6H4v-2.8h6.6z"/>',
  edit: '<path d="M15.2 3.6l5.2 5.2L9.6 19.6 3 21l1.4-6.6zM6.6 15.6l-.6 2.4 2.4-.6z"/>',
};

function svgIcon(path: string, size = 20): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="currentColor">${path}</svg>`;
}

const BRAND_SVG =
  '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="8" fill="var(--board-dark)"/><path d="M2 10a8 8 0 0 1 8-8h6v14H2zM16 16h14v6a8 8 0 0 1-8 8h-6z" fill="var(--board-light)"/><path d="M9 24l13-13" stroke="var(--accent)" stroke-width="3.4" stroke-linecap="round"/><path d="M16.5 10h6.5v6.5" fill="none" stroke="var(--accent)" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const REASON_ICON: Record<ReasonKind, string> = {
  mate: '#',
  material: '+',
  tactic: '!',
  threat: '!?',
  defense: '◆',
  king: 'fig:k',
  development: 'fig:n',
  pawn: 'fig:p',
  activity: 'fig:r',
  plan: '…',
  compare: '=',
};

function reasonMark(kind: ReasonKind, color: 'w' | 'b'): string {
  const m = REASON_ICON[kind];
  if (m.startsWith('fig:')) {
    return `<span class="reason-mark fig-mark" aria-hidden="true"><span class="fig" style="background-image:${pieceUrl(`${color}${m.slice(4)}` as PieceCode)}"></span></span>`;
  }
  return `<span class="reason-mark" aria-hidden="true">${m}</span>`;
}

function compactNumber(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

const THINK_LABEL: Record<Settings['think'], string> = {
  fast: 'Quick (about 1 second)',
  balanced: 'Normal (3 seconds)',
  deep: 'Deep (8 seconds)',
  infinite: 'Keep thinking until I stop it',
};

/** Short, friendly names for the move grades. */
const GRADE_TITLE: Record<Grade, string> = {
  brilliant: 'Brilliant!!',
  great: 'Great move!',
  best: 'Best move',
  excellent: 'Excellent',
  good: 'Good',
  book: 'Book move',
  interesting: 'Interesting',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  miss: 'Missed win',
  forced: 'Only move',
};

/** The grades the generosity slider changes, shown with live counts. */
const GENEROUS_GRADES: Grade[] = ['brilliant', 'great', 'best', 'book'];

function generosityWord(g: number): string {
  if (g < 20) return 'Tough';
  if (g < 40) return 'Strict';
  if (g <= 60) return 'Normal';
  if (g <= 80) return 'Easygoing';
  return 'Generous';
}

const DRAW_REASON: Record<Exclude<Outcome['kind'], 'checkmate'>, string> = {
  stalemate: 'Stalemate: no legal moves left.',
  insufficient: 'Not enough pieces left to checkmate.',
  repetition: 'The same position came up three times.',
  fifty: 'Fifty moves with no capture or pawn move.',
};

/** How the position looks from the player's side, in plain words. */
function casualVerdict(white: Score, side: Side): string {
  const s = side === 'w' ? white : negate(white);
  if (s.mate !== undefined) {
    if (s.mate === 0) return '';
    return s.mate > 0 ? `You've got mate in ${s.mate}!` : `Careful: they have mate in ${-s.mate}.`;
  }
  const cp = s.cp ?? 0;
  const a = Math.abs(cp);
  const you = cp > 0;
  if (a < 35) return "It's about even.";
  if (a < 90) return you ? "You're a little better." : "They're a little better.";
  if (a < 200) return you ? "You're clearly better." : "They're clearly better.";
  if (a < 500) return you ? "You're winning!" : "They're winning.";
  return you ? "You're totally winning!" : "They're totally winning.";
}

export class App {
  private settings: Settings;
  private game = new Game();
  private engine: Engine;
  private analyzer: Analyzer;
  private board!: Board;
  private evalbar!: EvalBar;
  private root: HTMLElement;
  private q = <T extends Element = HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
  private current: PositionResult | null = null;
  private pick: Pick | null = null;
  private pickScore: Score | null = null;
  /** The move the "Play" button and the space bar play right now. */
  private shown: { uci: string; san: string } | null = null;
  private explained: { key: string; value: Explanation } | null = null;
  private grades = new Map<string, GradeResult>();
  private replyText = new Map<string, string>();
  private hoverLine: number | null = null;
  private editor: Editor | null = null;
  private editorProblem: string | null = null;
  private legalByFen: { fen: string; dests: Map<Square, Square[]> } | null = null;
  private restartTimer = 0;

  constructor(
    root: HTMLElement,
    private mode: Mode,
    engineBase: string,
  ) {
    this.root = root;
    this.settings = loadSettings();
    applyPieces();
    setBadgeStyle(this.settings.badges);
    this.engine = new Engine(engineBase);
    this.analyzer = new Analyzer(this.engine);
    this.render();
    this.restoreGame();
    this.bind();
    this.engine.onStatus = (s, detail) => this.showEngineStatus(s, detail);
    this.analyzer.onFocusUpdate = (r) => this.onAnalysis(r);
    this.analyzer.onCacheUpdate = () => this.updateGrades();
    this.refresh({ animate: false });
  }

  /* ================= layout ================= */

  private render() {
    const s = this.settings;
    this.root.className = `app ${this.mode}`;
    this.root.dataset.theme = document.documentElement.dataset.theme = s.theme;
    this.root.innerHTML = `
      <header class="topbar">
        <a class="brand" href="./" aria-label="Chess Calculator home">${BRAND_SVG}<span>Chess Calculator</span></a>
        <span class="engine-state" data-state="loading" role="status">Starting Stockfish…</span>
        <a class="top-link" href="./bookmarklet.html">Bookmarklet</a>
        <button type="button" class="icon-btn" data-act="settings" title="Settings" aria-label="Settings">${svgIcon(ICON.gear)}</button>
      </header>
      <main class="layout">
        <section class="stage" aria-label="Board">
          <div class="turn" role="status" aria-live="polite">
            <span class="turn-piece" aria-hidden="true"></span>
            <span class="turn-text"><strong class="turn-title"></strong><span class="turn-sub"></span></span>
            <span class="turn-actions"></span>
          </div>
          <div class="tray tray-top" role="toolbar" aria-label="Pieces to add"></div>
          <div class="board-frame">
            <div class="evalbar-slot"></div>
            <div class="board-slot"></div>
          </div>
          <div class="tray tray-bottom" role="toolbar" aria-label="Pieces to add"></div>
          <div class="controls" role="toolbar" aria-label="Board controls">
            <button type="button" data-act="flip" title="Flip the board (F)" aria-label="Flip the board">${svgIcon(ICON.flip)}</button>
            <span class="controls-gap"></span>
            <button type="button" data-act="start" title="Go to the start (Home)" aria-label="Go to the start">${svgIcon(ICON.start)}</button>
            <button type="button" data-act="back" title="Back one move (←)" aria-label="Back one move">${svgIcon(ICON.back)}</button>
            <button type="button" data-act="forward" title="Forward one move (→)" aria-label="Forward one move">${svgIcon(ICON.forward)}</button>
            <button type="button" data-act="end" title="Go to the latest move (End)" aria-label="Go to the latest move">${svgIcon(ICON.end)}</button>
            <span class="controls-gap"></span>
            <button type="button" data-act="takeback" title="Undo the last move" aria-label="Undo the last move">${svgIcon(ICON.undo)}</button>
          </div>
        </section>
        <aside class="panel">
          <section class="card game">
            <div class="side-row">
              <span class="side-label" id="side-label">I'm playing</span>
              <div class="seg" role="radiogroup" aria-labelledby="side-label">
                <button type="button" role="radio" data-act="side" data-side="w"><span class="dot w"></span>White</button>
                <button type="button" role="radio" data-act="side" data-side="b"><span class="dot b"></span>Black</button>
              </div>
            </div>
            <div class="side-row">
              <span class="side-label" id="first-label">Who goes first?</span>
              <div class="seg" role="radiogroup" aria-labelledby="first-label">
                <button type="button" role="radio" data-act="first" data-first="me">Me</button>
                <button type="button" role="radio" data-act="first" data-first="them">Opponent</button>
              </div>
            </div>
            <div class="side-row">
              <span class="side-label" id="layout-label">Board layout</span>
              <div class="seg" role="radiogroup" aria-labelledby="layout-label">
                <button type="button" role="radio" data-act="layout" data-layout="standard" title="The usual board: queen on the d-file, king on the e-file">Chess.com</button>
                <button type="button" role="radio" data-act="layout" data-layout="mirrored" title="The board mirrored left to right, so the king and queen trade places">Duolingo</button>
              </div>
            </div>
            <p class="game-note" aria-live="polite"></p>
            <div class="game-actions">
              <button type="button" data-act="new">${svgIcon(ICON.plus, 18)}<span class="lbl">New game</span></button>
              <button type="button" data-act="edit">${svgIcon(ICON.edit, 18)}<span class="lbl">Edit board</span></button>
            </div>
          </section>
          <section class="card suggest" aria-live="polite">
            <div class="suggest-head"><h2 class="suggest-for"></h2><span class="depth"></span><button type="button" class="head-link" data-act="peek" hidden>Hide</button></div>
            <div class="suggest-move"><span class="hero"></span><span class="hero-eval"></span></div>
            <p class="suggest-verdict"></p>
            <ul class="reasons"></ul>
            <p class="suggest-line"></p>
            <p class="arrow-key" hidden><span class="key-pick"></span>This move <span class="key-best"></span>The engine's top pick</p>
            <div class="suggest-actions">
              <button type="button" class="primary" data-act="play" disabled>Play it</button>
              <button type="button" class="ghost" data-act="more" hidden>Tell me more</button>
              <button type="button" class="ghost peek-show" data-act="peek" hidden>Peek at their best move</button>
              <button type="button" data-act="stop" hidden>Stop thinking</button>
            </div>
          </section>
          <section class="card lastmove" hidden></section>
          <section class="card level">
            <div class="level-head">
              <label for="elo">Suggestion strength</label>
              <output id="elo-out" for="elo"></output>
            </div>
            <input id="elo" class="range" type="range" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${s.elo}" aria-describedby="level-name">
            <div class="level-scale" aria-hidden="true"><span>${ELO_MIN}</span><span id="level-name" class="level-name"></span><span>${ELO_MAX}</span></div>
          </section>
          <section class="card moves">
            <div class="moves-head"><h2>Moves</h2><span class="opening"></span></div>
            <div class="accuracy"></div>
            <ol class="move-list"></ol>
          </section>
          <details class="card lines">
            <summary>Engine lines</summary>
            <ol class="line-list"></ol>
          </details>
          <div class="panel-foot">
            <button type="button" class="ghost" data-act="io">Import / export</button>
            <button type="button" class="ghost" data-act="settings">Settings</button>
          </div>
        </aside>
      </main>
      ${this.dialogsHtml()}`;

    this.evalbar = new EvalBar(this.q('.evalbar-slot'));
    this.board = new Board(this.q('.board-slot'), {
      orientation: s.orientation,
      mirrored: s.layout === 'mirrored',
      dests: (from) => (this.editor ? this.editor.dests() : this.dests(from)),
      onMove: (from, to, promo) => this.onBoardMove(from, to, promo),
      onSquareTap: (sq) => (this.editor ? this.editor.tap(sq) : false),
      onFreeMove: (from, to) => this.editor?.freeMove(from, to),
    });
    this.board.animationMs = s.animation ? 200 : 0;
    this.updateLevelLabel();
    this.syncSide();
    this.syncLayout();
  }

  private dialogsHtml(): string {
    const s = this.settings;
    const opt = (v: string, label: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
    const check = (name: keyof Settings, label: string) =>
      `<label class="field check"><input type="checkbox" name="${name}"${s[name] ? ' checked' : ''}> ${label}</label>`;
    return `
      <dialog class="dlg dlg-io" aria-labelledby="io-title">
        <form method="dialog" class="dlg-body">
          <h2 id="io-title">Import or export</h2>
          <label class="field">
            <span>Paste a position (FEN) or a whole game (PGN)</span>
            <textarea name="text" rows="5" spellcheck="false" placeholder="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"></textarea>
          </label>
          <p class="io-error" role="alert"></p>
          <div class="dlg-actions">
            <button type="button" class="primary" data-io="load">Load it</button>
            <button type="button" data-io="copy-fen">Copy position</button>
            <button type="button" data-io="copy-pgn">Copy game</button>
            <button value="close" class="ghost">Close</button>
          </div>
          <label class="field">
            <span>Current position (FEN)</span>
            <input name="fen" readonly>
          </label>
        </form>
      </dialog>
      <dialog class="dlg dlg-settings" aria-labelledby="settings-title">
        <form method="dialog" class="dlg-body">
          <h2 id="settings-title">Settings</h2>
          <h3>Suggestions</h3>
          <label class="field row"><span>Thinking time</span>
            <select name="think">${THINK_TIMES.map((t) => opt(t.id, THINK_LABEL[t.id], s.think)).join('')}</select></label>
          <label class="field row"><span>Arrows</span>
            <select name="arrows">${opt('best', 'Just the suggestion', s.arrows)}${opt('lines', 'All engine lines', s.arrows)}${opt('off', 'No arrows', s.arrows)}</select></label>
          <label class="field row"><span>Engine lines</span>
            <select name="lines">${[1, 2, 3, 4, 5].map((n) => opt(String(n), String(n), String(s.lines))).join('')}</select></label>
          ${check('showOpponent', "Show my opponent's best move too")}
          <h3>Move badges</h3>
          ${check('grades', 'Give every move a badge (Best, Mistake, Blunder…)')}
          <div class="field gen">
            <div class="gen-head"><label for="generosity">How easy badges are to get</label><output class="gen-word" for="generosity"></output></div>
            <input id="generosity" name="generosity" class="range" type="range" min="0" max="100" step="5" value="${s.generosity}">
            <div class="gen-scale" aria-hidden="true"><span>Tough</span><span>Generous</span></div>
            <p class="gen-note">Slide right for more brilliant, great, best and book moves.</p>
            <div class="gen-counts" aria-live="polite"></div>
          </div>
          <label class="field row"><span>Badge style</span>
            <select name="badges">${opt('glossy', 'Glossy', s.badges)}${opt('flat', 'Flat', s.badges)}</select></label>
          <h3>Board</h3>
          <label class="field row"><span>Board colors</span>
            <select name="theme">${opt('green', 'Green', s.theme)}${opt('walnut', 'Walnut', s.theme)}${opt('slate', 'Slate', s.theme)}</select></label>
          ${check('sound', 'Move sounds')}
          ${check('animation', 'Animate pieces')}
          <p class="fine">Engine: <span class="engine-name">Stockfish</span>, running in your browser. Nothing is sent to a server.</p>
          <div class="dlg-actions"><button value="close" class="primary">Done</button></div>
        </form>
      </dialog>`;
  }

  /* ================= events ================= */

  private bind() {
    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!btn || (btn as HTMLButtonElement).disabled) return;
      switch (btn.dataset.act) {
        case 'flip':
          this.board.flip();
          this.settings.orientation = this.board.getOrientation();
          saveSettings(this.settings);
          this.editor?.renderTrays();
          this.updateEvalBar();
          break;
        case 'side':
          this.setSide(btn.dataset.side as Side);
          break;
        case 'first':
          this.setFirst(btn.dataset.first as 'me' | 'them', btn);
          break;
        case 'layout':
          this.setLayout(btn.dataset.layout as BoardLayout);
          break;
        case 'start':
          this.navigate(0);
          break;
        case 'back':
          this.navigate(this.game.cursor - 1);
          break;
        case 'forward':
          this.navigate(this.game.cursor + 1);
          break;
        case 'end':
          this.navigate(this.game.plies.length);
          break;
        case 'takeback':
          if (this.game.takeBack()) this.refresh({ animate: true });
          break;
        case 'play':
          if (this.shown) this.playUci(this.shown.uci);
          break;
        case 'stop':
          this.analyzer.stop();
          break;
        case 'more':
          this.q('.suggest').classList.toggle('expanded');
          this.renderMoreButton();
          break;
        case 'peek':
          this.settings.showOpponent = !this.settings.showOpponent;
          saveSettings(this.settings);
          this.q<HTMLInputElement>('.dlg-settings [name="showOpponent"]').checked = this.settings.showOpponent;
          this.renderAnalysis();
          break;
        case 'new':
          this.newGame(btn);
          break;
        case 'edit':
          this.openEditor();
          break;
        case 'ed-done':
          if (this.editor) {
            this.editorProblem = this.editor.finish();
            this.renderTurn();
          }
          break;
        case 'ed-cancel':
          this.editor?.cancel();
          break;
        case 'io':
          this.openIo();
          break;
        case 'settings':
          this.renderBadgeCounts();
          (this.q('.dlg-settings') as HTMLDialogElement).showModal();
          break;
        case 'goto':
          this.navigate(Number(btn.dataset.ply));
          break;
        case 'line':
          this.playUci(btn.dataset.uci!);
          break;
      }
    });

    const elo = this.q<HTMLInputElement>('#elo');
    elo.addEventListener('input', () => {
      this.settings.elo = Number(elo.value);
      this.updateLevelLabel();
      this.repick();
      window.clearTimeout(this.restartTimer);
      this.restartTimer = window.setTimeout(() => {
        saveSettings(this.settings);
        // Lower ratings need more candidate moves; search again if we have too few.
        const need = Math.min(candidateCount(this.settings.elo, this.settings.lines), legalCount(this.game.fen));
        if (this.current && this.current.multipv < need) this.startAnalysis();
      }, 250);
    });

    const lineList = this.q('.line-list');
    lineList.addEventListener('pointerover', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-rank]');
      const r = li ? Number(li.dataset.rank) : null;
      if (r !== this.hoverLine) {
        this.hoverLine = r;
        this.drawArrows();
      }
    });
    lineList.addEventListener('pointerleave', () => {
      this.hoverLine = null;
      this.drawArrows();
    });

    // Settings apply as soon as they change.
    const sf = this.q<HTMLFormElement>('.dlg-settings form');
    const gen = sf.querySelector<HTMLInputElement>('[name="generosity"]')!;
    gen.addEventListener('input', () => {
      this.settings.generosity = Number(gen.value);
      this.updateGenerosityLabel();
      // Grades come from analysis we already have, so regrading is instant.
      this.grades.clear();
      this.updateGrades();
      this.renderGrades();
      this.renderBadgeCounts();
    });
    this.updateGenerosityLabel();
    sf.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      const s = this.settings;
      const on = (t as HTMLInputElement).checked;
      switch (t.name) {
        case 'think':
          s.think = t.value as Settings['think'];
          this.startAnalysis();
          break;
        case 'lines':
          s.lines = Number(t.value);
          this.startAnalysis();
          break;
        case 'showOpponent':
          s.showOpponent = on;
          this.renderAnalysis();
          break;
        case 'arrows':
          s.arrows = t.value as Settings['arrows'];
          this.drawArrows();
          break;
        case 'theme':
          s.theme = t.value as Settings['theme'];
          this.root.dataset.theme = document.documentElement.dataset.theme = s.theme;
          break;
        case 'badges':
          s.badges = t.value as Settings['badges'];
          setBadgeStyle(s.badges);
          this.renderGrades();
          this.renderResult();
          this.renderAnalysis();
          this.renderBadgeCounts();
          break;
        case 'grades':
          s.grades = on;
          this.renderGrades();
          break;
        case 'sound':
          s.sound = on;
          break;
        case 'animation':
          s.animation = on;
          this.board.animationMs = s.animation ? 200 : 0;
          break;
      }
      saveSettings(s);
    });

    // Import / export.
    const io = this.q<HTMLDialogElement>('.dlg-io');
    io.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-io]');
      if (!b) return;
      const text = io.querySelector('textarea')!;
      const err = io.querySelector('.io-error')!;
      err.textContent = '';
      if (b.dataset.io === 'load') {
        const msg = this.importText(text.value);
        if (msg) err.textContent = msg;
        else {
          io.close();
          requestAnimationFrame(() => (this.q('.panel').scrollTop = 0));
        }
      } else if (b.dataset.io === 'copy-fen') {
        void this.copy(this.game.fen, b);
      } else if (b.dataset.io === 'copy-pgn') {
        void this.copy(this.game.pgn() || '*', b);
      }
    });

    document.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, dialog[open]') || this.editor) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case 'ArrowLeft':
          this.navigate(this.game.cursor - 1);
          break;
        case 'ArrowRight':
          this.navigate(this.game.cursor + 1);
          break;
        case 'Home':
          this.navigate(0);
          break;
        case 'End':
          this.navigate(this.game.plies.length);
          break;
        case 'f':
          this.q<HTMLButtonElement>('[data-act="flip"]').click();
          break;
        case ' ':
          if (t.closest('button, summary')) return;
          if (this.shown) this.playUci(this.shown.uci);
          break;
        default:
          return;
      }
      e.preventDefault();
    });

    if (this.mode === 'embed' && window.parent !== window) {
      const post = () =>
        window.parent.postMessage({ type: 'chesscalc:size', height: Math.ceil(document.documentElement.scrollHeight) }, '*');
      new ResizeObserver(post).observe(this.root);
      post();
    }
  }

  private newGame(btn: HTMLElement) {
    const label = btn.querySelector('.lbl') ?? btn;
    // Two clicks instead of confirm(), which sandboxed frames (the bookmarklet window) may block.
    if (this.game.plies.length > 6 && !this.outcome() && btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      label.textContent = 'Tap again to clear';
      window.setTimeout(() => {
        btn.dataset.armed = '';
        if (btn.isConnected) label.textContent = 'New game';
      }, 3000);
      return;
    }
    btn.dataset.armed = '';
    if (btn.closest('.game')) label.textContent = 'New game';
    // Keep who went first, unless the last game came from Edit board or an import.
    const normalStart = this.game.startFen.split(' ')[0] === START_FEN.split(' ')[0];
    this.game.reset(normalStart ? (withTurn(START_FEN, turnOf(this.game.startFen)) ?? START_FEN) : START_FEN);
    this.engine.newGame();
    this.grades.clear();
    this.refresh({ animate: true });
  }

  private setSide(side: Side) {
    if (this.settings.side === side) return;
    this.settings.side = side;
    // Your pieces go at the bottom.
    this.settings.orientation = side;
    saveSettings(this.settings);
    this.board.setOrientation(side);
    this.editor?.renderTrays();
    this.syncSide();
    this.renderAnalysis();
    this.renderLastMove();
    this.renderMoveList();
  }

  private syncSide() {
    this.root.querySelectorAll<HTMLButtonElement>('[data-act="side"]').forEach((b) => {
      const on = b.dataset.side === this.settings.side;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    this.root.dataset.side = this.settings.side;
    this.editor?.setYou(this.settings.side);
    this.syncFirst();
  }

  /** Chess.com (standard) or Duolingo (mirrored, king and queen trade places). Same game, same moves. */
  private setLayout(layout: BoardLayout) {
    if (this.settings.layout === layout) return;
    this.settings.layout = layout;
    saveSettings(this.settings);
    this.board.setMirrored(layout === 'mirrored');
    this.syncLayout();
    const msg =
      layout === 'mirrored'
        ? 'Duolingo layout: the board is mirrored, so the king and queen trade places. Same game, same moves.'
        : 'Chess.com layout: the usual board, queen on the left of the king for White.';
    this.gameNote(msg);
    window.setTimeout(() => {
      if (this.q('.game-note').textContent === msg) this.gameNote('');
    }, 4500);
  }

  private syncLayout() {
    this.root.querySelectorAll<HTMLButtonElement>('[data-act="layout"]').forEach((b) => {
      const on = b.dataset.layout === this.settings.layout;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  /** Who made (or makes) the first move of this game: you or your opponent. */
  private firstMover(): 'me' | 'them' {
    return turnOf(this.game.startFen) === this.settings.side ? 'me' : 'them';
  }

  private syncFirst() {
    const first = this.firstMover();
    this.root.querySelectorAll<HTMLButtonElement>('[data-act="first"]').forEach((b) => {
      const on = b.dataset.first === first;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    // From the normal starting position, say so when Black is the one starting.
    const note = this.q('.game-note');
    if (note.dataset.kind !== 'warn') {
      const unusual = this.game.startFen.split(' ')[0] === START_FEN.split(' ')[0] && turnOf(this.game.startFen) === 'b';
      note.textContent = unusual ? 'Black moves first in this game. (In regular chess, White always starts.)' : '';
      note.dataset.kind = '';
    }
  }

  private gameNote(text: string) {
    const note = this.q('.game-note');
    note.textContent = text;
    note.dataset.kind = text ? 'warn' : '';
    if (!text) this.syncFirst();
  }

  /** Restarts the game from its starting position with you or your opponent to move first. */
  private setFirst(who: 'me' | 'them', btn: HTMLElement) {
    if (this.firstMover() === who) return;
    const side = this.settings.side;
    const turn: Side = who === 'me' ? side : side === 'w' ? 'b' : 'w';
    const start = withTurn(this.game.startFen, turn);
    if (!start) {
      const mover = turn === 'w' ? 'b' : 'w';
      const msg = `${SIDE[mover]} is in check in this position, so ${SIDE[mover]} has to move first.`;
      this.gameNote(msg);
      window.setTimeout(() => {
        if (this.q('.game-note').textContent === msg) this.gameNote('');
      }, 4000);
      return;
    }
    if (this.game.plies.length > 0 && btn.dataset.armed !== '1') {
      // Two taps instead of confirm(), which sandboxed frames (the bookmarklet window) may block.
      this.root.querySelectorAll<HTMLElement>('[data-act="first"]').forEach((b) => (b.dataset.armed = ''));
      btn.dataset.armed = '1';
      this.gameNote('This restarts the game. Tap again to go ahead.');
      window.setTimeout(() => {
        if (btn.dataset.armed !== '1') return;
        btn.dataset.armed = '';
        this.gameNote('');
      }, 3500);
      return;
    }
    btn.dataset.armed = '';
    this.gameNote('');
    this.game.reset(start);
    this.engine.newGame();
    this.grades.clear();
    this.refresh({ animate: true });
  }

  private async copy(text: string, btn: HTMLElement) {
    const label = btn.textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied!';
    } catch {
      const ta = this.q<HTMLTextAreaElement>('.dlg-io textarea');
      ta.value = text;
      ta.select();
      btn.textContent = 'Selected: press Ctrl+C';
    }
    window.setTimeout(() => (btn.textContent = label), 1500);
  }

  private importText(raw: string): string | null {
    const text = raw.trim();
    if (!text) return 'Paste a FEN or PGN first.';
    if (/^[pnbrqkPNBRQK1-8]+(\/[pnbrqkPNBRQK1-8]+){7}(\s|$)/.test(text)) {
      let fen = text.split(/\s+/).slice(0, 6).join(' ');
      const parts = fen.split(' ');
      // Fill in missing fields so a bare board diagram also works.
      const defaults = ['', 'w', '-', '-', '0', '1'];
      for (let i = parts.length; i < 6; i++) parts.push(defaults[i]);
      fen = parts.join(' ');
      const v = validateFen(fen);
      if (!v.ok) return `That position doesn't work: ${v.error}`;
      this.game.reset(fen);
    } else {
      try {
        this.game.loadPgn(text);
      } catch (e) {
        return `Couldn't read that game: ${(e as Error).message}`;
      }
    }
    this.grades.clear();
    this.engine.newGame();
    this.refresh({ animate: false });
    return null;
  }

  private openIo() {
    const io = this.q<HTMLDialogElement>('.dlg-io');
    io.querySelector<HTMLInputElement>('input[name="fen"]')!.value = this.game.fen;
    io.querySelector('.io-error')!.textContent = '';
    io.showModal();
  }

  /* ================= editor ================= */

  private openEditor() {
    if (this.editor) return;
    this.analyzer.stop();
    this.root.classList.add('editing');
    this.board.freeMode = true;
    this.board.setEngineArrows([]);
    this.board.clearUserDrawings();
    for (const slot of ['grade', 'result-w', 'result-b']) this.board.setBadge(null, '', slot);
    this.board.setPosition(this.game.fen, { animate: false, lastMove: null, check: null });
    const close = () => {
      this.editor?.destroy();
      this.editor?.el.remove();
      this.editor = null;
      this.editorProblem = null;
      this.board.freeMode = false;
      this.root.classList.remove('editing', 'placing');
    };
    this.editor = new Editor(
      this.board,
      { top: this.q('.tray-top'), bottom: this.q('.tray-bottom') },
      this.game.fen,
      (fen) => {
        close();
        this.game.reset(fen);
        this.grades.clear();
        this.engine.newGame();
        this.refresh({ animate: false });
      },
      () => {
        close();
        this.refresh({ animate: false });
      },
    );
    this.editor.setYou(this.settings.side);
    this.editor.onEdit = () => {
      if (!this.editorProblem) return;
      this.editorProblem = null;
      this.renderTurn();
    };
    this.q('.panel').prepend(this.editor.el);
    this.q('.panel').scrollTop = 0;
    this.renderTurn();
    // On a phone the board sits above the panel: keep the board and its trays in view.
    this.q('.turn').scrollIntoView({ block: 'nearest' });
  }

  /* ================= moves ================= */

  private dests(from: Square): Square[] | null {
    const fen = this.game.fen;
    if (!this.legalByFen || this.legalByFen.fen !== fen) {
      const map = new Map<Square, Square[]>();
      for (const m of new Chess(fen).moves({ verbose: true })) {
        const list = map.get(m.from) ?? [];
        if (!list.includes(m.to)) list.push(m.to);
        map.set(m.from, list);
      }
      this.legalByFen = { fen, dests: map };
    }
    return this.legalByFen.dests.get(from) ?? null;
  }

  private onBoardMove(from: Square, to: Square, promo?: PieceSymbol) {
    if (!this.playUci(from + to + (promo ?? ''), false)) {
      // Not legal: put things back.
      this.refresh({ animate: true, analyze: false });
    }
  }

  private playUci(uci: string, animate = true): boolean {
    const ply = this.game.play(uci);
    if (!ply) return false;
    if (this.settings.sound) {
      const after = new Chess(ply.fenAfter);
      playSound(this.outcome() ? 'end' : after.inCheck() ? 'check' : ply.captured ? 'capture' : 'move');
    }
    this.refresh({ animate });
    return true;
  }

  private navigate(n: number) {
    const prev = this.game.cursor;
    if (!this.game.goTo(n)) return;
    if (this.settings.sound && this.game.cursor === prev + 1) {
      const p = this.game.lastPly!;
      playSound(p.captured ? 'capture' : 'move');
    }
    this.refresh({ animate: Math.abs(this.game.cursor - prev) <= 2 });
  }

  private refresh(o: { animate?: boolean; analyze?: boolean } = {}) {
    const fen = this.game.fen;
    const chess = new Chess(fen);
    const last = this.game.lastPly;
    const check = chess.inCheck() ? chess.findPiece({ type: 'k', color: chess.turn() })[0] : null;
    this.board.setPosition(fen, { animate: o.animate, lastMove: last ? [last.from, last.to] : null, check });
    this.renderResult();
    this.renderMoveList();
    this.updateNavButtons();
    this.saveGame();
    if (o.analyze !== false) this.startAnalysis();
    this.updateGrades();
    this.renderTurn();
    // A new position ends any pending "tap again" and old warnings.
    this.root.querySelectorAll<HTMLElement>('[data-act="first"]').forEach((b) => (b.dataset.armed = ''));
    this.gameNote('');
  }

  /** The game's outcome at the current move, or null while it goes on. */
  private outcome(): Outcome | null {
    return gameOutcome(this.game.fens());
  }

  /** Crown, mate and draw badges on the kings once the game is over. */
  private renderResult() {
    const marks = this.editor ? [] : resultMarks(this.game.fen, this.outcome());
    for (const color of ['w', 'b'] as const) {
      const m = marks.find((r) => r.color === color);
      this.board.setBadge(m ? m.square : null, m ? resultIcon(m.kind, 30) : '', `result-${color}`);
    }
  }

  private updateNavButtons() {
    const c = this.game.cursor;
    const n = this.game.plies.length;
    this.q<HTMLButtonElement>('[data-act="start"]').disabled = c === 0;
    this.q<HTMLButtonElement>('[data-act="back"]').disabled = c === 0;
    this.q<HTMLButtonElement>('[data-act="forward"]').disabled = c >= n;
    this.q<HTMLButtonElement>('.controls [data-act="end"]').disabled = c >= n;
    this.q<HTMLButtonElement>('[data-act="takeback"]').disabled = c === 0 || c !== n;
  }

  /* ================= turn banner ================= */

  /** The bar above the board: whose turn it is, in that side's colors. */
  private renderTurn() {
    const el = this.q('.turn');
    const side = this.settings.side;
    let who: string;
    let color: 'w' | 'b' | 'n';
    let title: string;
    let sub = '';
    let actions = '';
    if (this.editor) {
      who = 'edit';
      color = 'n';
      title = 'Editing the board';
      sub = this.editorProblem ?? 'Add, move or remove pieces, then press Done.';
      actions = '<button type="button" class="ghost" data-act="ed-cancel">Cancel</button><button type="button" class="primary" data-act="ed-done">Done</button>';
    } else {
      const fen = this.game.fen;
      const turn = turnOf(fen);
      const outcome = this.outcome();
      if (outcome?.kind === 'checkmate') {
        const won = outcome.winner === side;
        who = won ? 'won' : 'lost';
        color = outcome.winner ?? 'n';
        title = won ? 'You won!' : 'You lost';
        sub = won ? 'Checkmate. Nice one!' : 'Checkmate. Get them next time.';
        actions = '<button type="button" class="primary" data-act="new">Play again</button>';
      } else if (outcome) {
        who = 'draw';
        color = 'n';
        title = "It's a draw";
        sub = DRAW_REASON[outcome.kind];
        actions = '<button type="button" class="primary" data-act="new">Play again</button>';
      } else {
        const mine = turn === side;
        const inCheck = new Chess(fen).inCheck();
        who = mine ? 'you' : 'them';
        color = turn;
        title = mine ? 'Your turn' : "Opponent's turn";
        if (mine) {
          const hint = this.shown ? `${this.settings.elo >= ELO_MAX ? 'Best move' : 'Try'}: ${this.shown.san}` : 'Finding your best move…';
          sub = inCheck ? `You're in check! ${this.shown ? hint : ''}` : hint;
        } else {
          sub = inCheck ? "They're in check. " : '';
          sub += this.settings.showOpponent && this.shown ? `Their best: ${this.shown.san}` : 'Play their move on the board.';
        }
      }
      if (this.game.cursor < this.game.plies.length) {
        sub = 'You are looking at an earlier move.';
        actions = '<button type="button" data-act="end">Back to now</button>';
      }
    }
    if (el.dataset.who !== who || el.dataset.color !== color) {
      // Replay the little pop whenever the turn changes hands.
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
    el.dataset.who = who;
    el.dataset.color = color;
    el.classList.toggle('warn', who === 'edit' && !!this.editorProblem);
    this.q('.turn-piece').style.backgroundImage = color === 'n' ? '' : pieceUrl(`${color}k` as PieceCode);
    this.q('.turn-title').textContent = title;
    this.q('.turn-sub').textContent = sub;
    const act = this.q('.turn-actions');
    if (act.innerHTML !== actions) act.innerHTML = actions;
  }

  /* ================= analysis ================= */

  private startAnalysis() {
    if (this.editor) return;
    const fen = this.game.fen;
    this.current = null;
    this.pick = null;
    this.pickScore = null;
    this.renderAnalysis();
    const think = THINK_TIMES.find((t) => t.id === this.settings.think) ?? THINK_TIMES[1];
    this.analyzer.setFocus({
      fen,
      multipv: candidateCount(this.settings.elo, this.settings.lines),
      movetime: think.ms,
    });
    // Then, in the background, every position of the game so all moves get graded.
    const fens = [this.game.startFen, ...this.game.plies.map((p) => p.fenAfter)];
    this.analyzer.setReviewTargets(fens);
  }

  private onAnalysis(r: PositionResult) {
    if (fenKey(r.fen) !== fenKey(this.game.fen) || this.editor) return;
    this.current = r;
    this.repick();
    if (r.done) this.updateGrades();
  }

  /** Re-derives the suggestion for the current Elo from the analysis we already have. */
  private repick() {
    const r = this.current;
    const fen = this.game.fen;
    if (!r) {
      this.renderAnalysis();
      return;
    }
    const prev = this.pick?.move;
    this.pick = pickMove(fen, this.settings.elo, r.byDepth, r.lines, r.done);
    if (this.pick?.move !== prev) this.pickScore = null;
    if (this.pick) {
      const inLines = r.lines.find((l) => l.pv[0] === this.pick!.move);
      if (inLines) this.pickScore = lineScore(inLines);
      else if (r.moveScores.has(this.pick.move)) this.pickScore = r.moveScores.get(this.pick.move)!;
      else if (r.done) {
        const want = this.pick.move;
        void this.analyzer.scoreMove(fen, want).then((score) => {
          if (score && this.pick?.move === want && fenKey(this.game.fen) === fenKey(fen)) {
            this.pickScore = score;
            this.renderAnalysis();
          }
        });
      }
    }
    this.renderAnalysis();
  }

  private myTurn(): boolean {
    return turnOf(this.game.fen) === this.settings.side;
  }

  private updateEvalBar() {
    const r = this.current;
    const top = r?.lines[0];
    const turn = turnOf(this.game.fen);
    const outcome = this.outcome();
    if (outcome?.kind === 'checkmate') {
      this.evalbar.set(outcome.winner === 'b' ? { mate: -1 } : { mate: 1 }, this.board.getOrientation());
      this.q('.evalbar-label').textContent = outcome.winner === 'b' ? '0-1' : '1-0';
      return;
    }
    if (outcome) {
      this.evalbar.set({ cp: 0 }, this.board.getOrientation());
      this.q('.evalbar-label').textContent = '½';
      return;
    }
    this.evalbar.set(top ? toWhite(lineScore(top), turn) : null, this.board.getOrientation());
  }

  private renderMoreButton() {
    const suggest = this.q('.suggest');
    const more = this.q<HTMLButtonElement>('[data-act="more"]');
    const extra = suggest.querySelectorAll('.reasons li').length > 2 || !!this.q('.suggest-line').textContent;
    more.hidden = !extra;
    more.textContent = suggest.classList.contains('expanded') ? 'Show less' : 'Tell me more';
  }

  private renderAnalysis() {
    const fen = this.game.fen;
    const turn = turnOf(fen);
    const side = this.settings.side;
    const r = this.current;
    this.updateEvalBar();

    const forEl = this.q('.suggest-for');
    const hero = this.q('.hero');
    const heroEval = this.q('.hero-eval');
    const verdictEl = this.q('.suggest-verdict');
    const reasonsEl = this.q('.reasons');
    const lineEl = this.q('.suggest-line');
    const playBtn = this.q<HTMLButtonElement>('[data-act="play"]');
    const stopBtn = this.q<HTMLButtonElement>('[data-act="stop"]');
    const peekShow = this.q<HTMLButtonElement>('.peek-show');
    const peekHide = this.q<HTMLButtonElement>('.head-link[data-act="peek"]');
    const depthEl = this.q('.depth');
    const suggest = this.q('.suggest');

    const searching = this.analyzer.isSearching();
    stopBtn.hidden = !(searching && this.settings.think === 'infinite');
    depthEl.textContent = r && r.depth ? `Depth ${r.depth}` : '';
    depthEl.title = r?.nps ? `${compactNumber(r.nps)} positions per second` : '';
    suggest.classList.toggle('thinking', searching);

    const mine = this.myTurn();
    suggest.dataset.who = mine ? 'you' : 'them';
    this.shown = null;
    hero.innerHTML = '';
    heroEval.textContent = '';
    heroEval.className = 'hero-eval';
    verdictEl.textContent = '';
    reasonsEl.innerHTML = '';
    lineEl.textContent = '';
    playBtn.hidden = false;
    playBtn.disabled = true;
    playBtn.textContent = 'Play it';
    peekShow.hidden = true;
    peekHide.hidden = true;
    this.q('.arrow-key').hidden = true;
    depthEl.hidden = !mine;
    const finish = () => {
      this.renderMoreButton();
      this.renderLines();
      this.drawArrows();
      this.renderTurn();
    };

    const outcome = this.outcome();
    if (outcome) {
      const won = outcome.kind === 'checkmate' && outcome.winner === side;
      suggest.dataset.who = 'over';
      forEl.textContent = 'Game over';
      const title = outcome.kind === 'checkmate' ? (won ? 'You won!' : 'You lost') : 'Draw';
      hero.innerHTML = `<span class="hero-result">${resultIcon(outcome.kind === 'checkmate' ? (won ? 'winner' : outcome.winner === 'w' ? 'checkmate-black' : 'checkmate-white') : 'draw', 40)}${title}</span>`;
      verdictEl.textContent = outcome.kind === 'checkmate' ? `Checkmate. ${SIDE[outcome.winner ?? 'w']} wins.` : DRAW_REASON[outcome.kind];
      playBtn.hidden = true;
      finish();
      return;
    }

    if (!mine && !this.settings.showOpponent) {
      forEl.textContent = 'Their move';
      hero.innerHTML = '<span class="hero-wait">Waiting for them</span>';
      verdictEl.textContent = "Make your opponent's move on the board, and I'll show you the best reply.";
      playBtn.hidden = true;
      peekShow.hidden = false;
      finish();
      return;
    }

    if (mine) forEl.textContent = this.settings.elo >= ELO_MAX ? 'Your best move' : 'Try this';
    else {
      forEl.textContent = 'Their best move';
      peekHide.hidden = false;
    }

    // Your turn: the move for your chosen strength. Their turn: the engine's best.
    let uci: string | null = null;
    let score: Score | null = null;
    if (r && mine && this.pick) {
      uci = this.pick.move;
      score = this.pickScore ?? (this.pick.rank === 0 && r.lines[0]?.pv[0] === uci ? lineScore(r.lines[0]) : null);
    } else if (r && !mine && r.lines[0]) {
      uci = r.lines[0].pv[0];
      score = lineScore(r.lines[0]);
    }

    if (!r || !uci) {
      hero.innerHTML = '<span class="hero-wait">Thinking</span>';
      verdictEl.textContent = this.engine.status === 'error' ? "The engine couldn't start. Try reloading the page." : '';
      finish();
      return;
    }

    const san = pvToSan(fen, [uci], 1)[0] ?? uci;
    this.shown = { uci, san };
    hero.innerHTML = figurine(san, turn);
    if (score) {
      const w = toWhite(score, turn);
      heroEval.textContent = formatScore(w);
      heroEval.classList.add((w.mate ?? w.cp ?? 0) < 0 ? 'neg' : 'pos');
      heroEval.title = 'Evaluation from White’s side';
    }
    playBtn.disabled = false;
    playBtn.textContent = mine ? `Play ${san}` : `Play ${san} for them`;

    // Explanation: recompute only when the move, its score or completion changes.
    const engineBest = r.lines[0];
    const key = `${fenKey(fen)}|${uci}|${score ? formatScore(score) : '?'}|${r.done}|${engineBest?.pv[0]}`;
    if (!this.explained || this.explained.key !== key) {
      const pvLine = r.lines.find((l) => l.pv[0] === uci);
      const last = this.game.lastPly;
      this.explained = {
        key,
        value: explainMove({
          fen,
          uci,
          pv: pvLine?.pv,
          score: score ?? undefined,
          engineBest: engineBest && engineBest.pv[0] !== uci ? { uci: engineBest.pv[0], score: lineScore(engineBest) } : undefined,
          alternatives: r.lines.filter((l) => l.pv[0] !== uci).map((l) => ({ uci: l.pv[0], score: lineScore(l) })),
          lastMove: last ? { to: last.to, captured: last.captured } : undefined,
        }),
      };
    }
    const ex = this.explained.value;
    verdictEl.textContent = score ? casualVerdict(toWhite(score, turn), side) : '';
    reasonsEl.innerHTML = ex.reasons
      .map((x) => `<li data-kind="${x.kind}">${reasonMark(x.kind, turn)}<span>${esc(x.text)}</span></li>`)
      .join('');
    lineEl.innerHTML = ex.line ? `<span class="line-label">What might happen next:</span> ${esc(ex.line)}` : '';
    // Two arrows on the board: say which is which.
    this.q('.arrow-key').hidden = !(mine && engineBest && engineBest.pv[0] !== uci && this.settings.arrows !== 'off');
    finish();
  }

  private renderLines() {
    const list = this.q('.line-list');
    const r = this.current;
    const fen = this.game.fen;
    const turn = turnOf(fen);
    if (!r || !r.lines.length) {
      list.innerHTML = '<li class="empty">Lines show up here while the engine thinks.</li>';
      return;
    }
    const lines = r.lines.slice(0, this.settings.lines);
    list.innerHTML = lines
      .map((l: EngineLine, i) => {
        const s = toWhite(lineScore(l), turn);
        const sans = pvToSan(fen, l.pv, 8);
        const neg = (s.mate ?? s.cp ?? 0) < 0;
        return `<li data-rank="${i}"><button type="button" data-act="line" data-uci="${l.pv[0]}" title="Play ${esc(sans[0] ?? '')}"><span class="line-eval ${neg ? 'neg' : 'pos'}">${formatScore(s)}</span><span class="line-moves">${esc(formatLine(fen, sans))}</span></button></li>`;
      })
      .join('');
  }

  private drawArrows() {
    if (this.editor) return;
    const arrows: Arrow[] = [];
    const r = this.current;
    const mine = this.myTurn();
    if (r && !this.outcome() && this.settings.arrows !== 'off') {
      if (this.hoverLine !== null && r.lines[this.hoverLine]) {
        const pv = r.lines[this.hoverLine].pv;
        const first = parseUci(pv[0]);
        arrows.push({ from: first.from, to: first.to, color: COLORS.line, width: 15, opacity: 0.9 });
        if (pv[1]) {
          const reply = parseUci(pv[1]);
          arrows.push({ from: reply.from, to: reply.to, color: COLORS.line, width: 10, opacity: 0.55, dashed: true });
        }
      } else if (mine || this.settings.showOpponent) {
        const main = this.shown?.uci;
        if (main) {
          const m = parseUci(main);
          arrows.push({ from: m.from, to: m.to, color: mine ? COLORS.pick : COLORS.them, width: 16, opacity: 0.95 });
        }
        const best = r.lines[0];
        if (mine && best && main && best.pv[0] !== main) {
          const m = parseUci(best.pv[0]);
          arrows.push({ from: m.from, to: m.to, color: COLORS.engine, width: 11, opacity: 0.8, dashed: true });
        }
        if (this.settings.arrows === 'lines') {
          r.lines.slice(0, this.settings.lines).forEach((l, i) => {
            if (l.pv[0] === main || i === 0) return;
            const m = parseUci(l.pv[0]);
            arrows.push({ from: m.from, to: m.to, color: COLORS.line, width: 10, opacity: Math.max(0.3, 0.7 - i * 0.12) });
          });
        }
      }
    }
    this.board.setEngineArrows(arrows);
  }

  /* ================= grading ================= */

  private gradeKey(fenBefore: string, uci: string) {
    return `${fenKey(fenBefore)}|${uci}`;
  }

  private usable(fen: string): PositionResult | null {
    const r = this.analyzer.get(fen);
    if (!r || !r.lines.length) return null;
    return r.depth >= 10 || r.done ? r : null;
  }

  private updateGrades() {
    let changed = false;
    for (const ply of this.game.plies) {
      const key = this.gradeKey(ply.fenBefore, ply.uci);
      if (this.grades.has(key)) continue;
      const before = this.usable(ply.fenBefore);
      if (!before) continue;
      const terminal = legalCount(ply.fenAfter) === 0;
      const after = terminal ? null : this.usable(ply.fenAfter);
      if (!terminal && !after) continue;
      const g = gradeMove({
        fenBefore: ply.fenBefore,
        uci: ply.uci,
        before: before.lines,
        after: after?.lines ?? [],
        inBook: isBookPosition(ply.fenAfter),
        generosity: this.settings.generosity / 100,
      });
      if (g) {
        this.grades.set(key, g);
        changed = true;
      }
    }
    if (changed) {
      this.renderGrades();
      if ((this.q('.dlg-settings') as HTMLDialogElement).open) this.renderBadgeCounts();
    } else this.renderLastMove();
  }

  private renderGrades() {
    this.renderMoveList();
    this.renderLastMove();
  }

  private gradeOf(i: number): GradeResult | undefined {
    const p = this.game.plies[i];
    return p ? this.grades.get(this.gradeKey(p.fenBefore, p.uci)) : undefined;
  }

  private updateGenerosityLabel() {
    const g = this.settings.generosity;
    this.q('.gen-word').textContent = generosityWord(g);
    this.q<HTMLInputElement>('#generosity').style.setProperty('--fill', `${g}%`);
  }

  /** How many of the generous grades this game has at the current setting. */
  private renderBadgeCounts() {
    const el = this.q('.gen-counts');
    const counts = new Map<Grade, number>(GENEROUS_GRADES.map((g) => [g, 0]));
    let graded = 0;
    this.game.plies.forEach((_, i) => {
      const g = this.gradeOf(i);
      if (!g) return;
      graded++;
      if (counts.has(g.grade)) counts.set(g.grade, counts.get(g.grade)! + 1);
    });
    if (!graded) {
      el.innerHTML = '<p class="gen-empty">Play a few moves to see how many badges this game gets.</p>';
      return;
    }
    el.innerHTML =
      `<span class="gen-in">In this game:</span>` +
      GENEROUS_GRADES.map(
        (g) => `<span class="gc" title="${GRADE_TITLE[g]}">${gradeIcon(g, 20)}<b>${counts.get(g)}</b><span>${GRADE_TITLE[g].replace(/!+$/, '')}</span></span>`,
      ).join('');
  }

  private renderLastMove() {
    const el = this.q('.lastmove');
    const ply = this.game.lastPly;
    if (!ply || !this.settings.grades || this.editor) {
      el.hidden = true;
      if (!this.editor) this.board.setBadge(null);
      return;
    }
    const you = ply.color === this.settings.side;
    const who = you ? 'You played' : 'They played';
    const g = this.gradeOf(this.game.cursor - 1);
    el.hidden = false;
    if (!g) {
      el.removeAttribute('data-grade');
      el.innerHTML = `<p class="lastmove-wait">${who} ${figurine(ply.san, ply.color)}. Checking it…</p>`;
      this.board.setBadge(null);
      return;
    }
    this.board.setBadge(ply.to, gradeIcon(g.grade, 30));
    const bestSan = pvToSan(ply.fenBefore, [g.bestMove], 1)[0] ?? g.bestMove;
    const text = this.gradeSentence(g, bestSan, ply.fenAfter, you);
    el.innerHTML = `<div class="lastmove-row">${gradeIcon(g.grade, 34)}<div><p class="lastmove-title"><span class="who">${who}</span> ${figurine(ply.san, ply.color)} <span class="grade-word" style="--g:${GRADE_COLOR[g.grade]}">${GRADE_TITLE[g.grade]}</span></p><p class="lastmove-text">${esc(text)}</p></div></div>`;
    el.dataset.grade = g.grade;
  }

  private gradeSentence(g: GradeResult, bestSan: string, fenAfter: string, you: boolean): string {
    switch (g.grade) {
      case 'brilliant':
        return you ? 'You gave up material and it works. Wow!' : 'They gave up material, and it works. Watch out.';
      case 'great':
        return you ? 'The only move that holds. Nicely found!' : 'They found the only move that holds.';
      case 'best':
        return 'Exactly what the engine would play.';
      case 'excellent':
        return `Almost perfect. ${bestSan} was a hair better.`;
      case 'good':
        return `Solid. ${bestSan} was a bit stronger.`;
      case 'book': {
        const name = openingName(this.game.fens());
        return name ? `A known opening move (${name}).` : 'A known opening move.';
      }
      case 'forced':
        return 'There was nothing else to play.';
      case 'interesting':
        return `Risky: it gives up material for activity. ${bestSan} was safer.`;
      default: {
        const after = this.usable(fenAfter);
        const reply = after?.lines[0]?.pv[0];
        let replyText = '';
        if (reply) {
          const k = `${fenKey(fenAfter)}|${reply}`;
          if (!this.replyText.has(k)) this.replyText.set(k, describeReply(fenAfter, reply, lineScore(after!.lines[0])));
          replyText = this.replyText.get(k)!;
        }
        if (g.grade === 'miss') {
          return you ? `So close! ${bestSan} would have kept you winning.` : `They missed ${bestSan}. Phew!`;
        }
        if (you) {
          const start = g.grade === 'inaccuracy' ? 'Not quite.' : g.grade === 'mistake' ? 'Oops.' : 'Ouch!';
          return `${start}${replyText ? ` That lets them play ${replyText}.` : ''} ${bestSan} was the move.`;
        }
        const start = g.grade === 'inaccuracy' ? 'A small slip.' : g.grade === 'mistake' ? 'They slipped up!' : 'Big blunder by them!';
        return `${start}${replyText ? ` Now you can play ${replyText}.` : ` They should have played ${bestSan}.`}`;
      }
    }
  }

  /* ================= move list ================= */

  private renderMoveList() {
    const list = this.q('.move-list');
    const plies = this.game.plies;
    const startTurn = turnOf(this.game.startFen);
    const startNo = parseInt(this.game.startFen.split(' ')[5] || '1', 10) || 1;
    let html = '';
    let i = 0;
    let no = startNo;
    const cell = (idx: number) => {
      const p = plies[idx];
      const g = this.settings.grades ? this.gradeOf(idx) : undefined;
      const cur = idx === this.game.cursor - 1 ? ' current' : '';
      const icon = g && g.grade !== 'excellent' && g.grade !== 'good' ? gradeIcon(g.grade, 16) : '';
      return `<button type="button" class="mv${cur}" data-act="goto" data-ply="${idx + 1}"${g ? ` data-grade="${g.grade}" title="${GRADE_TITLE[g.grade]}"` : ''}>${figurine(p.san, p.color)}${icon}</button>`;
    };
    if (startTurn === 'b' && plies.length) {
      html += `<li><span class="mv-no">${no}.</span><span class="mv empty">…</span>${cell(0)}</li>`;
      i = 1;
      no++;
    }
    for (; i < plies.length; i += 2) {
      html += `<li><span class="mv-no">${no}.</span>${cell(i)}${plies[i + 1] ? cell(i + 1) : ''}</li>`;
      no++;
    }
    list.innerHTML = html || '<li class="empty">No moves yet. Drag a piece to make one.</li>';
    // Keep the current move in view by scrolling the list only (not the page or panel).
    const cur = list.querySelector<HTMLElement>('.current');
    if (cur) {
      const top = cur.offsetTop; // the list is the offset parent (position: relative)
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - cur.offsetHeight) {
        list.scrollTop = top - list.clientHeight / 2;
      }
    } else if (this.game.cursor === 0) list.scrollTop = 0;

    const name = openingName(this.game.fens());
    this.q('.opening').textContent = name ?? '';

    // Accuracy for you and for them, once enough moves are graded.
    const losses: Record<'w' | 'b', number[]> = { w: [], b: [] };
    plies.forEach((p, idx) => {
      const g = this.gradeOf(idx);
      if (g && g.grade !== 'book' && g.grade !== 'forced') losses[p.color].push(g.loss);
    });
    const side = this.settings.side;
    const opp = side === 'w' ? 'b' : 'w';
    const fmt = (c: 'w' | 'b') => {
      const a = accuracyFromLosses(losses[c]);
      return a !== null ? `${a.toFixed(0)}%` : '–';
    };
    this.q('.accuracy').innerHTML =
      this.settings.grades && losses.w.length + losses.b.length >= 4
        ? `<span>Accuracy</span><span class="acc" data-c="${side}">You ${fmt(side)}</span><span class="acc" data-c="${opp}">Them ${fmt(opp)}</span>`
        : '';
  }

  /* ================= misc ================= */

  private updateLevelLabel() {
    const elo = this.settings.elo;
    this.q('#elo-out').textContent = String(elo);
    this.q('#level-name').textContent = levelName(elo);
    const pct = ((elo - ELO_MIN) / (ELO_MAX - ELO_MIN)) * 100;
    this.q<HTMLInputElement>('#elo').style.setProperty('--fill', `${pct}%`);
  }

  private showEngineStatus(s: string, detail?: string) {
    const el = this.q('.engine-state');
    el.dataset.state = s;
    if (s === 'ready') {
      el.textContent = `${this.engine.name.replace(/\s+\d{6,}.*$/, '')} ready`;
      el.title = this.engine.threads > 1 ? `${this.engine.threads} threads` : '';
      this.q('.engine-name').textContent = this.engine.name;
    } else if (s === 'error') {
      el.textContent = 'Engine failed to start';
      el.title = detail ?? '';
      this.renderAnalysis();
    }
  }

  private saveGame() {
    try {
      localStorage.setItem(GAME_KEY, JSON.stringify(this.game.save()));
    } catch {
      /* storage unavailable */
    }
  }

  private restoreGame() {
    const params = new URLSearchParams(location.search);
    const fen = params.get('fen');
    if (fen && validateFen(fen).ok) {
      this.game.reset(fen);
      return;
    }
    try {
      const raw = localStorage.getItem(GAME_KEY);
      if (raw && this.game.restore(JSON.parse(raw))) return;
    } catch {
      /* ignore */
    }
    this.game.reset(START_FEN);
  }
}
