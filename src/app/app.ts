/** Wires the board, the engine, the explanations and the panels together. */
import { Chess, validateFen, type PieceSymbol, type Square } from 'chess.js';
import { Engine, type EngineLine } from '../engine/engine';
import { Analyzer, legalCount, type PositionResult } from './analyzer';
import { Editor } from './editor';
import { loadSettings, saveSettings, type Settings } from './settings';
import { Game } from '../core/game';
import { SIDE, fenKey, formatLine, parseUci, pvToSan, START_FEN, turnOf } from '../core/chessutil';
import { ELO_MAX, ELO_MIN, THINK_TIMES, candidateCount, levelName, pickMove, type Pick } from '../core/elo';
import { formatScore, lineScore, toWhite, verdict, type Score } from '../core/evaluation';
import { describeReply, explainMove, type Explanation, type ReasonKind } from '../core/explain';
import { GRADE_LABEL, accuracyFromLosses, gradeMove, type Grade, type GradeResult } from '../core/classify';
import { isBookPosition, openingName } from '../core/openings';
import { gameOutcome, resultMarks, type Outcome } from '../core/result';
import { Board, type Arrow } from '../ui/board';
import { EvalBar } from '../ui/evalbar';
import { gradeIcon, resultIcon, setBadgeStyle } from '../ui/icons';
import { applyPieceSet, pieceUrl, type PieceCode } from '../ui/pieces';
import { esc, figurine } from '../ui/notation';
import { playSound } from '../ui/sound';

export type Mode = 'full' | 'embed';

const GAME_KEY = 'chesscalc:game:v1';

const COLORS = {
  pick: '#f0a33a',
  engine: '#2f9e8f',
  line: '#5b8fd6',
};

const ICON = {
  flip: '<path d="M7.5 3 3 7.5h3.3V17h2.4V7.5H12zM16.5 21l4.5-4.5h-3.3V7h-2.4v9.5H12z"/>',
  start: '<path d="M6 5h2v14H6zM19 5v14l-9-7z"/>',
  back: '<path d="M16 5v14l-9-7z"/>',
  forward: '<path d="M8 5v14l9-7z"/>',
  end: '<path d="M16 5h2v14h-2zM5 5v14l9-7z"/>',
  undo: '<path d="M9.5 6.5V3L3.5 8.5l6 5.5v-3.6c4.7 0 7.9 1.5 10 4.9-.8-4.8-3.7-8.4-10-8.8z"/>',
};

function svgIcon(path: string): string {
  return `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">${path}</svg>`;
}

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
  private explained: { key: string; value: Explanation } | null = null;
  private grades = new Map<string, GradeResult>();
  private replyText = new Map<string, string>();
  private hoverLine: number | null = null;
  private editor: Editor | null = null;
  private legalByFen: { fen: string; dests: Map<Square, Square[]> } | null = null;
  private restartTimer = 0;

  constructor(
    root: HTMLElement,
    private mode: Mode,
    engineBase: string,
  ) {
    this.root = root;
    this.settings = loadSettings();
    applyPieceSet(this.settings.pieces);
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
        <a class="brand" href="./" aria-label="Chess Calculator home">
          <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="5" fill="var(--board-dark)"/><path d="M2 7a5 5 0 0 1 5-5h9v14H2zM16 16h14v9a5 5 0 0 1-5 5h-9z" fill="var(--board-light)"/><path d="M9 25l13-13" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round"/><path d="M17.5 10.5h6v6" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span>Chess Calculator</span>
        </a>
        <span class="engine-state" data-state="loading" role="status">Starting Stockfish…</span>
        <a class="top-link" href="./bookmarklet.html">Bookmarklet</a>
      </header>
      <main class="layout">
        <section class="stage" aria-label="Board">
          <div class="board-frame">
            <div class="evalbar-slot"></div>
            <div class="board-slot"></div>
          </div>
          <div class="controls" role="toolbar" aria-label="Board controls">
            <button type="button" data-act="flip" title="Flip board (F)" aria-label="Flip board">${svgIcon(ICON.flip)}</button>
            <span class="controls-gap"></span>
            <button type="button" data-act="start" title="First position (Home)" aria-label="First position">${svgIcon(ICON.start)}</button>
            <button type="button" data-act="back" title="Previous move (←)" aria-label="Previous move">${svgIcon(ICON.back)}</button>
            <button type="button" data-act="forward" title="Next move (→)" aria-label="Next move">${svgIcon(ICON.forward)}</button>
            <button type="button" data-act="end" title="Last position (End)" aria-label="Last position">${svgIcon(ICON.end)}</button>
            <span class="controls-gap"></span>
            <button type="button" data-act="takeback" title="Take back the last move" aria-label="Take back">${svgIcon(ICON.undo)}</button>
          </div>
        </section>
        <aside class="panel">
          <section class="level">
            <div class="level-head">
              <label for="elo">Elo thinking</label>
              <output id="elo-out" for="elo"></output>
            </div>
            <input id="elo" type="range" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${s.elo}" aria-describedby="level-name">
            <div class="level-scale" aria-hidden="true"><span>${ELO_MIN}</span><span id="level-name" class="level-name"></span><span>${ELO_MAX}</span></div>
          </section>
          <section class="suggest" aria-live="polite">
            <div class="suggest-for"></div>
            <div class="suggest-move">
              <span class="hero"></span>
              <span class="hero-eval"></span>
            </div>
            <p class="suggest-verdict"></p>
            <ul class="reasons"></ul>
            <button type="button" class="more" data-act="more" hidden>Show all reasons</button>
            <p class="suggest-line"></p>
            <div class="suggest-actions">
              <button type="button" class="primary" data-act="play" disabled>Play move</button>
              <button type="button" data-act="stop" hidden>Stop thinking</button>
              <span class="depth"></span>
            </div>
          </section>
          <section class="lastmove" hidden></section>
          <section class="lines">
            <h2>Engine lines</h2>
            <ol class="line-list"></ol>
          </section>
          <section class="moves">
            <div class="moves-head"><h2>Moves</h2><span class="opening"></span></div>
            <div class="accuracy"></div>
            <ol class="move-list"></ol>
          </section>
          <section class="tools">
            <button type="button" data-act="new">New game</button>
            <button type="button" data-act="edit">Set up position</button>
            <button type="button" data-act="io">Import / export</button>
            <button type="button" data-act="settings">Settings</button>
          </section>
        </aside>
      </main>
      ${this.dialogsHtml()}`;

    this.evalbar = new EvalBar(this.q('.evalbar-slot'));
    this.board = new Board(this.q('.board-slot'), {
      orientation: s.orientation,
      dests: (from) => (this.editor ? this.editor.dests(from) : this.dests(from)),
      onMove: (from, to, promo) => this.onBoardMove(from, to, promo),
      onSquareTap: (sq) => (this.editor ? this.editor.tap(sq) : false),
      onFreeMove: (from, to) => this.editor?.freeMove(from, to),
    });
    this.board.animationMs = s.animation ? 200 : 0;
    this.updateLevelLabel();
  }

  private dialogsHtml(): string {
    const s = this.settings;
    const opt = (v: string, label: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
    return `
      <dialog class="dlg dlg-io" aria-labelledby="io-title">
        <form method="dialog" class="dlg-body">
          <h2 id="io-title">Import or export</h2>
          <label class="field">
            <span>Paste a FEN position or a PGN game</span>
            <textarea name="text" rows="6" spellcheck="false" placeholder="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"></textarea>
          </label>
          <p class="io-error" role="alert"></p>
          <div class="dlg-actions">
            <button type="button" class="primary" data-io="load">Load</button>
            <button type="button" data-io="copy-fen">Copy FEN</button>
            <button type="button" data-io="copy-pgn">Copy PGN</button>
            <button value="close">Close</button>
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
          <label class="field row"><span>Thinking time per position</span>
            <select name="think">${THINK_TIMES.map((t) => opt(t.id, t.ms ? `${t.label} (${t.ms / 1000}s)` : t.label, s.think)).join('')}</select></label>
          <label class="field row"><span>Engine lines shown</span>
            <select name="lines">${[1, 2, 3, 4, 5].map((n) => opt(String(n), String(n), String(s.lines))).join('')}</select></label>
          <label class="field row"><span>Suggest moves for</span>
            <select name="suggestFor">${opt('both', 'Both sides', s.suggestFor)}${opt('w', 'White only', s.suggestFor)}${opt('b', 'Black only', s.suggestFor)}</select></label>
          <label class="field row"><span>Arrows on the board</span>
            <select name="arrows">${opt('best', 'Suggested move', s.arrows)}${opt('lines', 'All engine lines', s.arrows)}${opt('off', 'None', s.arrows)}</select></label>
          <label class="field row"><span>Board colors</span>
            <select name="theme">${opt('green', 'Green', s.theme)}${opt('walnut', 'Walnut', s.theme)}${opt('slate', 'Slate', s.theme)}</select></label>
          <label class="field row"><span>Pieces</span>
            <select name="pieces">${opt('neo', 'Neo', s.pieces)}${opt('classic', 'Classic', s.pieces)}</select></label>
          <label class="field row"><span>Move badges</span>
            <select name="badges">${opt('glossy', 'Glossy', s.badges)}${opt('flat', 'Flat', s.badges)}</select></label>
          <label class="field check"><input type="checkbox" name="grades"${s.grades ? ' checked' : ''}> Grade each move (Best, Mistake, Blunder…)</label>
          <label class="field check"><input type="checkbox" name="sound"${s.sound ? ' checked' : ''}> Move sounds</label>
          <label class="field check"><input type="checkbox" name="animation"${s.animation ? ' checked' : ''}> Animate pieces</label>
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
          this.updateEvalBar();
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
          if (this.pick) this.playUci(this.pick.move);
          break;
        case 'stop':
          this.analyzer.stop();
          break;
        case 'more':
          this.q('.suggest').classList.toggle('expanded');
          btn.textContent = this.q('.suggest').classList.contains('expanded') ? 'Show fewer reasons' : 'Show all reasons';
          break;
        case 'new':
          // Two clicks instead of confirm(), which sandboxed frames (the bookmarklet window) may block.
          if (this.game.plies.length > 6 && btn.dataset.armed !== '1') {
            btn.dataset.armed = '1';
            btn.textContent = 'Click again to clear';
            window.setTimeout(() => {
              btn.dataset.armed = '';
              btn.textContent = 'New game';
            }, 3000);
            return;
          }
          btn.dataset.armed = '';
          btn.textContent = 'New game';
          this.game.reset();
          this.engine.newGame();
          this.grades.clear();
          this.refresh({ animate: true });
          break;
        case 'edit':
          this.openEditor();
          break;
        case 'io':
          this.openIo();
          break;
        case 'settings':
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

    // Settings dialog applies changes immediately.
    const sf = this.q<HTMLFormElement>('.dlg-settings form');
    sf.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      const s = this.settings;
      switch (t.name) {
        case 'think':
          s.think = t.value as Settings['think'];
          this.startAnalysis();
          break;
        case 'lines':
          s.lines = Number(t.value);
          this.startAnalysis();
          break;
        case 'suggestFor':
          s.suggestFor = t.value as Settings['suggestFor'];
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
        case 'pieces':
          s.pieces = t.value as Settings['pieces'];
          applyPieceSet(s.pieces);
          break;
        case 'badges':
          s.badges = t.value as Settings['badges'];
          setBadgeStyle(s.badges);
          this.renderGrades();
          this.renderResult();
          this.renderAnalysis();
          break;
        case 'grades':
          s.grades = (t as HTMLInputElement).checked;
          this.renderGrades();
          break;
        case 'sound':
          s.sound = (t as HTMLInputElement).checked;
          break;
        case 'animation':
          s.animation = (t as HTMLInputElement).checked;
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
          // Closing returns focus to the button at the bottom; show the suggestion instead.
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
          if (t.closest('button')) return;
          if (this.pick) this.playUci(this.pick.move);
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

  private async copy(text: string, btn: HTMLElement) {
    const label = btn.textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      const ta = this.q<HTMLTextAreaElement>('.dlg-io textarea');
      ta.value = text;
      ta.select();
      btn.textContent = 'Selected, press Ctrl+C';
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
      if (!v.ok) return `That FEN is not valid: ${v.error}`;
      this.game.reset(fen);
    } else {
      try {
        this.game.loadPgn(text);
      } catch (e) {
        return `That PGN could not be read: ${(e as Error).message}`;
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
    this.analyzer.stop();
    this.root.classList.add('editing');
    this.board.freeMode = true;
    this.board.setEngineArrows([]);
    for (const slot of ['grade', 'result-w', 'result-b']) this.board.setBadge(null, '', slot);
    const close = () => {
      this.editor?.el.remove();
      this.editor = null;
      this.board.freeMode = false;
      this.root.classList.remove('editing');
    };
    this.editor = new Editor(
      this.board,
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
    this.q('.panel').prepend(this.editor.el);
    this.editor.el.querySelector<HTMLButtonElement>('.tool.active')?.focus();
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
    this.q<HTMLButtonElement>('[data-act="end"]').disabled = c >= n;
    this.q<HTMLButtonElement>('[data-act="takeback"]').disabled = c === 0 || c !== n;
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

  private suggestionVisible(): boolean {
    const f = this.settings.suggestFor;
    return f === 'both' || f === turnOf(this.game.fen);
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

  private renderAnalysis() {
    const fen = this.game.fen;
    const chess = new Chess(fen);
    const turn = chess.turn();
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
    const moreBtn = this.q<HTMLButtonElement>('[data-act="more"]');
    const depthEl = this.q('.depth');
    const suggest = this.q('.suggest');

    const searching = this.analyzer.isSearching();
    stopBtn.hidden = !(searching && this.settings.think === 'infinite');
    depthEl.textContent = r && r.depth ? `Depth ${r.depth}${r.nps ? `, ${compactNumber(r.nps)} positions/s` : ''}` : '';
    suggest.classList.toggle('thinking', searching);

    const reset = (title: string, message: string) => {
      forEl.textContent = title;
      hero.innerHTML = '';
      heroEval.textContent = '';
      verdictEl.textContent = message;
      reasonsEl.innerHTML = '';
      lineEl.textContent = '';
      moreBtn.hidden = true;
      playBtn.disabled = true;
      playBtn.textContent = 'Play move';
    };

    const outcome = this.outcome();
    playBtn.hidden = !!outcome;
    if (outcome) {
      const msg = {
        checkmate: `Checkmate. ${SIDE[outcome.winner ?? 'w']} wins.`,
        stalemate: `Stalemate. ${SIDE[turn]} has no legal move, so the game is a draw.`,
        insufficient: 'Draw: neither side has enough material to checkmate.',
        repetition: 'Draw by threefold repetition: the same position has come up three times.',
        fifty: 'Draw by the fifty-move rule.',
      }[outcome.kind];
      reset('Game over', msg);
      const score = outcome.kind === 'checkmate' ? (outcome.winner === 'w' ? '1–0' : '0–1') : '½–½';
      hero.innerHTML = `<span class="hero-result">${resultIcon(outcome.kind === 'checkmate' ? 'winner' : 'draw', 46)}${score}</span>`;
      this.renderLines();
      this.drawArrows();
      return;
    }

    if (!this.suggestionVisible()) {
      reset(
        `${SIDE[turn]} to move`,
        `Make ${SIDE[turn]}'s move on the board. The suggestion for ${SIDE[turn === 'w' ? 'b' : 'w']} appears after it.`,
      );
      this.renderLines();
      this.drawArrows();
      return;
    }

    const eloLabel = this.settings.elo >= ELO_MAX ? 'Best move' : `Move at ${this.settings.elo}`;
    forEl.textContent = `${eloLabel} for ${SIDE[turn]}`;

    if (!r || !this.pick) {
      hero.innerHTML = '<span class="hero-wait">Thinking</span>';
      heroEval.textContent = '';
      verdictEl.textContent = this.engine.status === 'error' ? 'The engine could not start.' : '';
      reasonsEl.innerHTML = '';
      lineEl.textContent = '';
      moreBtn.hidden = true;
      playBtn.disabled = true;
      this.renderLines();
      this.drawArrows();
      return;
    }

    const pick = this.pick;
    const san = pvToSan(fen, [pick.move], 1)[0] ?? pick.move;
    hero.innerHTML = figurine(san, turn);
    const score = this.pickScore ?? (pick.rank === 0 && r.lines[0]?.pv[0] === pick.move ? lineScore(r.lines[0]) : null);
    heroEval.textContent = score ? formatScore(toWhite(score, turn)) : '';
    heroEval.className = `hero-eval ${score && (toWhite(score, turn).mate ?? toWhite(score, turn).cp ?? 0) < 0 ? 'neg' : 'pos'}`;
    playBtn.disabled = false;
    playBtn.textContent = `Play ${san}`;

    // Explanation: recompute only when the move, its score bucket or completion changes.
    const engineBest = r.lines[0];
    const key = `${fenKey(fen)}|${pick.move}|${score ? formatScore(score) : '?'}|${r.done}|${engineBest?.pv[0]}`;
    if (!this.explained || this.explained.key !== key) {
      const pvLine = r.lines.find((l) => l.pv[0] === pick.move);
      const last = this.game.lastPly;
      this.explained = {
        key,
        value: explainMove({
          fen,
          uci: pick.move,
          pv: pvLine?.pv,
          score: score ?? undefined,
          engineBest: engineBest && engineBest.pv[0] !== pick.move ? { uci: engineBest.pv[0], score: lineScore(engineBest) } : undefined,
          alternatives: r.lines.filter((l) => l.pv[0] !== pick.move).map((l) => ({ uci: l.pv[0], score: lineScore(l) })),
          lastMove: last ? { to: last.to, captured: last.captured } : undefined,
        }),
      };
    }
    const ex = this.explained.value;
    verdictEl.textContent = score ? `${verdict(toWhite(score, turn))} after ${san}.` : '';
    reasonsEl.innerHTML = ex.reasons
      .map((x) => `<li data-kind="${x.kind}">${reasonMark(x.kind, turn)}<span>${esc(x.text)}</span></li>`)
      .join('');
    const limit = this.mode === 'embed' ? 2 : 4;
    moreBtn.hidden = ex.reasons.length <= limit;
    suggest.style.setProperty('--reason-limit', String(limit));
    lineEl.innerHTML = ex.line ? `<span class="line-label">Expected line</span> ${esc(ex.line)}` : '';

    this.renderLines();
    this.drawArrows();
  }

  private renderLines() {
    const list = this.q('.line-list');
    const r = this.current;
    const fen = this.game.fen;
    const turn = turnOf(fen);
    if (!r || !r.lines.length || !this.suggestionVisible() && this.settings.suggestFor !== 'both') {
      list.innerHTML = r?.lines.length ? '' : '<li class="empty">Lines appear here as the engine thinks.</li>';
      if (!r?.lines.length) return;
    }
    const lines = r!.lines.slice(0, this.settings.lines);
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
    if (r && !this.outcome() && this.settings.arrows !== 'off' && this.suggestionVisible()) {
      if (this.hoverLine !== null && r.lines[this.hoverLine]) {
        const pv = r.lines[this.hoverLine].pv;
        const first = parseUci(pv[0]);
        arrows.push({ from: first.from, to: first.to, color: COLORS.line, width: 15, opacity: 0.9 });
        if (pv[1]) {
          const reply = parseUci(pv[1]);
          arrows.push({ from: reply.from, to: reply.to, color: COLORS.line, width: 10, opacity: 0.5, dashed: true });
        }
      } else {
        if (this.pick) {
          const m = parseUci(this.pick.move);
          arrows.push({ from: m.from, to: m.to, color: COLORS.pick, width: 16, opacity: 0.92 });
        }
        const best = r.lines[0];
        if (best && this.pick && best.pv[0] !== this.pick.move) {
          const m = parseUci(best.pv[0]);
          arrows.push({ from: m.from, to: m.to, color: COLORS.engine, width: 11, opacity: 0.75, dashed: true });
        }
        if (this.settings.arrows === 'lines') {
          r.lines.slice(0, this.settings.lines).forEach((l, i) => {
            if (l.pv[0] === this.pick?.move || i === 0) return;
            const m = parseUci(l.pv[0]);
            arrows.push({ from: m.from, to: m.to, color: COLORS.line, width: 10, opacity: Math.max(0.25, 0.7 - i * 0.12) });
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
      });
      if (g) {
        this.grades.set(key, g);
        changed = true;
      }
    }
    if (changed) this.renderGrades();
    else this.renderLastMove();
  }

  private renderGrades() {
    this.renderMoveList();
    this.renderLastMove();
  }

  private gradeOf(i: number): GradeResult | undefined {
    const p = this.game.plies[i];
    return p ? this.grades.get(this.gradeKey(p.fenBefore, p.uci)) : undefined;
  }

  private renderLastMove() {
    const el = this.q('.lastmove');
    const ply = this.game.lastPly;
    if (!ply || !this.settings.grades) {
      el.hidden = true;
      this.board.setBadge(null);
      return;
    }
    const g = this.gradeOf(this.game.cursor - 1);
    el.hidden = false;
    if (!g) {
      el.innerHTML = `<p class="lastmove-wait">Checking ${esc(ply.san)}…</p>`;
      this.board.setBadge(null);
      return;
    }
    this.board.setBadge(ply.to, gradeIcon(g.grade, 30));
    const bestSan = pvToSan(ply.fenBefore, [g.bestMove], 1)[0] ?? g.bestMove;
    const text = this.gradeSentence(g, bestSan, ply.fenAfter);
    el.innerHTML = `<div class="lastmove-row">${gradeIcon(g.grade, 28)}<div><p class="lastmove-title"><strong>${esc(ply.san)}</strong> ${esc(this.gradePhrase(g.grade))}</p><p class="lastmove-text">${esc(text)}</p></div></div>`;
    el.dataset.grade = g.grade;
  }

  private gradePhrase(g: Grade): string {
    switch (g) {
      case 'brilliant':
        return 'is brilliant';
      case 'great':
        return 'is a great move';
      case 'best':
        return 'is the best move';
      case 'excellent':
        return 'is excellent';
      case 'good':
        return 'is good';
      case 'book':
        return 'is a book move';
      case 'interesting':
        return 'is an interesting try';
      case 'inaccuracy':
        return 'is an inaccuracy';
      case 'mistake':
        return 'is a mistake';
      case 'blunder':
        return 'is a blunder';
      case 'miss':
        return 'misses a win';
      case 'forced':
        return 'was the only legal move';
    }
  }

  private gradeSentence(g: GradeResult, bestSan: string, fenAfter: string): string {
    const mover = turnOf(fenAfter) === 'w' ? 'b' : 'w';
    const evalText = formatScore(toWhite(g.playedScore, mover));
    switch (g.grade) {
      case 'brilliant':
        return `A sacrifice that works: the engine still rates the position ${evalText}.`;
      case 'great':
        return `The only move that keeps the evaluation (${evalText}). Everything else is clearly worse.`;
      case 'best':
        return `Exactly what the engine would play. Evaluation ${evalText}.`;
      case 'excellent':
        return `Nearly as strong as the engine's ${bestSan}. Evaluation ${evalText}.`;
      case 'good':
        return `A solid move. ${bestSan} was a little stronger.`;
      case 'book': {
        const name = openingName(this.game.fens());
        return name ? `Known opening theory: ${name}.` : 'Known opening theory.';
      }
      case 'forced':
        return 'There was nothing else to play.';
      case 'interesting':
        return `It gives up material for activity. The position stays playable (${evalText}), though ${bestSan} was more precise.`;
      default: {
        const after = this.usable(fenAfter);
        const reply = after?.lines[0]?.pv[0];
        let why = '';
        if (reply) {
          const k = `${fenKey(fenAfter)}|${reply}`;
          if (!this.replyText.has(k)) this.replyText.set(k, describeReply(fenAfter, reply, lineScore(after!.lines[0])));
          why = ` It allows ${this.replyText.get(k)}.`;
        }
        const lost = g.grade === 'miss' ? ` ${bestSan} would have kept a winning position.` : ` Best was ${bestSan}.`;
        const beforeText = formatScore(toWhite(g.bestScore, mover));
        return `The evaluation goes from ${beforeText} to ${evalText}.${why}${lost}`;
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
      const icon = g && g.grade !== 'best' && g.grade !== 'excellent' && g.grade !== 'good' ? gradeIcon(g.grade, 16) : '';
      return `<button type="button" class="mv${cur}" data-act="goto" data-ply="${idx + 1}"${g ? ` data-grade="${g.grade}" title="${GRADE_LABEL[g.grade]}"` : ''}>${figurine(p.san, p.color)}${icon}</button>`;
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
    list.innerHTML = html || '<li class="empty">Drag a piece to make a move. The engine suggests the best reply for whoever is to move.</li>';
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

    // Accuracy per side, once enough moves are graded.
    const losses: Record<'w' | 'b', number[]> = { w: [], b: [] };
    plies.forEach((p, idx) => {
      const g = this.gradeOf(idx);
      if (g && g.grade !== 'book' && g.grade !== 'forced') losses[p.color].push(g.loss);
    });
    const acc = (c: 'w' | 'b') => accuracyFromLosses(losses[c]);
    const aw = acc('w');
    const ab = acc('b');
    this.q('.accuracy').innerHTML =
      this.settings.grades && losses.w.length + losses.b.length >= 4
        ? `<span>Accuracy</span><span class="acc w">White ${aw !== null ? aw.toFixed(1) : '—'}</span><span class="acc b">Black ${ab !== null ? ab.toFixed(1) : '—'}</span>`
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
      el.textContent = `${this.engine.name.replace(/\s+\d{6,}.*$/, '')} ready${this.engine.threads > 1 ? `, ${this.engine.threads} threads` : ''}`;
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
