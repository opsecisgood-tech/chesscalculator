/** Wires the board, the engine, the explanations and the panels together. */
import { Chess, validateFen, type PieceSymbol, type Square } from 'chess.js';
import { Engine, type EngineLine } from '../engine/engine';
import { Analyzer, legalCount, type PositionResult } from './analyzer';
import { Editor } from './editor';
import { LessonPlayer } from './lessons-ui';
import { ChatPanel } from './chat-ui';
import { sentence, type ChatArrow, type ChatContext, type LogEntry } from '../core/chat';
import { loadSettings, saveSettings, type BoardLayout, type Settings, type Side } from './settings';
import { Game, type Ply } from '../core/game';
import { SIDE, fenKey, formatLine, other, parseUci, pvToSan, START_FEN, turnOf, withTurn } from '../core/chessutil';
import {
  PRACTICE,
  botLevel,
  coachFeedback,
  gameOverNote,
  hintFor,
  narrateReply,
  pickBotMove,
  practiceFor,
  simpleWhy,
  type CoachNote,
  type Narration,
} from '../core/coach';
import { SLIP_LIMIT, SKILL_LESSONS, emptyProgress, levelAdvice, parseProgress, recommend, recordGame, recordSlip, type Progress } from '../core/tutor';
import { findLesson } from '../core/lessons';
import { ELO_MAX, ELO_MIN, THINK_TIMES, candidateCount, levelName, pickMove, type Pick } from '../core/elo';
import { formatScore, lineScore, negate, toWhite, type Score } from '../core/evaluation';
import { describeReply, explainMove, type Explanation, type ReasonKind } from '../core/explain';
import { accuracyFromLosses, gradeMove, type Grade, type GradeResult } from '../core/classify';
import { isBookPosition, openingName } from '../core/openings';
import { gameOutcome, resultMarks, type Outcome } from '../core/result';
import { Board, DANGER_COLORS, PEN_COLORS, type Arrow, type Mark, type Tint } from '../ui/board';
import { aimsToDraw, attackOn, dangerRank, kingDanger, type KingDanger } from '../core/danger';
import { EvalBar } from '../ui/evalbar';
import { GRADE_COLOR, gradeIcon, resultIcon, setBadgeStyle } from '../ui/icons';
import { applyPieces, pieceUrl, type PieceCode } from '../ui/pieces';
import { esc, figurine } from '../ui/notation';
import { playSound } from '../ui/sound';

export type Mode = 'full' | 'embed';
/** The calculator (index.html) or the coach (coach.html, with its Courses and Play views). */
export type Page = 'calc' | 'coach';
type View = 'learn' | 'play';

/** Each page keeps its own game. */
const GAME_KEYS: Record<Page, string> = { calc: 'chesscalc:game:v1', coach: 'chesscalc:coach-game:v1' };
const LEARN_KEY = 'chesscalc:learn-closed';
const PROGRESS_KEY = 'chesscalc:progress:v1';

const COLORS = {
  pick: '#f4a531',
  engine: '#36b39b',
  line: '#5f95e0',
  them: '#e4657f',
};

const DANGER = DANGER_COLORS;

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
  pen: '<path d="M4.4 17.9 14.6 7.7H9.3V5.3H18.7v9.4h-2.4V9.4L6.1 19.6z"/><circle cx="5" cy="19" r="2.2"/>',
  close: '<path d="M6.4 4.6 12 10.2l5.6-5.6 1.8 1.8-5.6 5.6 5.6 5.6-1.8 1.8-5.6-5.6-5.6 5.6-1.8-1.8 5.6-5.6-5.6-5.6z"/>',
  bulb: '<path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2zM9 19h6v1.5a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 20.5z"/>',
};

/** King danger worth a strip and arrows. One piece looking near the king is normal chess; the chat still explains it if asked. */
function worthShowing(d: { level: Parameters<typeof dangerRank>[0] }): boolean {
  return dangerRank(d.level) >= 2;
}

/** Drops arrows that repeat an earlier one (same squares), keeping the first. */
function uniqueArrows(list: Arrow[]): Arrow[] {
  const seen = new Set<string>();
  return list.filter((a) => {
    const k = a.from + a.to;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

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
  /** Coach mode: what the coach said about each of your moves, by grade key. */
  private coachNotes = new Map<string, CoachNote>();
  /** Your moves where you chose "Keep going" after a big mistake. */
  private coachGoOn = new Set<string>();
  /** Your moves whose grade never came in: the coach plays on without a word. */
  private coachSkip = new Set<string>();
  private coachWait: { key: string; timer: number } | null = null;
  private botTimer = 0;
  private botFen = '';
  private hint: { fen: string; step: number } | null = null;
  /** After taking a mistake back: the better move, shown on that position. */
  private retry: { fen: string; uci: string; san: string; why: string } | null = null;
  private narrated: { key: string; value: Narration | null } | null = null;
  /** Coach page: the Courses view or the game against the coach. */
  private view: View = 'play';
  private lessons: LessonPlayer | null = null;
  private progress: Progress = emptyProgress();
  /** The finished coach game already counted in the progress. */
  private countedGame = '';
  /** The position the user's own arrows were drawn on. */
  private drawnOn = '';
  /** Smart chat and its arrows (coach page only). */
  private chat: ChatPanel | null = null;
  private chatArrows: { fen: string; arrows: Arrow[] } | null = null;

  constructor(
    root: HTMLElement,
    private mode: Mode,
    engineBase: string,
    private page: Page = 'calc',
  ) {
    this.root = root;
    this.settings = loadSettings();
    this.progress = this.loadProgress();
    if (page === 'coach') this.view = location.hash === '#play' ? 'play' : 'learn';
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
    if (this.inLearn()) {
      if (location.hash !== '#learn') history.replaceState(null, '', '#learn');
      this.board.setOrientation('w');
      this.lessons!.show();
      this.renderTurn();
    } else this.refresh({ animate: false });
  }

  /* ================= layout ================= */

  private render() {
    const s = this.settings;
    this.root.className = `app ${this.mode}`;
    this.root.dataset.theme = document.documentElement.dataset.theme = s.theme;
    this.root.innerHTML = `
      <header class="topbar">
        <a class="brand" href="./" aria-label="Chess Calculator home">${BRAND_SVG}<span>Chess Calculator</span></a>
        ${this.pageTabsHtml()}
        <span class="engine-state" data-state="loading" role="status"><span class="es-text">Starting the engine…</span></span>
        <a class="top-link only-calc" href="./bookmarklet.html">Bookmarklet</a>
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
          <div class="controls only-play" role="toolbar" aria-label="Board controls">
            <button type="button" data-act="flip" title="Flip the board (F)" aria-label="Flip the board">${svgIcon(ICON.flip)}</button>
            <button type="button" class="draw-btn" data-act="draw" aria-pressed="false" title="Draw arrows on the board (D)" aria-label="Draw arrows">${svgIcon(ICON.pen)}<span class="draw-count" hidden></span></button>
            <span class="controls-gap"></span>
            <button type="button" data-act="start" title="Go to the start (Home)" aria-label="Go to the start">${svgIcon(ICON.start)}</button>
            <button type="button" data-act="back" title="Back one move (←)" aria-label="Back one move">${svgIcon(ICON.back)}</button>
            <button type="button" data-act="forward" title="Forward one move (→)" aria-label="Forward one move">${svgIcon(ICON.forward)}</button>
            <button type="button" data-act="end" title="Go to the latest move (End)" aria-label="Go to the latest move">${svgIcon(ICON.end)}</button>
            <span class="controls-gap"></span>
            <button type="button" data-act="takeback" title="Undo the last move" aria-label="Undo the last move">${svgIcon(ICON.undo)}</button>
          </div>
          <div class="draw-bar only-play" role="toolbar" aria-label="Drawing" hidden>
            <span class="draw-tip">Drag on the board to draw an arrow. Tap a square to circle it.</span>
            <span class="pens" role="radiogroup" aria-label="Arrow color">${PEN_COLORS.map(
              (p, i) =>
                `<button type="button" role="radio" class="pen" data-act="pen" data-color="${p.color}" aria-checked="${i === 0}" aria-label="${p.label}" title="${p.label}" style="--pen:${p.color}"></button>`,
            ).join('')}</span>
            <button type="button" class="ghost" data-act="clear-drawings" disabled>Clear</button>
            <button type="button" class="primary" data-act="draw">Done</button>
          </div>
          <div class="king-watch only-play" role="status" aria-live="polite" hidden>
            <span class="kw-icon" aria-hidden="true"></span>
            <div class="kw-body">
              <p class="kw-head"><strong class="kw-title"></strong><button type="button" class="kw-close" data-act="danger-off" title="Hide king danger arrows (Settings can turn them back on)" aria-label="Hide king danger arrows">${svgIcon(ICON.close, 16)}</button></p>
              <p class="kw-text"></p>
              <p class="kw-chance" hidden></p>
            </div>
          </div>
        </section>
        <aside class="panel">
          ${this.page === 'coach' ? '<section class="card lessons only-learn"></section>' : ''}
          <section class="card coach only-coach only-play" aria-live="polite">
            <div class="coach-head">
              <span class="coach-face" aria-hidden="true"></span>
              <div class="coach-id"><h2>Coach</h2><span class="coach-sub"></span></div>
              <span class="coach-dots" aria-hidden="true"><i></i><i></i><i></i></span>
            </div>
            <div class="coach-you"></div>
            <div class="coach-say"></div>
            <div class="coach-actions"></div>
          </section>
          ${this.page === 'coach' ? '<section class="card chat only-coach"></section>' : ''}
          <section class="card game only-play">
            <div class="side-row">
              <span class="side-label" id="side-label">I'm playing</span>
              <div class="seg" role="radiogroup" aria-labelledby="side-label">
                <button type="button" role="radio" data-act="side" data-side="w"><span class="dot w"></span>White</button>
                <button type="button" role="radio" data-act="side" data-side="b"><span class="dot b"></span>Black</button>
              </div>
            </div>
            <div class="coach-level only-coach">
              <div class="side-row"><label class="side-label" for="coach-level">Coach level</label><output class="coach-level-name" for="coach-level"></output></div>
              <input id="coach-level" class="range" type="range" min="0" max="4" step="1" value="${s.coachLevel}" aria-describedby="coach-level-blurb">
              <p class="coach-level-blurb" id="coach-level-blurb"></p>
            </div>
            <div class="side-row only-calc">
              <span class="side-label" id="first-label">Who goes first?</span>
              <div class="seg" role="radiogroup" aria-labelledby="first-label">
                <button type="button" role="radio" data-act="first" data-first="me">Me</button>
                <button type="button" role="radio" data-act="first" data-first="them">Opponent</button>
              </div>
            </div>
            <p class="game-note" aria-live="polite"></p>
            <div class="game-actions">
              <button type="button" data-act="new">${svgIcon(ICON.plus, 18)}<span class="lbl">New game</span></button>
              <button type="button" data-act="edit">${svgIcon(ICON.edit, 18)}<span class="lbl">Edit board</span></button>
            </div>
          </section>
          ${this.learnHtml()}
          <section class="card suggest only-calc" aria-live="polite">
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
          <section class="card lastmove only-calc" hidden></section>
          <section class="card level only-calc">
            <div class="level-head">
              <label for="elo">Suggestion strength</label>
              <output id="elo-out" for="elo"></output>
            </div>
            <input id="elo" class="range" type="range" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${s.elo}" aria-describedby="level-name">
            <div class="level-scale" aria-hidden="true"><span>${ELO_MIN}</span><span id="level-name" class="level-name"></span><span>${ELO_MAX}</span></div>
          </section>
          <section class="card moves only-play">
            <div class="moves-head"><h2>Moves</h2><span class="opening"></span></div>
            <div class="accuracy"></div>
            <ol class="move-list"></ol>
          </section>
          <details class="card lines only-calc">
            <summary>Engine lines</summary>
            <ol class="line-list"></ol>
          </details>
          <div class="panel-foot only-play">
            <button type="button" class="ghost" data-act="io">Import / export</button>
            <a class="ghost-btn foot-link only-calc" href="./bookmarklet.html">Bookmarklet</a>
          </div>
        </aside>
      </main>
      ${this.dialogsHtml()}`;

    this.evalbar = new EvalBar(this.q('.evalbar-slot'));
    this.board = new Board(this.q('.board-slot'), {
      orientation: s.orientation,
      mirrored: s.layout === 'mirrored',
      dests: (from) => (this.inLearn() ? this.lessons!.dests(from) : this.editor ? this.editor.dests() : this.dests(from)),
      onMove: (from, to, promo) => (this.inLearn() ? this.lessons!.move(from, to, promo) : this.onBoardMove(from, to, promo)),
      onSquareTap: (sq) => (this.editor ? this.editor.tap(sq) : false),
      onFreeMove: (from, to) => this.editor?.freeMove(from, to),
    });
    this.board.animationMs = s.animation ? 200 : 0;
    this.board.onDrawingsChange = (n) => this.syncDrawing(n);
    if (this.page === 'coach') {
      this.lessons = new LessonPlayer(this.q('.lessons'), {
        board: this.board,
        sound: (kind) => {
          if (this.settings.sound) playSound(kind);
        },
        bestMove: (fen, ms) => this.engineBest(fen, ms),
        judge: (fen, uci) => this.engineJudge(fen, uci),
        progress: () => this.progress,
        saveProgress: (p) => this.saveProgress(p),
        changed: () => {
          this.renderTurn();
          this.chat?.positionChanged();
        },
      });
      this.chat = new ChatPanel(this.q('.chat'), {
        context: () => this.chatContext(),
        engineBusy: () => this.analyzer.isBusy(),
        showArrows: (a) => this.showChatArrows(a),
      });
      this.chat.setView(this.view);
    }
    this.updateLevelLabel();
    this.updateCoachLevel();
    this.syncMode();
    this.syncSide();
    this.syncLayout();
  }

  /** Links between the pages: each one can also open in its own browser tab. */
  private pageTabsHtml(): string {
    if (this.mode === 'embed') return '';
    const tab = (id: string, href: string, label: string, title: string) =>
      `<a class="page-tab" data-tab="${id}" href="${href}" title="${title}">${label}</a>`;
    return `<nav class="seg page-tabs" aria-label="Pages">
      ${tab('calc', './', 'Calculator', "Get the best move for a game you're playing somewhere else")}
      ${tab('learn', './coach.html#learn', 'Courses', 'Lessons from how the pieces move to checkmate attacks and defence')}
      ${tab('play', './coach.html#play', 'Play<span class="tab-extra"> coach</span>', 'Play against the coach and learn as you go')}
    </nav>`;
  }

  /** The beginner's corner in coach mode: the rules that matter, piece values, habits, practice. */
  private learnHtml(): string {
    let open = false;
    try {
      open = localStorage.getItem(LEARN_KEY) === '0';
    } catch {
      /* storage unavailable */
    }
    const values: [PieceCode, number, string][] = [
      ['wp', 1, 'Pawn'],
      ['wn', 3, 'Knight'],
      ['wb', 3, 'Bishop'],
      ['wr', 5, 'Rook'],
      ['wq', 9, 'Queen'],
    ];
    return `
          <details class="card learn only-coach only-play"${open ? ' open' : ''}>
            <summary>New to chess? Start here</summary>
            <div class="learn-body">
              <p class="learn-courses">Want step-by-step lessons with exercises? <a href="#learn">Open the Courses</a></p>
              <h3>How you win</h3>
              <p>Attack the other king so it can't escape. That's <b>checkmate</b>, and it wins the game.</p>
              <dl class="terms">
                <div><dt>Check</dt><dd>A king is under attack. That player must fix it right away: move the king, block the attack, or capture the attacker.</dd></div>
                <div><dt>Checkmate</dt><dd>Check with no way out. Game over!</dd></div>
                <div><dt>Stalemate</dt><dd>The player to move has no legal move but isn't in check. It's a draw, so be careful when you're winning.</dd></div>
              </dl>
              <h3>What the pieces are worth</h3>
              <ul class="values">${values
                .map(([code, n, name]) => `<li><span class="fig" style="background-image:${pieceUrl(code)}"></span><b>${n}</b><span>${name}</span></li>`)
                .join('')}</ul>
              <p>Don't give pieces away for free, and grab the ones I leave unprotected. The king has no points because it can never be taken: keep it safe!</p>
              <h3>Three good habits</h3>
              <ol class="habits">
                <li>Start by moving a middle pawn, like e4 or d4.</li>
                <li>Bring out your knights and bishops.</li>
                <li>Castle early to keep your king safe.</li>
              </ol>
              <p class="fine">Not sure how a piece moves? Tap it, and dots show where it can go.</p>
              <h3>Practice checkmates</h3>
              <p class="fine">You play White. I'll defend as well as I can.</p>
              <div class="practice">${PRACTICE.map((p) => `<button type="button" data-act="practice" data-id="${p.id}">${esc(p.title)}</button>`).join('')}</div>
            </div>
          </details>`;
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
          <h3>Coach</h3>
          ${check('coachPause', 'Stop the game when I make a big mistake, so I can take it back')}
          ${check('coachWarn', 'Point out threats and chances, like a piece I can take')}
          <h3>King safety</h3>
          <label class="field row"><span>Danger arrows</span>
            <select name="danger">${opt('mine', 'Toward my king', s.danger)}${opt('both', 'Toward both kings', s.danger)}${opt('off', 'Off', s.danger)}</select></label>
          <p class="fine">Red shows a move that would checkmate you. Orange shows enemy pieces aiming at your king and the squares around it.</p>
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
          <div class="field row"><span id="layout-label">Layout</span>
            <div class="seg" role="radiogroup" aria-labelledby="layout-label">
              <button type="button" role="radio" data-act="layout" data-layout="standard" title="The usual board: queen on the d-file, king on the e-file">Chess.com</button>
              <button type="button" role="radio" data-act="layout" data-layout="mirrored" title="The board mirrored left to right, so the king and queen trade places">Duolingo</button>
            </div></div>
          <p class="fine">Duolingo mirrors the board, so the king and queen trade places. Same game, same moves.</p>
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
        case 'draw':
          this.setDrawMode(!this.board.isDrawMode());
          break;
        case 'pen':
          this.board.setPenColor(btn.dataset.color!);
          this.syncDrawing(this.board.drawingCount());
          break;
        case 'clear-drawings':
          this.board.clearUserDrawings();
          break;
        case 'danger-off':
          this.settings.danger = 'off';
          saveSettings(this.settings);
          this.q<HTMLSelectElement>('.dlg-settings [name="danger"]').value = 'off';
          this.drawArrows();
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
          if (this.isCoach()) this.coachTakeBack();
          else if (this.game.takeBack()) this.refresh({ animate: true });
          break;
        case 'lx':
          this.lessons?.act(btn.dataset.lxAct!);
          break;
        case 'open-lesson':
          this.openLesson(btn.dataset.id!);
          break;
        case 'level-step':
          this.stepLevel(Number(btn.dataset.step));
          break;
        case 'hint':
          this.nextHint();
          break;
        case 'retry':
          this.coachTakeBack();
          break;
        case 'go-on': {
          const last = this.game.lastPly;
          if (last) this.coachGoOn.add(this.gradeKey(last.fenBefore, last.uci));
          this.coachTick();
          break;
        }
        case 'practice':
          this.startPractice(btn.dataset.id!);
          break;
        case 'again': {
          const p = this.isCoach() ? practiceFor(this.game.startFen) : undefined;
          if (p) this.startPractice(p.id);
          else this.newGame(btn);
          break;
        }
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

    const coachLevel = this.q<HTMLInputElement>('#coach-level');
    coachLevel.addEventListener('input', () => {
      this.settings.coachLevel = Number(coachLevel.value);
      saveSettings(this.settings);
      this.updateCoachLevel();
      this.renderCoach();
      // The coach's turn: think again with the right number of candidate moves.
      if (this.isCoach() && !this.myTurn()) this.startAnalysis();
    });
    const learn = this.q<HTMLDetailsElement>('.learn');
    learn.addEventListener('toggle', () => {
      try {
        localStorage.setItem(LEARN_KEY, learn.open ? '0' : '1');
      } catch {
        /* storage unavailable */
      }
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
        case 'danger':
          s.danger = t.value as Settings['danger'];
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
        case 'coachPause':
          s.coachPause = on;
          this.coachTick();
          break;
        case 'coachWarn':
          s.coachWarn = on;
          this.renderCoach();
          this.drawArrows();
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
      if (t.closest('input, textarea, select, dialog[open]') || this.editor || this.inLearn()) return;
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
        case 'd':
          this.setDrawMode(!this.board.isDrawMode());
          break;
        case 'Escape':
          if (!this.board.isDrawMode()) return;
          this.setDrawMode(false);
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

    if (this.page === 'coach') {
      window.addEventListener('hashchange', () => this.setView(location.hash === '#play' ? 'play' : 'learn'));
    }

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
    if (this.isCoach()) this.game.reset(START_FEN);
    else this.game.reset(normalStart ? (withTurn(START_FEN, turnOf(this.game.startFen)) ?? START_FEN) : START_FEN);
    this.engine.newGame();
    this.grades.clear();
    this.resetCoach();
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
    if (this.isCoach() && !this.editor) {
      this.hint = null;
      this.retry = null;
      this.startAnalysis();
      this.updateNavButtons();
    }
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

  /** Draw mode: presses on the board draw arrows and circles instead of moving pieces. */
  private setDrawMode(on: boolean) {
    if (on && (this.editor || this.inLearn())) return;
    this.board.setDrawMode(on);
    this.root.classList.toggle('draw-on', on);
    this.q('.draw-bar').hidden = !on;
    this.syncDrawing(this.board.drawingCount());
  }

  private syncDrawing(count: number) {
    const on = this.board.isDrawMode();
    const pen = this.board.getPenColor();
    this.q<HTMLButtonElement>('.controls [data-act="draw"]').setAttribute('aria-pressed', String(on));
    this.root.querySelectorAll<HTMLButtonElement>('.pen').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === pen)));
    this.q<HTMLButtonElement>('[data-act="clear-drawings"]').disabled = count === 0;
    const badge = this.q<HTMLElement>('.draw-count');
    badge.hidden = count === 0 || on;
    badge.textContent = String(count);
  }

  private openEditor() {
    if (this.editor) return;
    this.setDrawMode(false);
    this.analyzer.stop();
    this.root.classList.add('editing');
    this.board.freeMode = true;
    this.board.setEngineArrows([]);
    this.board.setTints([]);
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
        this.resetCoach();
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
    // Against the coach you only move your own pieces, on your turn.
    if (this.isCoach() && turnOf(fen) !== this.settings.side) return null;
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
    if (this.inLearn()) return;
    const fen = this.game.fen;
    // Your own arrows belong to the position you drew them on.
    if (fen !== this.drawnOn) {
      this.drawnOn = fen;
      this.board.clearUserDrawings();
      // Smart chat reads the game again after every move.
      this.chat?.positionChanged();
    }
    if (this.retry && this.retry.fen !== fen) this.retry = null;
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
    if (this.inLearn()) return;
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
    const undoable = this.isCoach() ? this.game.plies.some((p) => p.color === this.settings.side) : c > 0;
    this.q<HTMLButtonElement>('[data-act="takeback"]').disabled = !undoable || c !== n;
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
    this.root.dataset.lesson = this.inLearn() ? this.lessons!.state() : '';
    if (this.inLearn()) {
      const b = this.lessons!.banner();
      who = b.tone;
      color = b.tone === 'edit' || b.tone === 'lost' ? 'n' : this.lessons!.side();
      title = b.title;
      sub = b.sub;
      if (b.action) actions = `<button type="button" class="primary" data-act="lx" data-lx-act="${b.action.lx}">${b.action.label}</button>`;
    } else if (this.editor) {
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
        sub = won ? 'Checkmate. Nice one!' : this.isCoach() ? 'Checkmate. Get me next time!' : 'Checkmate. Better luck next time.';
        actions = '<button type="button" class="primary" data-act="again">Play again</button>';
      } else if (outcome) {
        who = 'draw';
        color = 'n';
        title = "It's a draw";
        sub = DRAW_REASON[outcome.kind];
        actions = '<button type="button" class="primary" data-act="again">Play again</button>';
      } else {
        const mine = turn === side;
        const inCheck = new Chess(fen).inCheck();
        who = mine ? 'you' : 'them';
        color = turn;
        title = mine ? 'Your turn' : "Opponent's turn";
        if (this.isCoach()) {
          title = mine ? 'Your turn' : "Coach's turn";
          if (mine) sub = inCheck ? "You're in check! Get your king out of danger." : 'Drag a piece, or tap it to see where it can go.';
          else sub = this.coachPaused() ? 'Paused. Try that move again, or keep going.' : this.coachReviewing() ? 'Looking at your move…' : 'Thinking…';
        } else if (mine) {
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
    if (this.editor || this.inLearn()) return;
    const fen = this.game.fen;
    this.current = null;
    this.pick = null;
    this.pickScore = null;
    this.renderAnalysis();
    if (this.isCoach()) {
      // The coach's turn: enough candidates for its pick, and a quick search. Yours: a hint and a grade.
      this.cancelBot();
      const coachTurn = !this.myTurn();
      this.analyzer.setFocus({
        fen,
        multipv: coachTurn ? botLevel(this.settings.coachLevel).multipv : 3,
        movetime: coachTurn ? 1000 : 2500,
      });
    } else {
      const think = THINK_TIMES.find((t) => t.id === this.settings.think) ?? THINK_TIMES[1];
      this.analyzer.setFocus({
        fen,
        multipv: candidateCount(this.settings.elo, this.settings.lines),
        movetime: think.ms,
      });
    }
    // Then, in the background, every position of the game so all moves get graded.
    const fens = [this.game.startFen, ...this.game.plies.map((p) => p.fenAfter)];
    this.analyzer.setReviewTargets(fens);
  }

  private onAnalysis(r: PositionResult) {
    if (fenKey(r.fen) !== fenKey(this.game.fen) || this.editor || this.inLearn()) return;
    this.current = r;
    this.repick();
    if (r.done) this.updateGrades();
    else if (this.isCoach()) this.coachTick();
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
    if (this.isCoach()) {
      this.shown = null;
      this.renderCoach();
      this.drawArrows();
      this.renderTurn();
      return;
    }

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
    this.renderDanger();
    if (this.editor || this.inLearn()) return;
    const danger = this.dangerDrawings();
    this.board.setTints(danger.tints);
    if (this.isCoach()) {
      const { arrows, marks } = this.coachDrawings();
      const chat = this.chatArrows?.fen === this.game.fen ? this.chatArrows.arrows : [];
      this.board.setEngineArrows(uniqueArrows([...chat, ...arrows, ...danger.arrows]));
      this.board.setEngineMarks(marks);
      return;
    }
    this.board.setEngineMarks([]);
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
    this.board.setEngineArrows(uniqueArrows([...arrows, ...danger.arrows]));
  }

  /* ================= chat ================= */

  /** What the chat knows about the board: the game against the coach, or the lesson. */
  private chatContext(): ChatContext | null {
    if (this.editor) return null;
    const base = { log: [] as LogEntry[], best: null, score: null, opening: null, last: null, reply: null, over: null };
    if (this.inLearn()) {
      const info = this.lessons!.chatInfo();
      return { ...base, view: 'learn', fen: info?.fen ?? this.game.fen, side: info?.side ?? 'w', lesson: info?.lesson ?? null };
    }
    const fen = this.game.fen;
    const side = this.settings.side;
    const played = this.game.plies.slice(0, this.game.cursor);
    const r = this.current && fenKey(this.current.fen) === fenKey(fen) ? this.current : null;
    const top = r && (r.done || r.depth >= 10) ? r.lines[0] : undefined;
    const white = top ? toWhite(lineScore(top), turnOf(fen)) : null;
    const outcome = this.outcome();
    const mine = [...played].reverse().find((p) => p.color === side);
    const lastCoach = [...played].reverse().find((p) => p.color !== side);
    const note = mine ? this.coachNotes.get(this.gradeKey(mine.fenBefore, mine.uci)) : undefined;
    const lastPly = this.game.lastPly;
    const narr = lastPly && lastPly.color !== side ? this.narration() : null;
    let over: string | null = null;
    if (outcome) {
      const end = gameOverNote(fen, outcome, side);
      over = `${sentence(end.title)} ${end.text}`;
    }
    return {
      ...base,
      view: 'play',
      fen,
      side,
      log: played.map((p) => this.logEntry(p, p === lastCoach)),
      best: this.bestHere(),
      score: white && !outcome ? (side === 'w' ? white : negate(white)) : null,
      opening: openingName(this.game.fens()),
      last: mine && note ? { san: mine.san, title: note.title, text: note.text, better: note.better?.san } : null,
      reply: lastPly && narr ? { san: lastPly.san, text: narr.text, why: this.coachWhy(lastPly), alert: narr.alert } : null,
      lesson: null,
      over,
    };
  }

  /** Why the coach played one of its moves, kept for the rest of the game so the chat's log never changes. */
  private whyCache = new Map<string, string>();
  private coachWhy(p: Ply, compute = true): string {
    const key = this.gradeKey(p.fenBefore, p.uci);
    let why = this.whyCache.get(key);
    if (why === undefined && compute) {
      why = simpleWhy(p.fenBefore, p.uci, 'me').text;
      this.whyCache.set(key, why);
    }
    return why ?? '';
  }

  /**
   * One move for the chat's game log, kept short (the model reads it after every move): the coach's
   * verdict on your move, or why it played its own. Only the coach's latest move gets a reason worked
   * out; older ones keep the reason they got then, so a game loaded from storage costs nothing extra.
   */
  private logEntry(p: Ply, latestCoachMove: boolean): LogEntry {
    const you = p.color === this.settings.side;
    let text = '';
    if (you) {
      const n = this.coachNotes.get(this.gradeKey(p.fenBefore, p.uci));
      if (n) text = `${sentence(n.title)}${n.better ? ` Better was ${n.better.san}.` : ''}`;
    } else text = this.coachWhy(p, latestCoachMove);
    if (text.length > 90) text = `${text.slice(0, 87).replace(/\s+\S*$/, '')}…`;
    return { no: parseInt(p.fenBefore.split(' ')[5] ?? '1', 10) || 1, color: p.color, who: you ? 'you' : 'me', san: p.san, note: text };
  }

  /** Arrows from a chat answer, kept until the position changes. */
  private showChatArrows(list: ChatArrow[]) {
    if (this.inLearn() || this.editor) return;
    const color: Record<ChatArrow['kind'], string> = { best: COLORS.pick, danger: DANGER.mate, chance: DANGER.chance };
    this.chatArrows = list.length
      ? { fen: this.game.fen, arrows: list.map((a) => ({ from: a.from, to: a.to, color: color[a.kind], width: 15, opacity: 0.92 })) }
      : null;
    this.drawArrows();
  }

  /* ================= king danger ================= */

  private dangerCache: { key: string; mine: KingDanger | null; theirs: ReturnType<typeof attackOn> } | null = null;

  /** The king-danger picture for the position on the board, or null when it's off or doesn't apply. */
  private dangerNow() {
    if (this.settings.danger === 'off' || this.editor || this.inLearn() || this.outcome()) return null;
    const fen = this.game.fen;
    const side = this.settings.side;
    const key = `${fen}|${side}|${this.settings.danger}|${this.page}`;
    if (this.dangerCache?.key !== key) {
      const mine = kingDanger(fen, side, this.isCoach() ? 'coach' : 'neutral');
      const theirs = this.settings.danger === 'both' ? attackOn(fen, side) : null;
      this.dangerCache = { key, mine, theirs };
    }
    return this.dangerCache;
  }

  /** Arrows toward the kings and tints on the squares around them. Listed strongest first. */
  private dangerDrawings(): { arrows: Arrow[]; tints: Tint[] } {
    const arrows: Arrow[] = [];
    const tints: Tint[] = [];
    const d = this.dangerNow();
    if (!d) return { arrows, tints };
    const mine = d.mine;
    if (mine && worthShowing(mine)) {
      for (const m of mine.mates) arrows.push({ from: m.from, to: m.to, color: DANGER.mate, width: 15, opacity: 0.95 });
      for (const a of aimsToDraw(mine)) arrows.push({ from: a.from, to: a.to, color: DANGER.aim, width: 8, opacity: 0.62 });
      for (const sq of mine.covered) tints.push({ square: sq, color: DANGER.mate, opacity: 0.2 });
      for (const m of mine.mates) tints.push({ square: m.to, color: DANGER.mate, opacity: 0.42 });
    }
    const t = d.theirs;
    if (t) {
      // Your mate in one shows as a gold square, not an arrow: you still get to find the move.
      if (t.mateNow) for (const m of t.mates) tints.push({ square: m.to, color: DANGER.gold, opacity: 0.55 });
      // Like the strip: one piece looking at the king is normal, two or more is an attack worth showing.
      if (new Set(t.aims.map((a) => a.from)).size >= 2) {
        for (const a of aimsToDraw(t, 6, 2)) arrows.push({ from: a.from, to: a.to, color: DANGER.chance, width: 8, opacity: 0.55 });
      }
    }
    return { arrows, tints };
  }

  /** The strip under the board that says how safe your king is. */
  private renderDanger() {
    const el = this.q<HTMLElement>('.king-watch');
    if (!el) return;
    const d = this.dangerNow();
    const mine = d?.mine ?? null;
    const showMine = !!mine && worthShowing(mine);
    const t = d?.theirs ?? null;
    let chance = '';
    if (t?.mateNow) chance = 'You can checkmate right now! Look at the gold square.';
    else if (t && this.myTurn()) {
      const n = new Set(t.aims.map((a) => a.from)).size;
      if (n >= 2) chance = `${n} of your pieces are aiming at the enemy king (green arrows).`;
    }
    if (!showMine && !chance) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.dataset.level = showMine ? mine!.level : 'chance';
    const king = `${this.settings.side}k` as PieceCode;
    this.q<HTMLElement>('.kw-icon').style.backgroundImage = pieceUrl(king);
    this.q('.kw-title').textContent = showMine ? mine!.headline : 'Your attack';
    const text = this.q<HTMLElement>('.kw-text');
    text.textContent = showMine ? mine!.text : '';
    text.hidden = !showMine;
    const ch = this.q<HTMLElement>('.kw-chance');
    ch.textContent = chance;
    ch.hidden = !chance || !showMine;
    if (!showMine) {
      text.textContent = chance;
      text.hidden = false;
    }
  }

  /* ================= coach ================= */

  private isCoach(): boolean {
    return this.page === 'coach';
  }

  /** The Courses view is showing: the lesson player owns the board. */
  private inLearn(): boolean {
    return this.page === 'coach' && this.view === 'learn' && !!this.lessons;
  }

  private syncMode() {
    this.root.dataset.mode = this.page;
    this.root.dataset.view = this.view;
    const tab = this.page === 'calc' ? 'calc' : this.view;
    this.root.querySelectorAll<HTMLAnchorElement>('.page-tab').forEach((a) => {
      const on = a.dataset.tab === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  /** Coach page: switch between the Courses and the game against the coach. */
  private setView(view: View) {
    if (this.page !== 'coach' || this.view === view) return;
    const want = view === 'play' ? '#play' : '#learn';
    if (location.hash !== want) history.replaceState(null, '', want);
    this.view = view;
    this.syncMode();
    this.chat?.setView(view);
    if (view === 'learn') {
      this.setDrawMode(false);
      this.editor?.cancel();
      this.cancelBot();
      this.analyzer.suspend();
      this.board.clearUserDrawings();
      this.board.setTints([]);
      this.renderDanger();
      for (const slot of ['grade', 'result-w', 'result-b']) this.board.setBadge(null, '', slot);
      this.board.setOrientation('w');
      this.lessons!.show();
      this.updateEvalBar();
    } else {
      this.lessons!.hide();
      this.board.setOrientation(this.settings.orientation);
      this.refresh({ animate: false });
      this.renderGrades();
      this.drawArrows();
    }
    this.q('.panel').scrollTop = 0;
    this.renderTurn();
  }

  /** Opens a lesson from the coach card (after a game) in the Courses view. */
  private openLesson(id: string) {
    if (!findLesson(id) || !this.lessons) return;
    this.setView('learn');
    this.lessons.start(id);
  }

  private stepLevel(step: number) {
    const lvl = Math.max(0, Math.min(4, this.settings.coachLevel + step));
    if (lvl === this.settings.coachLevel) return;
    this.settings.coachLevel = lvl;
    saveSettings(this.settings);
    this.q<HTMLInputElement>('#coach-level').value = String(lvl);
    this.updateCoachLevel();
    this.renderCoach();
  }

  /** The engine's move for the side to move (lessons), or null if it isn't available in time. */
  private async engineBest(fen: string, ms: number): Promise<string | null> {
    if (this.engine.status === 'error') return null;
    const p = await Promise.race([
      this.engine.search({ fen, multipv: 1, movetime: ms }),
      new Promise<null>((r) => window.setTimeout(() => r(null), ms + 6000)),
    ]);
    return p?.bestmove ?? p?.lines[0]?.pv[0] ?? null;
  }

  /** Centipawns a move gives away compared with the engine's best (lessons). */
  private async engineJudge(fen: string, uci: string): Promise<{ loss: number; best: string } | null> {
    if (this.engine.status === 'error') return null;
    const timeout = <T,>(p: Promise<T>) => Promise.race([p, new Promise<null>((r) => window.setTimeout(() => r(null), 9000))]);
    const top = await timeout(this.engine.search({ fen, multipv: 1, depth: 12 }));
    const best = top?.lines[0];
    if (!best) return null;
    if (best.pv[0] === uci) return { loss: 0, best: uci };
    const mine = await timeout(this.engine.search({ fen, multipv: 1, depth: 12, searchmoves: [uci] }));
    const line = mine?.lines[0];
    if (!line) return null;
    const cp = (l: EngineLine) => (l.mate !== undefined ? (l.mate > 0 ? 10000 - l.mate : -10000 - l.mate) : (l.cp ?? 0));
    return { loss: Math.max(0, cp(best) - cp(line)), best: best.pv[0] };
  }

  private loadProgress(): Progress {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      return raw ? parseProgress(JSON.parse(raw)) : emptyProgress();
    } catch {
      return emptyProgress();
    }
  }

  private saveProgress(p: Progress) {
    this.progress = p;
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
    } catch {
      /* storage unavailable */
    }
  }

  /** A real game against the coach (not a practice position or an edited board). */
  private countsAsGame(): boolean {
    return !practiceFor(this.game.startFen) && this.game.startFen.split(' ')[0] === START_FEN.split(' ')[0];
  }

  /** Remembers how a finished coach game went, once. */
  private countGame(outcome: Outcome) {
    if (!this.countsAsGame()) return;
    const key = `${this.game.startFen}|${this.game.plies.map((p) => p.uci).join(' ')}`;
    if (this.countedGame === key) return;
    this.countedGame = key;
    let last = '';
    try {
      last = sessionStorage.getItem('chesscalc:counted') ?? '';
    } catch {
      /* ignore */
    }
    if (last === key) return;
    try {
      sessionStorage.setItem('chesscalc:counted', key);
    } catch {
      /* ignore */
    }
    const side = this.settings.side;
    const result = outcome.kind === 'checkmate' ? (outcome.winner === side ? 'win' : 'loss') : 'draw';
    this.saveProgress(recordGame(this.progress, result, this.settings.coachLevel));
  }

  private resetCoach() {
    this.coachNotes.clear();
    this.coachGoOn.clear();
    this.coachSkip.clear();
    if (this.coachWait) window.clearTimeout(this.coachWait.timer);
    this.coachWait = null;
    this.hint = null;
    this.retry = null;
    this.narrated = null;
    this.cancelBot();
  }

  private cancelBot() {
    if (this.botTimer) window.clearTimeout(this.botTimer);
    this.botTimer = 0;
    this.botFen = '';
  }

  private updateCoachLevel() {
    const lvl = botLevel(this.settings.coachLevel);
    this.q('.coach-level-name').textContent = lvl.name;
    this.q('.coach-level-blurb').textContent = lvl.blurb;
    this.q<HTMLInputElement>('#coach-level').style.setProperty('--fill', `${(this.settings.coachLevel / 4) * 100}%`);
  }

  /** Your last move, when it is the last move played (so the coach is about to answer it). */
  private pendingYou(): { ply: Ply; key: string } | null {
    const last = this.game.lastPly;
    if (!last || last.color !== this.settings.side) return null;
    return { ply: last, key: this.gradeKey(last.fenBefore, last.uci) };
  }

  private live(): boolean {
    return this.game.cursor === this.game.plies.length && !this.outcome();
  }

  private coachPaused(): boolean {
    const p = this.pendingYou();
    if (!p || !this.live() || !this.settings.coachPause || this.coachGoOn.has(p.key)) return false;
    return !!this.coachNotes.get(p.key)?.pause;
  }

  private coachReviewing(): boolean {
    const p = this.pendingYou();
    return !!p && this.live() && !this.coachNotes.has(p.key) && !this.coachSkip.has(p.key);
  }

  /** Builds the coach's note on one of your moves once its grade is in. */
  private ensureNote(ply: Ply, key: string) {
    if (this.coachNotes.has(key)) return;
    const g = this.grades.get(key);
    if (!g && legalCount(ply.fenAfter) > 0) return;
    const note = coachFeedback({
      fenBefore: ply.fenBefore,
      uci: ply.uci,
      grade: g?.grade ?? null,
      best: g?.bestMove ?? this.usable(ply.fenBefore)?.lines[0]?.pv[0] ?? null,
      after: this.analyzer.get(ply.fenAfter)?.lines ?? [],
      opening: g?.grade === 'book' ? openingName(this.game.fens()) : null,
    });
    if (!note) return;
    this.coachNotes.set(key, note);
    // The tutor keeps count of each kind of mistake, to suggest the right lesson.
    if (note.skill && this.countsAsGame() && ply === this.game.lastPly) this.saveProgress(recordSlip(this.progress, note.skill));
  }

  /**
   * Moves the coach game along: a note on your move once it is graded, a pause
   * after a big mistake, then the coach's reply once its search is done.
   */
  private coachTick() {
    if (!this.isCoach() || this.editor || this.inLearn()) {
      this.cancelBot();
      return;
    }
    const fen = this.game.fen;
    const pending = this.pendingYou();
    if (pending) this.ensureNote(pending.ply, pending.key);
    const show = () => {
      this.renderCoach();
      this.renderTurn();
    };
    if (!this.live() || turnOf(fen) === this.settings.side) {
      this.cancelBot();
      show();
      return;
    }
    // The coach's turn. First a word about your move; give up on it if the grade never comes.
    if (pending && !this.coachNotes.has(pending.key) && !this.coachSkip.has(pending.key)) {
      if (this.coachWait?.key !== pending.key) {
        if (this.coachWait) window.clearTimeout(this.coachWait.timer);
        const key = pending.key;
        const timer = window.setTimeout(() => {
          if (this.coachWait?.key !== key) return;
          this.coachWait = null;
          this.coachSkip.add(key);
          this.coachTick();
        }, 8000);
        this.coachWait = { key, timer };
      }
      this.cancelBot();
      show();
      return;
    }
    if (this.coachPaused()) {
      this.cancelBot();
      show();
      return;
    }
    const r = this.analyzer.get(fen);
    const ready = (r && r.done && r.lines.length > 0) || this.engine.status === 'error';
    if (ready && !(this.botTimer && this.botFen === fen)) {
      this.cancelBot();
      this.botFen = fen;
      this.botTimer = window.setTimeout(
        () => {
          this.botTimer = 0;
          this.botFen = '';
          if (!this.isCoach() || this.editor || this.inLearn() || this.game.fen !== fen || !this.live()) return;
          const uci = pickBotMove(fen, this.analyzer.get(fen)?.lines ?? [], botLevel(this.settings.coachLevel));
          if (uci) this.playUci(uci);
        },
        pending ? 1100 : 600,
      );
    }
    show();
  }

  /** Back to your last turn: takes back the coach's reply too, and remembers the better move. */
  private coachTakeBack() {
    this.cancelBot();
    const side = this.settings.side;
    if (this.game.cursor !== this.game.plies.length) this.game.goTo(this.game.plies.length);
    let undone: Ply | null = null;
    while (this.game.cursor > 0) {
      const p = this.game.lastPly!;
      this.game.takeBack();
      if (p.color === side) {
        undone = p;
        break;
      }
    }
    this.retry = null;
    if (undone) {
      const note = this.coachNotes.get(this.gradeKey(undone.fenBefore, undone.uci));
      if (note?.better && note.tone !== 'great' && note.tone !== 'good') this.retry = { fen: undone.fenBefore, ...note.better };
    }
    this.hint = null;
    this.refresh({ animate: true });
  }

  private nextHint() {
    const fen = this.game.fen;
    const step = this.hint && this.hint.fen === fen ? Math.min(3, this.hint.step + 1) : 1;
    this.hint = { fen, step };
    this.renderCoach();
    this.drawArrows();
  }

  private startPractice(id: string) {
    const p = PRACTICE.find((x) => x.id === id);
    if (!p) return;
    this.editor?.cancel();
    this.cancelBot();
    if (this.settings.side !== 'w') this.setSide('w');
    this.game.reset(p.fen);
    this.grades.clear();
    this.resetCoach();
    this.engine.newGame();
    this.refresh({ animate: true });
    this.q('.panel').scrollTop = 0;
    this.q('.turn').scrollIntoView({ block: 'nearest' });
  }

  /** The engine's best move here, once the search is deep enough to trust. */
  private bestHere(): string | null {
    const r = this.current;
    if (!r || fenKey(r.fen) !== fenKey(this.game.fen) || !r.lines[0]) return null;
    return r.done || r.depth >= 10 ? r.lines[0].pv[0] : null;
  }

  /** What the coach says about its own last move (cached per position). */
  private narration(): Narration | null {
    const last = this.game.lastPly;
    if (!last || last.color === this.settings.side) return null;
    const best = this.bestHere();
    const key = `${fenKey(last.fenBefore)}|${last.uci}|${best}|${this.settings.coachWarn}`;
    if (this.narrated?.key !== key) {
      this.narrated = { key, value: narrateReply(last.fenBefore, last.uci, { warn: this.settings.coachWarn, best }) };
    }
    return this.narrated.value;
  }

  private noteHtml(ply: Ply, n: CoachNote, g?: GradeResult): string {
    const icon = g ? gradeIcon(g.grade, 26) : '';
    const better = n.better
      ? `<p class="cy-better"><span class="label">Better:</span> <b>${figurine(n.better.san, ply.color)}</b>${n.better.why ? ` ${esc(n.better.why)}` : ''}</p>`
      : '';
    const tip = n.tip ? `<p class="cy-tip"><span class="label">Tip:</span> ${esc(n.tip)}</p>` : '';
    return `<div class="cy" data-tone="${n.tone}">
      <p class="cy-head">${icon}<span><span class="who">You played</span> ${figurine(ply.san, ply.color)}</span></p>
      <p class="cy-title">${esc(n.title)}</p>
      ${n.text ? `<p class="cy-text">${esc(n.text)}</p>` : ''}${better}${tip}
    </div>`;
  }

  /** After the same kind of mistake keeps happening: a pointer to the lesson for it. */
  private nudgeHtml(n: CoachNote): string {
    if (!n.skill || !this.countsAsGame() || (this.progress.slips[n.skill] ?? 0) < SLIP_LIMIT) return '';
    const ids = SKILL_LESSONS[n.skill];
    const id = ids.find((x) => !this.progress.lessons[x]) ?? ids[0];
    const l = findLesson(id);
    if (!l) return '';
    return `<p class="cy-nudge">This keeps happening, so I picked a lesson for it: <button type="button" class="link" data-act="open-lesson" data-id="${id}">${esc(l.lesson.title)}</button></p>`;
  }

  /** The coach card: a note on your last move, what the coach says now, and what you can do. */
  private renderCoach() {
    if (!this.isCoach()) return;
    const card = this.q('.coach');
    const side = this.settings.side;
    const fen = this.game.fen;
    const lvl = botLevel(this.settings.coachLevel);
    this.q('.coach .coach-face').style.backgroundImage = pieceUrl(`${other(side)}n` as PieceCode);
    this.q('.coach .coach-sub').textContent = `Playing ${SIDE[other(side)]}, ${lvl.name.toLowerCase()} level`;

    const outcome = this.outcome();
    const atEnd = this.game.cursor === this.game.plies.length;
    const mine = turnOf(fen) === side;
    const paused = this.coachPaused();
    const reviewing = this.coachReviewing();
    const hasYourMove = this.game.plies.some((p) => p.color === side);
    const takeBackBtn = hasYourMove && atEnd ? '<button type="button" class="ghost" data-act="takeback">Take back</button>' : '';

    // Your most recent move, unless it just ended the game (the ending says it all).
    let you = '';
    const played = this.game.plies.slice(0, this.game.cursor);
    const yours = [...played].reverse().find((p) => p.color === side);
    if (yours && !(outcome && played[played.length - 1] === yours)) {
      const key = this.gradeKey(yours.fenBefore, yours.uci);
      const note = this.coachNotes.get(key);
      if (note) you = this.noteHtml(yours, note, this.grades.get(key)) + this.nudgeHtml(note);
      else if (reviewing && yours === this.game.lastPly)
        you = `<div class="cy wait"><p class="cy-head"><span><span class="who">You played</span> ${figurine(yours.san, yours.color)}</span></p><p class="cy-text">Let me look at that…</p></div>`;
    }

    let title = '';
    const lines: string[] = [];
    let check = '';
    let hintText = '';
    let tip = '';
    let actions = '';
    const practice = practiceFor(this.game.startFen);
    if (this.engine.status === 'error') {
      lines.push("My chess brain didn't load. Try reloading the page.");
    } else if (!atEnd) {
      lines.push("You're looking back at an earlier move. Tap “Back to now” to keep playing.");
      actions = '<button type="button" class="primary" data-act="end">Back to now</button>';
    } else if (outcome) {
      const end = gameOverNote(fen, outcome, side);
      title = end.title;
      lines.push(end.text);
      tip = end.tip ?? '';
      actions = `<button type="button" class="primary" data-act="again">${practice ? 'Try again' : 'Play again'}</button>${outcome.kind === 'checkmate' && outcome.winner !== side ? takeBackBtn : ''}`;
      if (this.countsAsGame()) {
        this.countGame(outcome);
        const advice = levelAdvice(this.progress, this.settings.coachLevel);
        if (advice === 'up') {
          lines.push("You've beaten me three games in a row at this level. Ready for a tougher coach?");
          actions += '<button type="button" data-act="level-step" data-step="1">Make the coach stronger</button>';
        } else if (advice === 'down') {
          lines.push("These last games were tough. Want me to go a bit easier while you practice?");
          actions += '<button type="button" data-act="level-step" data-step="-1">Go easier</button>';
        }
        const pick = recommend(this.progress);
        if (pick?.fromGames) {
          lines.push(pick.why);
          actions += `<button type="button" data-act="open-lesson" data-id="${pick.lesson.id}">Lesson: ${esc(pick.lesson.title)}</button>`;
        }
      }
    } else if (!mine) {
      if (paused) {
        title = 'Want to try that again?';
        lines.push('Take the move back and look for a better one, or keep going and see what happens.');
        actions = '<button type="button" class="primary" data-act="retry">Try again</button><button type="button" data-act="go-on">Keep going</button>';
      } else if (reviewing) {
        lines.push('Thinking about your move…');
      } else if (this.game.cursor === 0) {
        title = "Hi! I'm your coach.";
        lines.push(`I'm playing ${SIDE[other(side)]}, so I'll go first.`);
      } else {
        lines.push('My turn. Let me think…');
      }
    } else {
      if (this.retry && this.retry.fen === fen) {
        title = "Let's try that again";
        lines.push(`A better move was ${this.retry.san}.${this.retry.why ? ` ${this.retry.why}` : ''} Or find a different good move.`);
      } else if (this.game.cursor === 0) {
        if (practice) {
          title = practice.title;
          lines.push(practice.intro);
        } else if (fenKey(fen) === fenKey(START_FEN) || this.game.startFen.split(' ')[0] === START_FEN.split(' ')[0]) {
          title = "Hi! I'm your coach.";
          lines.push(`Let's play. You're ${SIDE[side]}, so you go first. Drag a piece to move it, or tap it to see where it can go.`);
          tip = Object.keys(this.progress.lessons).length
            ? 'A good first move: push a middle pawn two squares, like e4 or d4.'
            : "Brand new to chess? The Courses tab teaches you step by step, starting with how each piece moves.";
        } else {
          lines.push("Your move! Let's play from this position.");
        }
      } else {
        const n = this.narration();
        if (n) {
          lines.push(n.text);
          if (n.check) check = n.check;
          if (n.alert) lines.push(n.alert);
          if (!n.check && !n.alert) lines.push('Your move!');
        } else lines.push('Your move!');
      }
      if (this.hint && this.hint.fen === fen) {
        const best = this.bestHere();
        const h = best ? hintFor(fen, best, this.hint.step) : null;
        hintText = h ? h.text : "Give me a second, I'm still looking at the board.";
      }
      const step = this.hint && this.hint.fen === fen ? this.hint.step : 0;
      const hintLabel = step === 0 ? 'Hint' : step === 1 ? 'Another hint' : step === 2 ? 'Show me the move' : 'Hint shown';
      actions = `<button type="button" class="primary" data-act="hint"${step >= 3 ? ' disabled' : ''}>${svgIcon(ICON.bulb, 17)}${hintLabel}</button>${takeBackBtn}`;
    }

    card.classList.toggle('thinking', atEnd && !outcome && !mine && !paused);
    card.dataset.state = outcome ? 'over' : paused ? 'paused' : mine ? 'you' : 'coach';
    const youEl = this.q('.coach .coach-you');
    if (youEl.innerHTML !== you) youEl.innerHTML = you;
    const say =
      (title ? `<p class="say-title">${esc(title)}</p>` : '') +
      lines.map((l) => `<p>${esc(l)}</p>`).join('') +
      (check ? `<p class="say-check">${esc(check)}</p>` : '') +
      (hintText ? `<p class="say-hint"><span class="label">Hint:</span> ${esc(hintText)}</p>` : '') +
      (tip ? `<p class="say-tip"><span class="label">Tip:</span> ${esc(tip)}</p>` : '');
    const sayEl = this.q('.coach .coach-say');
    if (sayEl.innerHTML !== say) sayEl.innerHTML = say;
    const actEl = this.q('.coach .coach-actions');
    if (actEl.innerHTML !== actions) actEl.innerHTML = actions;
  }

  /** Arrows and rings for coach mode: the danger after a mistake, threats, the better move, hints. */
  private coachDrawings(): { arrows: Arrow[]; marks: Mark[] } {
    const arrows: Arrow[] = [];
    const marks: Mark[] = [];
    if (this.outcome() || this.game.cursor !== this.game.plies.length) return { arrows, marks };
    const fen = this.game.fen;
    const side = this.settings.side;
    if (turnOf(fen) !== side) {
      const p = this.pendingYou();
      const note = p ? this.coachNotes.get(p.key) : undefined;
      if (note?.danger && note.tone === 'bad') arrows.push({ ...note.danger, color: COLORS.them, width: 15, opacity: 0.95 });
      return { arrows, marks };
    }
    const n = this.narration();
    if (n?.danger) arrows.push({ ...n.danger, color: COLORS.them, width: 11, opacity: 0.75, dashed: true });
    if (this.retry && this.retry.fen === fen) {
      const m = parseUci(this.retry.uci);
      arrows.push({ from: m.from, to: m.to, color: COLORS.engine, width: 15, opacity: 0.95 });
    }
    if (this.hint && this.hint.fen === fen) {
      const best = this.bestHere();
      const h = best ? hintFor(fen, best, this.hint.step) : null;
      if (h?.arrow && best) {
        const m = parseUci(best);
        arrows.push({ from: m.from, to: m.to, color: COLORS.pick, width: 16, opacity: 0.95 });
      } else if (h?.square) marks.push({ square: h.square, color: COLORS.pick });
    }
    return { arrows, marks };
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
    if (this.isCoach()) this.coachTick();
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
    if (this.inLearn()) return;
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
    const text = this.q('.es-text');
    if (s === 'ready') {
      const name = this.engine.name.replace(/\s+\d{6,}.*$/, '');
      text.textContent = `${name} ready`;
      el.title = `${name} is ready${this.engine.threads > 1 ? ` (${this.engine.threads} threads)` : ''}. It runs in your browser.`;
      this.q('.engine-name').textContent = this.engine.name;
    } else if (s === 'error') {
      text.textContent = 'Engine failed to start';
      el.title = detail ?? '';
      this.renderAnalysis();
    }
  }

  private saveGame() {
    try {
      localStorage.setItem(GAME_KEYS[this.page], JSON.stringify(this.game.save()));
    } catch {
      /* storage unavailable */
    }
  }

  private restoreGame() {
    const params = new URLSearchParams(location.search);
    const fen = params.get('fen');
    if (fen && validateFen(fen).ok && !this.isCoach()) {
      this.game.reset(fen);
      return;
    }
    this.loadGame();
  }

  /** The saved game for the current mode, or a fresh one. */
  private loadGame() {
    try {
      const raw = localStorage.getItem(GAME_KEYS[this.page]);
      if (raw && this.game.restore(JSON.parse(raw))) return;
    } catch {
      /* ignore */
    }
    this.game.reset(START_FEN);
  }
}
