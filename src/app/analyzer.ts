/**
 * Schedules engine work: the position on the board first, then (when idle)
 * quick checks of earlier positions so every move in the game can be graded.
 */
import { Chess } from 'chess.js';
import { Engine, type EngineLine, type SearchProgress } from '../engine/engine';
import { fenKey } from '../core/chessutil';
import type { Score } from '../core/evaluation';

export interface PositionResult {
  fen: string;
  lines: EngineLine[];
  byDepth: Map<number, EngineLine[]>;
  depth: number;
  multipv: number;
  nps: number;
  /** The requested search finished (not stopped early by a newer request). */
  done: boolean;
  /** Search budget this result was produced with (ms, 0 = unlimited, -1 = quick review). */
  budget: number;
  /** Extra single-move evaluations (mover's point of view). */
  moveScores: Map<string, Score>;
}

export interface FocusRequest {
  fen: string;
  multipv: number;
  movetime: number;
}

const REVIEW_DEPTH = 12;

export class Analyzer {
  readonly cache = new Map<string, PositionResult>();
  private focusRunning = false;
  private reviewQueue: string[] = [];
  private reviewing = false;
  private scoring = false;
  private generation = 0;

  /** Live updates for the focused position. */
  onFocusUpdate: (r: PositionResult) => void = () => {};
  /** Fired when any cached position gains a usable result (for grading). */
  onCacheUpdate: (fen: string) => void = () => {};

  constructor(readonly engine: Engine) {}

  get(fen: string): PositionResult | undefined {
    return this.cache.get(fenKey(fen));
  }

  /** Usable for grading moves. */
  hasReview(fen: string): boolean {
    const r = this.get(fen);
    return !!r && r.depth >= 10 && r.lines.length >= Math.min(2, legalCount(fen));
  }

  isSearching(): boolean {
    return this.focusRunning;
  }

  /** Any engine work at all: the board's position, grading in the background, or scoring a move. */
  isBusy(): boolean {
    return this.focusRunning || this.reviewing || this.scoring;
  }

  /** Analyses the position on the board, reusing a finished result when it is good enough. */
  setFocus(req: FocusRequest) {
    const gen = ++this.generation;
    const key = fenKey(req.fen);
    const cached = this.cache.get(key);
    const legal = legalCount(req.fen);
    if (legal === 0) {
      this.focusRunning = false;
      this.engine.stop();
      this.onFocusUpdate(this.emptyResult(req.fen));
      this.pumpReview();
      return;
    }
    const multipv = Math.min(req.multipv, legal);
    const budgetOk = (b: number) => b !== -1 && (req.movetime === 0 ? b === 0 : b === 0 || b >= req.movetime);
    if (cached && cached.done && cached.multipv >= multipv && budgetOk(cached.budget)) {
      this.focusRunning = false;
      this.engine.stop();
      this.onFocusUpdate(cached);
      this.pumpReview();
      return;
    }
    if (cached && cached.lines.length) this.onFocusUpdate({ ...cached, done: false });
    this.focusRunning = true;
    const fen = req.fen;
    void this.engine
      .search({ fen, multipv, movetime: req.movetime || undefined }, (p) => {
        if (gen !== this.generation) return;
        this.store(fen, p, multipv, req.movetime, false);
        this.onFocusUpdate(this.cache.get(key)!);
      })
      .then((p) => {
        if (gen !== this.generation) return;
        this.focusRunning = false;
        if (p) {
          const r = this.store(fen, p, multipv, req.movetime, true);
          this.onFocusUpdate(r);
          this.onCacheUpdate(fen);
        }
        this.pumpReview();
      });
  }

  /** Stops all work, background grading included, until the next setFocus (the Courses view uses the engine). */
  suspend() {
    this.generation++;
    this.reviewQueue = [];
    this.focusRunning = false;
    this.engine.stop();
  }

  /** Stops thinking about the focused position (used by "Stop" in unlimited mode). */
  stop() {
    this.engine.stop();
  }

  /** Scores a single move in `fen` (mover's point of view). */
  async scoreMove(fen: string, uci: string): Promise<Score | null> {
    const key = fenKey(fen);
    const r = this.cache.get(key);
    const known = r?.moveScores.get(uci);
    if (known) return known;
    const gen = this.generation;
    this.scoring = true;
    const p = await this.engine.search({ fen, multipv: 1, depth: REVIEW_DEPTH, searchmoves: [uci] });
    this.scoring = false;
    if (!p || gen !== this.generation) {
      this.pumpReview();
      return null;
    }
    const line = p.lines[0];
    if (!line) return null;
    const score: Score = line.mate !== undefined ? { mate: line.mate } : { cp: line.cp ?? 0 };
    this.cache.get(key)?.moveScores.set(uci, score);
    this.pumpReview();
    return score;
  }

  /** Positions to check in the background so the game's moves can be graded. */
  setReviewTargets(fens: string[]) {
    this.reviewQueue = fens.filter((f) => !this.hasReview(f) && legalCount(f) > 0);
    this.pumpReview();
  }

  private pumpReview() {
    if (this.reviewing || this.focusRunning || this.scoring) return;
    const next = this.reviewQueue.find((f) => !this.hasReview(f));
    if (!next) return;
    this.reviewing = true;
    const gen = this.generation;
    const multipv = Math.min(2, legalCount(next));
    void this.engine.search({ fen: next, multipv, depth: REVIEW_DEPTH }).then((p) => {
      this.reviewing = false;
      if (p) {
        this.store(next, p, multipv, -1, true);
        this.reviewQueue = this.reviewQueue.filter((f) => f !== next);
        this.onCacheUpdate(next);
      }
      // A focus search may have started meanwhile; it will call pumpReview when done.
      if (gen === this.generation || !this.focusRunning) this.pumpReview();
    });
  }

  private store(fen: string, p: SearchProgress, multipv: number, budget: number, done: boolean): PositionResult {
    const key = fenKey(fen);
    const prev = this.cache.get(key);
    // Never replace a deeper finished result with a shallower one.
    if (prev && prev.done && prev.depth > p.depth && prev.multipv >= multipv && done && budget === -1) return prev;
    const r: PositionResult = {
      fen,
      lines: p.lines,
      byDepth: p.byDepth,
      depth: p.depth,
      multipv,
      nps: p.nps,
      done,
      budget,
      moveScores: prev?.moveScores ?? new Map(),
    };
    if (prev && prev.done && !done && prev.depth > p.depth) {
      // Keep showing the earlier deep result's lines until the new search catches up,
      // but take the new per-depth snapshots for the Elo pick.
      r.lines = prev.lines;
      r.depth = prev.depth;
    }
    this.cache.set(key, r);
    return r;
  }

  private emptyResult(fen: string): PositionResult {
    return {
      fen,
      lines: [],
      byDepth: new Map(),
      depth: 0,
      multipv: 0,
      nps: 0,
      done: true,
      budget: 0,
      moveScores: new Map(),
    };
  }
}

const legalCache = new Map<string, number>();
export function legalCount(fen: string): number {
  const key = fenKey(fen);
  let n = legalCache.get(key);
  if (n === undefined) {
    try {
      n = new Chess(fen).moves().length;
    } catch {
      n = 0;
    }
    if (legalCache.size > 5000) legalCache.clear();
    legalCache.set(key, n);
  }
  return n;
}
