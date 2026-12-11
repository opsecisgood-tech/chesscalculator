/**
 * The Courses view: the course map with the coach's pick, and the lesson
 * player that runs each exercise on the board.
 */
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { other, parseUci, turnOf } from '../core/chessutil';
import { aimsToDraw, kingDanger } from '../core/danger';
import { simpleWhy } from '../core/coach';
import {
  COURSES,
  checkGoal,
  fallbackDefense,
  findLesson,
  freeDests,
  freeMove,
  nextLesson,
  openingRule,
  placementFromFen,
  placementToFen,
  solveStars,
  starsFor,
  taskLabel,
  type Course,
  type Exercise,
  type Lesson,
  type Placement,
} from '../core/lessons';
import { courseProgress, recommend, recordLesson, totalStars, type Progress } from '../core/tutor';
import { DANGER_COLORS, type Arrow, type Board, type Mark, type Tint } from '../ui/board';
import { pieceUrl } from '../ui/pieces';
import { esc } from '../ui/notation';

export interface LessonHost {
  board: Board;
  sound(kind: 'move' | 'capture' | 'check' | 'end'): void;
  /** The engine's move for the side to move, or null when the engine isn't there. */
  bestMove(fen: string, ms: number): Promise<string | null>;
  /** How many centipawns `uci` gives away compared with the best move, or null when it can't tell. */
  judge(fen: string, uci: string): Promise<{ loss: number; best: string } | null>;
  progress(): Progress;
  saveProgress(p: Progress): void;
  /** The player's state changed: redraw the banner above the board. */
  changed(): void;
}

type Tone = 'good' | 'bad' | 'info';

interface Run {
  course: Course;
  lesson: Lesson;
  index: number;
  slips: number;
  finished: { stars: 1 | 2 | 3 } | null;
}

/** State of the exercise on the board. */
interface Ex {
  ex: Exercise;
  fen: string;
  placement: Placement | null;
  starsLeft: Square[];
  moves: number;
  par: number;
  line: number;
  wrong: Set<number>;
  hint: number;
  /** Hints already counted as a slip for this position. */
  hintCounted: boolean;
  say: { tone: Tone; text: string } | null;
  busy: boolean;
  solved: boolean;
  failed: boolean;
  lastMove: [Square, Square] | null;
  arrow: { uci: string; color: string } | null;
}

const STAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 6 6.5.8-4.8 4.5 1.2 6.5L12 17.3l-5.8 3.1 1.2-6.5L2.6 9.4l6.5-.8z"/></svg>';

function starRow(n: number, of = 3): string {
  let s = '';
  for (let i = 0; i < of; i++) s += `<span class="${i < n ? 'on' : ''}">${STAR_ICON}</span>`;
  return `<span class="lx-stars" role="img" aria-label="${n} of ${of} stars">${s}</span>`;
}

const PRAISE = ['Well done!', 'Nice!', 'You got it!', 'Great job!', 'Exactly!'];

export class LessonPlayer {
  private run: Run | null = null;
  private cur: Ex | null = null;
  private timer = 0;
  /** Bumped whenever the board changes hands, so late engine answers are ignored. */
  private gen = 0;
  private open = false;

  constructor(
    readonly el: HTMLElement,
    private host: LessonHost,
  ) {
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-lx]');
      if (!b || (b as HTMLButtonElement).disabled) return;
      e.stopPropagation();
      switch (b.dataset.lx) {
        case 'lesson':
          this.start(b.dataset.id!);
          break;
        case 'map':
          this.showMap();
          break;
        case 'hint':
          this.nextHint();
          break;
        case 'restart':
          this.loadExercise();
          break;
        case 'next':
          this.next();
          break;
        case 'answer':
          this.answer(Number(b.dataset.i));
          break;
        case 'again':
          if (this.run) this.start(this.run.lesson.id);
          break;
      }
    });
  }

  /* ================= showing and hiding ================= */

  /** The Courses view opened: show the map, or carry on with the open lesson. */
  show() {
    this.open = true;
    if (this.run && !this.run.finished && this.cur) this.paintExercise();
    else if (this.run?.finished) this.render();
    else this.showMap();
  }

  /** The Courses view closed: stop timers and forget pending engine answers. */
  hide() {
    this.open = false;
    this.stopTimers();
    this.host.board.setTargets([]);
    this.host.board.setEngineArrows([]);
    this.host.board.setEngineMarks([]);
    this.host.board.setTints([]);
    this.host.board.setBadge(null, '', 'lesson');
  }

  state(): 'map' | 'on' | 'done' {
    return !this.run ? 'map' : this.run.finished ? 'done' : 'on';
  }

  inLesson(): boolean {
    return !!this.run && !this.run.finished;
  }

  showMap() {
    this.stopTimers();
    this.run = null;
    this.cur = null;
    const b = this.host.board;
    b.setTargets([]);
    b.setEngineArrows([]);
    b.setEngineMarks([]);
    b.setTints([]);
    b.setBadge(null, '', 'lesson');
    b.setPosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { animate: false, lastMove: null, check: null });
    this.render();
    this.el.closest('.panel')?.scrollTo({ top: 0 });
    this.host.changed();
  }

  /** Opens a lesson by id (from the map, the coach's pick, or a game). */
  start(id: string) {
    const found = findLesson(id);
    if (!found) return;
    this.stopTimers();
    this.run = { course: found.course, lesson: found.lesson, index: 0, slips: 0, finished: null };
    this.loadExercise();
    this.el.closest('.panel')?.scrollTo({ top: 0 });
    // On a phone the board sits above the lesson card: bring it into view.
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => document.querySelector('.stage')?.scrollIntoView({ block: 'start' }));
    }
  }

  /* ================= the banner above the board ================= */

  /** The side you play in this exercise: whoever moves first in it (White in all but a few). */
  side(): 'w' | 'b' {
    const ex = this.cur?.ex;
    return ex && ex.kind !== 'stars' && ex.kind !== 'quiz' ? turnOf(ex.fen) : 'w';
  }

  /** For the coach's chat: the board and the exercise on it (no answers). */
  chatInfo(): { fen: string; side: 'w' | 'b'; lesson: { title: string; task: string; prompt: string; hint?: string } | null } | null {
    const c = this.cur;
    if (!this.open) return null;
    if (!c || !this.run || this.run.finished) return { fen: c?.fen ?? '8/8/8/8/8/8/8/8 w - - 0 1', side: 'w', lesson: null };
    const ex = c.ex;
    const prompt = ex.kind === 'quiz' ? `${ex.prompt} Choices: ${ex.options.join('; ')}.` : ex.prompt;
    return { fen: c.fen, side: this.side(), lesson: { title: this.run.lesson.title, task: taskLabel(ex), prompt, hint: ex.hint } };
  }

  banner(): { title: string; sub: string; tone: 'you' | 'won' | 'edit' | 'lost'; action?: { label: string; lx: string } } {
    if (!this.run) return { title: 'Courses', sub: 'Pick a lesson to start. Your progress is saved on this device.', tone: 'edit' };
    if (this.run.finished) {
      const n = nextLesson(this.run.lesson.id);
      return { title: 'Lesson complete!', sub: this.run.lesson.title, tone: 'won', action: n ? { label: 'Next lesson', lx: 'next' } : undefined };
    }
    const c = this.cur!;
    if (c.solved) return { title: 'Solved!', sub: this.isLast() ? 'Finish to see your stars.' : 'On to the next one.', tone: 'won', action: { label: this.isLast() ? 'Finish' : 'Next', lx: 'next' } };
    if (c.failed) return { title: 'Not this time', sub: 'Have another go.', tone: 'lost', action: { label: 'Try again', lx: 'restart' } };
    const sub =
      c.ex.kind === 'stars'
        ? `${c.starsLeft.length} star${c.starsLeft.length === 1 ? '' : 's'} left${c.moves ? `, ${c.moves} move${c.moves === 1 ? '' : 's'} so far` : ''}`
        : c.ex.kind === 'quiz'
          ? 'Pick an answer in the lesson card.'
          : c.busy
            ? 'Wait a moment…'
            : `You play ${this.side() === 'b' ? 'Black' : 'White'}. Drag a piece, or tap it to see where it can go.`;
    return { title: taskLabel(c.ex), sub, tone: 'you' };
  }

  /* ================= board callbacks ================= */

  dests(from: Square): Square[] | null {
    const c = this.cur;
    if (!c || c.busy || c.solved || c.failed || this.run?.finished) return null;
    switch (c.ex.kind) {
      case 'quiz':
        return null;
      case 'stars': {
        if (c.ex.fixed?.includes(from) || c.placement!.get(from)?.[0] !== 'w') return null;
        return freeDests(c.placement!, from);
      }
      default: {
        if (c.ex.kind === 'line' && c.line % 2 === 1) return null;
        const chess = new Chess(c.fen);
        // You play whoever moves first in the exercise (Black in a few of them).
        if (chess.turn() !== turnOf(c.ex.fen)) return null;
        const list = chess.moves({ square: from, verbose: true }).map((m) => m.to);
        return list.length ? [...new Set(list)] : null;
      }
    }
  }

  move(from: Square, to: Square, promo?: PieceSymbol) {
    const c = this.cur;
    if (!c || !this.dests(from)?.includes(to)) {
      this.paintBoard(false);
      return;
    }
    c.arrow = null;
    c.hint = 0;
    c.hintCounted = false;
    switch (c.ex.kind) {
      case 'stars':
        return this.moveStars(c, from, to, promo);
      case 'move':
        return this.moveGoal(c, from, to, promo);
      case 'line':
        return this.moveLine(c, from, to, promo);
      case 'play':
        return this.movePlay(c, from, to, promo);
      case 'good':
        return this.moveGood(c, from, to, promo);
    }
  }

  /* ================= exercises ================= */

  private isLast(): boolean {
    return !!this.run && this.run.index >= this.run.lesson.exercises.length - 1;
  }

  private loadExercise() {
    const run = this.run;
    if (!run) return;
    this.stopTimers();
    const ex = run.lesson.exercises[run.index];
    const prevFen = this.cur?.fen;
    this.host.board.clearUserDrawings();
    const placement = ex.kind === 'stars' ? placementFromFen(ex.fen) : null;
    const fen = ex.kind === 'stars' ? placementToFen(placement!) : ex.kind === 'quiz' ? (ex.fen ?? prevFen ?? '8/8/8/8/8/8/8/8 w - - 0 1') : ex.fen;
    this.cur = {
      ex,
      fen,
      placement,
      starsLeft: ex.kind === 'stars' ? [...ex.stars] : [],
      moves: 0,
      par: ex.kind === 'stars' ? (solveStars(placement!, ex.stars, ex.fixed)?.length ?? 0) : 0,
      line: 0,
      wrong: new Set(),
      hint: 0,
      hintCounted: false,
      say: null,
      busy: false,
      solved: false,
      failed: false,
      lastMove: null,
      arrow: null,
    };
    this.paintExercise();
  }

  private paintExercise() {
    this.paintBoard(false);
    this.render();
    this.host.changed();
  }

  /** "Next" or "Try again" from the banner above the board. */
  act(lx: string) {
    if (lx === 'next') this.next();
    else if (lx === 'restart') this.loadExercise();
  }

  private next() {
    const run = this.run;
    if (!run) return;
    if (run.finished) {
      const n = nextLesson(run.lesson.id);
      if (n) this.start(n.lesson.id);
      else this.showMap();
      return;
    }
    if (!this.cur?.solved) return;
    if (this.isLast()) this.finish();
    else {
      run.index++;
      this.loadExercise();
    }
  }

  private finish() {
    const run = this.run!;
    const stars = starsFor(run.slips);
    run.finished = { stars };
    this.host.saveProgress(recordLesson(this.host.progress(), run.lesson.id, stars));
    this.host.sound('end');
    const b = this.host.board;
    b.setTargets([]);
    b.setEngineArrows([]);
    b.setEngineMarks([]);
    b.setTints([]);
    this.render();
    this.host.changed();
  }

  private say(tone: Tone, text: string) {
    if (this.cur) this.cur.say = { tone, text };
  }

  private slip() {
    if (this.run) this.run.slips++;
  }

  private solved(text: string) {
    const c = this.cur!;
    c.solved = true;
    c.busy = false;
    const done = c.ex.done ?? PRAISE[(this.run!.index + this.run!.lesson.id.length) % PRAISE.length];
    this.say('good', text && text !== done ? `${text} ${done}` : done);
    this.host.sound('end');
  }

  /** Shows a wrong move for a moment, then puts the position back. */
  private undoSoon(c: Ex, fenBack: string, ms = 1500) {
    c.busy = true;
    const gen = this.gen;
    this.timer = window.setTimeout(() => {
      if (gen !== this.gen || this.cur !== c) return;
      c.busy = false;
      c.fen = fenBack;
      c.lastMove = null;
      this.host.board.setBadge(null, '', 'lesson');
      this.paintBoard(true);
      this.host.changed();
    }, ms);
  }

  private playSound(chess: Chess, captured: boolean) {
    this.host.sound(chess.isCheckmate() ? 'end' : chess.inCheck() ? 'check' : captured ? 'capture' : 'move');
  }

  private moveStars(c: Ex, from: Square, to: Square, promo?: PieceSymbol) {
    const captured = c.placement!.has(to);
    c.placement = freeMove(c.placement!, from, to, promo ?? 'q');
    c.fen = placementToFen(c.placement);
    c.moves++;
    c.lastMove = [from, to];
    const got = c.starsLeft.includes(to);
    c.starsLeft = c.starsLeft.filter((s) => s !== to);
    this.host.sound(captured ? 'capture' : 'move');
    if (!c.starsLeft.length) {
      const extra = Math.max(0, c.moves - c.par);
      if (extra > 0) this.run!.slips += extra;
      this.solved(extra > 0 ? `Done in ${c.moves} moves. It can be done in ${c.par}, so try that next time.` : `Done in ${c.moves} moves, the fewest possible!`);
    } else if (got) {
      this.say('good', `Got one! ${c.starsLeft.length} to go.`);
    } else {
      c.say = null;
    }
    this.paintExercise();
  }

  private moveGoal(c: Ex, from: Square, to: Square, promo?: PieceSymbol) {
    if (c.ex.kind !== 'move') return;
    const chess = new Chess(c.fen);
    const m = chess.move({ from, to, promotion: promo ?? 'q' });
    const res = checkGoal(c.fen, m.lan, c.ex.goal);
    const back = c.fen;
    c.fen = m.after;
    c.lastMove = [from, to];
    this.playSound(new Chess(m.after), !!m.captured);
    if (res.ok) {
      this.solved(res.why);
    } else {
      this.slip();
      this.say('bad', `${res.why} Try again.`);
      this.host.board.setBadge(to, '<span class="lx-x" aria-label="Not this one">✕</span>', 'lesson');
      this.undoSoon(c, back, 1800);
    }
    this.paintExercise();
  }

  private moveLine(c: Ex, from: Square, to: Square, promo?: PieceSymbol) {
    if (c.ex.kind !== 'line') return;
    const ex = c.ex;
    const chess = new Chess(c.fen);
    const m = chess.move({ from, to, promotion: promo ?? 'q' });
    const want = ex.moves[c.line];
    const back = c.fen;
    c.fen = m.after;
    c.lastMove = [from, to];
    this.playSound(new Chess(m.after), !!m.captured);
    if (m.lan !== want && !(want.length === 4 && m.lan === `${want}q`)) {
      this.slip();
      this.say('bad', `Not quite. ${ex.steps[c.line / 2]}`);
      this.host.board.setBadge(to, '<span class="lx-x" aria-label="Not this one">✕</span>', 'lesson');
      this.undoSoon(c, back, 1600);
      this.paintExercise();
      return;
    }
    c.line++;
    if (c.line >= ex.moves.length) {
      this.solved('');
      this.paintExercise();
      return;
    }
    // My scripted reply, then your next step.
    this.say('good', 'Good!');
    c.busy = true;
    this.paintExercise();
    const gen = this.gen;
    this.timer = window.setTimeout(() => {
      if (gen !== this.gen || this.cur !== c) return;
      const reply = parseUci(ex.moves[c.line]);
      const ch = new Chess(c.fen);
      const r = ch.move({ from: reply.from, to: reply.to, promotion: reply.promotion });
      c.fen = r.after;
      c.lastMove = [r.from, r.to];
      c.line++;
      c.busy = false;
      this.playSound(new Chess(r.after), !!r.captured);
      if (c.line >= ex.moves.length) this.solved('');
      else this.say('info', `I played ${r.san}. ${ex.steps[c.line / 2]}`);
      this.paintExercise();
    }, 650);
  }

  private movePlay(c: Ex, from: Square, to: Square, promo?: PieceSymbol) {
    const chess = new Chess(c.fen);
    const m = chess.move({ from, to, promotion: promo ?? 'q' });
    c.fen = m.after;
    c.lastMove = [from, to];
    c.moves++;
    this.playSound(chess, !!m.captured);
    if (chess.isCheckmate()) {
      this.solved(`Checkmate in ${c.moves} moves!`);
      this.paintExercise();
      return;
    }
    if (chess.isStalemate()) return this.fail(c, "Stalemate! My king isn't in check but has no moves, so it's a draw. Always leave the king a square until you can checkmate.");
    if (chess.isDraw()) return this.fail(c, "That's a draw. Try again!");
    if (c.moves >= 50) return this.fail(c, "That's taking a long time. Push my king to the edge first, then checkmate it. Try again!");
    c.busy = true;
    c.say = null;
    this.paintExercise();
    const gen = this.gen;
    const fen = c.fen;
    const started = Date.now();
    void this.host.bestMove(fen, 350).then((uci) => {
      if (gen !== this.gen || this.cur !== c) return;
      const reply = uci ?? fallbackDefense(fen);
      const wait = Math.max(0, 450 - (Date.now() - started));
      this.timer = window.setTimeout(() => {
        if (gen !== this.gen || this.cur !== c || !reply) return;
        const ch = new Chess(fen);
        const p = parseUci(reply);
        const r = ch.move({ from: p.from, to: p.to, promotion: p.promotion });
        c.fen = r.after;
        c.lastMove = [r.from, r.to];
        c.busy = false;
        this.playSound(ch, !!r.captured);
        if (r.captured) return this.fail(c, `I took your ${r.captured === 'q' ? 'queen' : 'rook'}! Keep your pieces away from my king unless they're protected. Try again.`);
        if (ch.isDraw()) return this.fail(c, "That's a draw. Try again!");
        this.paintExercise();
      }, wait);
    });
  }

  private fail(c: Ex, text: string) {
    c.failed = true;
    c.busy = false;
    this.slip();
    this.say('bad', text);
    this.paintExercise();
  }

  private moveGood(c: Ex, from: Square, to: Square, promo?: PieceSymbol) {
    if (c.ex.kind !== 'good') return;
    const ex = c.ex;
    const chess = new Chess(c.fen);
    const back = c.fen;
    const m = chess.move({ from, to, promotion: promo ?? 'q' });
    c.fen = m.after;
    c.lastMove = [from, to];
    this.playSound(chess, !!m.captured);
    const rule = ex.opening ? openingRule(back, m.lan) : null;
    if (rule) {
      this.slip();
      this.say('bad', `${rule} Try again.`);
      this.host.board.setBadge(to, '<span class="lx-x" aria-label="Not this one">✕</span>', 'lesson');
      this.undoSoon(c, back, 1800);
      this.paintExercise();
      return;
    }
    c.busy = true;
    this.say('info', 'Let me check that move…');
    this.paintExercise();
    const gen = this.gen;
    void this.host.judge(back, m.lan).then((j) => {
      if (gen !== this.gen || this.cur !== c) return;
      c.busy = false;
      if (!j) {
        this.solved("I couldn't check it with the engine, so I'll trust you.");
      } else if (j.loss <= ex.maxLoss) {
        const why = simpleWhy(back, m.lan).text;
        const bestSan = j.best && j.best !== m.lan ? new Chess(back).move(parseUci(j.best)).san : '';
        this.solved(`Good move! ${why}${bestSan ? ` My favorite here was ${bestSan}.` : ''}`.trim());
      } else {
        this.slip();
        this.say('bad', `Hmm, that one isn't great: the engine says it gives away about ${Math.max(1, Math.round(j.loss / 100))} pawn${j.loss >= 150 ? 's' : ''} of value. ${ex.hint ?? ''} Try again.`.trim());
        this.undoSoon(c, back, 1800);
      }
      this.paintExercise();
    });
  }

  private answer(i: number) {
    const c = this.cur;
    if (!c || c.ex.kind !== 'quiz' || c.solved || c.wrong.has(i)) return;
    if (i === c.ex.answer) {
      this.solved(c.ex.why);
    } else {
      c.wrong.add(i);
      this.slip();
      this.say('bad', 'Not quite. Have another look.');
    }
    this.paintExercise();
  }

  /* ================= hints ================= */

  private nextHint() {
    const c = this.cur;
    if (!c || c.solved || c.failed || c.busy || c.ex.kind === 'quiz') return;
    c.hint = Math.min(c.hint + 1, this.hintSteps(c));
    if (c.hint >= 2 && !c.hintCounted) {
      c.hintCounted = true;
      this.slip();
    }
    const text = this.hintText(c);
    this.say('info', text);
    if (c.hint >= 2) {
      const uci = this.answerMove(c);
      if (uci) c.arrow = { uci, color: '#f4a531' };
      else if (c.ex.kind === 'play' || c.ex.kind === 'good') {
        // Ask the engine for its move.
        const gen = this.gen;
        const fen = c.fen;
        this.say('info', 'Let me look…');
        void this.host.bestMove(fen, 600).then((best) => {
          if (gen !== this.gen || this.cur !== c || c.fen !== fen) return;
          if (best) {
            c.arrow = { uci: best, color: '#f4a531' };
            this.say('info', 'Try the move on the arrow.');
          } else this.say('info', "I can't see a move right now. Try something that follows the hint.");
          this.paintExercise();
        });
      }
    }
    this.paintExercise();
  }

  private hintSteps(c: Ex): number {
    return c.ex.kind === 'move' ? 3 : 2;
  }

  private hintText(c: Ex): string {
    const ex = c.ex;
    if (c.hint === 1) {
      if (ex.kind === 'line') return ex.hint && c.line === 0 ? ex.hint : ex.steps[c.line / 2];
      return ex.hint ?? this.defaultHint(c);
    }
    if (ex.kind === 'move' && c.hint === 2) return 'Start with the piece in the circle.';
    return 'Try the move on the arrow.';
  }

  private defaultHint(c: Ex): string {
    switch (c.ex.kind) {
      case 'stars':
        return 'Find a star your piece can reach in one move, or a square that gets it closer.';
      case 'play':
        return 'Use your pieces to shrink the space my king has, one row at a time.';
      case 'good':
        return 'Think: center, develop, castle.';
      default:
        return 'Look at every check and every capture first.';
    }
  }

  /** The move a hint points at, when the exercise knows it. */
  private answerMove(c: Ex): string | null {
    switch (c.ex.kind) {
      case 'stars': {
        const path = solveStars(c.placement!, c.starsLeft, c.ex.fixed);
        return path?.[0] ? path[0].from + path[0].to : null;
      }
      case 'move':
        return c.ex.solution;
      case 'line':
        return c.ex.moves[c.line] ?? null;
      default:
        return null;
    }
  }

  /* ================= drawing ================= */

  private paintBoard(animate: boolean) {
    const c = this.cur;
    const b = this.host.board;
    if (!c) return;
    let check: Square | null = null;
    if (c.ex.kind !== 'stars') {
      try {
        const chess = new Chess(c.fen);
        if (chess.inCheck()) check = chess.findPiece({ type: 'k', color: chess.turn() })[0] ?? null;
      } catch {
        /* not a full position */
      }
    }
    // You play the side that moves first in the exercise, from the bottom of the board.
    b.setOrientation(this.side());
    b.setPosition(c.fen, { animate, lastMove: c.lastMove, check });
    b.setTargets(c.solved ? [] : c.starsLeft);
    const arrows: Arrow[] = [];
    const marks: Mark[] = [];
    if (c.arrow && !c.solved) {
      const m = parseUci(c.arrow.uci);
      if (c.ex.kind === 'move' && c.hint === 2) marks.push({ square: m.from, color: c.arrow.color });
      else arrows.push({ from: m.from, to: m.to, color: c.arrow.color, width: 16, opacity: 0.95 });
    }
    const pic = this.matePicture(c);
    b.setEngineArrows([...arrows, ...pic.arrows]);
    b.setEngineMarks(marks);
    b.setTints(pic.tints);
    if (!c.busy) b.setBadge(null, '', 'lesson');
  }

  /**
   * The checkmate arrows a lesson asks for. "threat": what would checkmate you
   * (red) and my pieces aiming at your king (orange). "net": why a king is
   * checkmated: the check in red, and which piece covers each square around it.
   */
  private matePicture(c: Ex): { arrows: Arrow[]; tints: Tint[] } {
    const arrows: Arrow[] = [];
    const tints: Tint[] = [];
    const ex = c.ex;
    if (!ex.show || ex.kind === 'stars') return { arrows, tints };
    let chess: Chess;
    try {
      chess = new Chess(c.fen);
    } catch {
      return { arrows, tints };
    }
    if (ex.show === 'threat') {
      // A quiz shows it with the answer; elsewhere it helps until you solve it.
      if (ex.kind === 'quiz' ? !c.solved : c.solved || c.failed) return { arrows, tints };
      const d = kingDanger(c.fen, chess.turn(), 'coach');
      if (!d) return { arrows, tints };
      for (const m of d.mates) arrows.push({ from: m.from, to: m.to, color: DANGER_COLORS.mate, width: 15, opacity: 0.95 });
      for (const a of aimsToDraw(d)) arrows.push({ from: a.from, to: a.to, color: DANGER_COLORS.aim, width: 8, opacity: 0.62 });
      for (const sq of d.covered) tints.push({ square: sq, color: DANGER_COLORS.mate, opacity: 0.2 });
      for (const m of d.mates) tints.push({ square: m.to, color: DANGER_COLORS.mate, opacity: 0.42 });
      return { arrows, tints };
    }
    // The net: once it's checkmate (or straight away in a quiz).
    if (ex.kind !== 'quiz' && !c.solved) return { arrows, tints };
    const victim = chess.inCheck() ? chess.turn() : other(chess.turn());
    const d = kingDanger(c.fen, victim, 'coach');
    if (!d) return { arrows, tints };
    for (const a of aimsToDraw(d, 12, 4)) {
      const check = a.to === d.king;
      arrows.push({ from: a.from, to: a.to, color: check ? DANGER_COLORS.mate : DANGER_COLORS.chance, width: check ? 14 : 8, opacity: check ? 0.9 : 0.7 });
    }
    tints.push({ square: d.king, color: DANGER_COLORS.mate, opacity: 0.4 });
    for (const sq of d.covered) tints.push({ square: sq, color: DANGER_COLORS.chance, opacity: 0.3 });
    for (const sq of d.blocked) tints.push({ square: sq, color: DANGER_COLORS.gold, opacity: 0.28 });
    for (const sq of d.escapes) tints.push({ square: sq, color: '#ffffff', opacity: 0.25 });
    return { arrows, tints };
  }

  private render() {
    if (!this.open) return;
    const run = this.run;
    if (!run) {
      this.el.innerHTML = this.mapHtml();
      return;
    }
    if (run.finished) {
      this.el.innerHTML = this.doneHtml(run);
      return;
    }
    this.el.innerHTML = this.lessonHtml(run, this.cur!);
  }

  private mapHtml(): string {
    const p = this.host.progress();
    const pick = recommend(p);
    const total = totalStars(p);
    const pickHtml = pick
      ? `<div class="lx-pick" data-from-games="${pick.fromGames}">
          <span class="coach-face" aria-hidden="true" style="background-image:${pieceUrl('bn')}"></span>
          <div class="lx-pick-body">
            <p class="lx-pick-label">${pick.fromGames ? 'Coach recommends' : 'Up next'}</p>
            <p class="lx-pick-title">Course ${pick.course.n}: ${esc(pick.lesson.title)}</p>
            <p class="lx-pick-why">${esc(pick.why)}</p>
            <button type="button" class="primary" data-lx="lesson" data-id="${pick.lesson.id}">Start lesson</button>
          </div>
        </div>`
      : `<div class="lx-pick"><span class="coach-face" aria-hidden="true" style="background-image:${pieceUrl('bn')}"></span><div class="lx-pick-body"><p class="lx-pick-title">You finished every lesson!</p><p class="lx-pick-why">Go for three stars on each one, or play me in the Play coach tab.</p></div></div>`;
    const courses = COURSES.map((course) => {
      const cp = courseProgress(p, course);
      const full = cp.done === cp.total;
      const isPick = pick?.course === course;
      const lessons = course.lessons
        .map((l) => {
          const stars = p.lessons[l.id] ?? 0;
          return `<li><button type="button" data-lx="lesson" data-id="${l.id}" class="${stars ? 'done' : ''}${pick?.lesson === l ? ' picked' : ''}"><span class="lx-ltitle">${esc(l.title)}</span>${starRow(stars)}</button></li>`;
        })
        .join('');
      return `<li class="lx-course${full ? ' full' : ''}">
        <details${isPick || (!pick && course.n === 1) ? ' open' : ''}>
          <summary><span class="lx-num">${course.n}</span><span class="lx-ctitle">${esc(course.title)}</span><span class="lx-cprog">${cp.done}/${cp.total}</span></summary>
          <p class="lx-blurb">${esc(course.blurb)}</p>
          <ul class="lx-lessons">${lessons}</ul>
        </details>
      </li>`;
    }).join('');
    return `
      <div class="lx-head"><h2>Courses</h2><span class="lx-total">${STAR_ICON}<b>${total.stars}</b> of ${total.max}</span></div>
      ${pickHtml}
      <ol class="lx-courses">${courses}</ol>
      <p class="fine">${COURSES.length} courses, from how the pieces move to checkmate attacks and defence. Stars show how cleanly you solved each lesson.</p>`;
  }

  private lessonHtml(run: Run, c: Ex): string {
    const ex = c.ex;
    const n = run.lesson.exercises.length;
    const dots = run.lesson.exercises
      .map((_, i) => `<li class="${i < run.index || (i === run.index && c.solved) ? 'done' : i === run.index ? 'now' : ''}"></li>`)
      .join('');
    const prompt =
      ex.kind === 'line' && c.line === 0 && !c.say ? `${ex.prompt} ${ex.steps[0]}` : ex.prompt;
    const sayTone = c.say?.tone ?? 'info';
    const say = c.say ? `<p class="lx-say-text" data-tone="${sayTone}">${esc(c.say.text)}</p>` : '';
    let quiz = '';
    if (ex.kind === 'quiz') {
      quiz = `<div class="lx-quiz" role="group" aria-label="Answers">${ex.options
        .map((o, i) => {
          const state = c.solved && i === ex.answer ? 'right' : c.wrong.has(i) ? 'wrong' : '';
          return `<button type="button" data-lx="answer" data-i="${i}" class="${state}"${c.solved || c.wrong.has(i) ? ' disabled' : ''}>${esc(o)}</button>`;
        })
        .join('')}</div>`;
    }
    const actions: string[] = [];
    if (c.solved) actions.push(`<button type="button" class="primary" data-lx="next">${this.isLast() ? 'Finish' : 'Next'}</button>`);
    else if (c.failed) actions.push('<button type="button" class="primary" data-lx="restart">Try again</button>');
    else {
      if (ex.kind !== 'quiz') {
        const steps = this.hintSteps(c);
        const label = c.hint === 0 ? 'Hint' : c.hint >= steps ? 'Hint shown' : c.hint === steps - 1 ? 'Show me' : 'More help';
        actions.push(`<button type="button" class="primary" data-lx="hint"${c.hint >= steps || c.busy ? ' disabled' : ''}>${label}</button>`);
      }
      if (c.moves > 0 || c.line > 0) actions.push('<button type="button" class="ghost" data-lx="restart">Start over</button>');
    }
    return `
      <div class="lx-top">
        <button type="button" class="lx-back" data-lx="map" aria-label="Back to all courses">‹ Courses</button>
        <span class="lx-where">Course ${run.course.n}: ${esc(run.course.title)}</span>
      </div>
      <h2 class="lx-title">${esc(run.lesson.title)}</h2>
      <ol class="lx-dots" aria-label="Exercise ${run.index + 1} of ${n}">${dots}</ol>
      ${run.index === 0 && !c.solved ? `<p class="lx-intro">${esc(run.lesson.intro)}</p>` : ''}
      <div class="lx-coach">
        <span class="coach-face" aria-hidden="true" style="background-image:${pieceUrl('bn')}"></span>
        <div class="coach-say lx-say" aria-live="polite">
          <p class="lx-prompt">${esc(prompt)}</p>
          ${say}
        </div>
      </div>
      ${quiz}
      <div class="coach-actions lx-actions">${actions.join('')}</div>`;
  }

  private doneHtml(run: Run): string {
    const stars = run.finished!.stars;
    const next = nextLesson(run.lesson.id);
    const msg = stars === 3 ? 'Perfect: no slips at all!' : stars === 2 ? 'Nicely done. A couple of slips.' : 'You got through it! Try again for more stars.';
    return `
      <div class="lx-top">
        <button type="button" class="lx-back" data-lx="map" aria-label="Back to all courses">‹ Courses</button>
        <span class="lx-where">Course ${run.course.n}: ${esc(run.course.title)}</span>
      </div>
      <div class="lx-done">
        ${starRow(stars)}
        <h2>${esc(run.lesson.title)}: complete!</h2>
        <p>${msg}</p>
        <div class="coach-actions lx-actions">
          ${next ? `<button type="button" class="primary" data-lx="next">Next: ${esc(next.lesson.title)}</button>` : '<button type="button" class="primary" data-lx="map">Back to courses</button>'}
          ${stars < 3 ? '<button type="button" data-lx="again">Try for 3 stars</button>' : ''}
        </div>
        ${next && next.course !== run.course ? `<p class="fine">That was the last lesson of Course ${run.course.n}. Next up: Course ${next.course.n}, ${esc(next.course.title)}.</p>` : ''}
      </div>`;
  }

  private stopTimers() {
    this.gen++;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = 0;
    if (this.cur) this.cur.busy = false;
  }
}
