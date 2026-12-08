/** Grades a played move by how much of the winning chances it kept. */
import { Chess } from 'chess.js';
import type { EngineLine } from '../engine/engine';
import { VALUE, parseUci, winningCaptures } from './chessutil';
import { lineScore, negate, winPercent, type Score } from './evaluation';

export type Grade =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'interesting'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss'
  | 'forced';

export const GRADE_LABEL: Record<Grade, string> = {
  brilliant: 'Brilliant',
  great: 'Great move',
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

/** Annotation symbol in chess notation, where one exists. */
export const GRADE_SYMBOL: Partial<Record<Grade, string>> = {
  brilliant: '!!',
  great: '!',
  interesting: '!?',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

export interface GradeInput {
  fenBefore: string;
  uci: string;
  /** Engine lines for the position before the move (mover to move). */
  before: EngineLine[];
  /** Engine lines for the position after the move (opponent to move). */
  after: EngineLine[];
  inBook: boolean;
  /**
   * 0 (tough) … 1 (generous), default 0.5. Moves Brilliant, Great, Best and
   * Book thresholds so more or fewer moves earn those grades.
   */
  generosity?: number;
}

/** Thresholds for one generosity setting; 0.5 gives the standard grading. */
export function gradingThresholds(generosity = 0.5) {
  const g = Math.max(0, Math.min(1, generosity));
  // Piecewise linear: tough at 0, standard at 0.5, generous at 1.
  const at = (tough: number, standard: number, generous: number) =>
    g <= 0.5 ? tough + (standard - tough) * (g / 0.5) : standard + (generous - standard) * ((g - 0.5) / 0.5);
  return {
    /** Win-percent loss still counted as the engine's move. */
    bestLoss: at(0.2, 0.6, 2.5),
    /** Gap to the second-best move that makes a move "great". */
    greatGap: at(25, 15, 7),
    /** Material (pawns) a brilliant move must give up. */
    brilliantSac: at(3, 2, 1),
    /** Win percent the mover must keep after a brilliant sacrifice. */
    brilliantKeep: at(50, 45, 35),
    /** Above this win percent before the move, a sacrifice is not brilliant (the game is already won). */
    brilliantWonAbove: at(95, 97, 99.5),
    /** Win-percent loss still allowed for a book move. */
    bookLoss: at(2, 5, 10),
    /** Opening plies in which any accurate move counts as book (generous half only). */
    earlyBookPlies: g <= 0.5 ? 0 : Math.round(16 * ((g - 0.5) / 0.5)),
  };
}

/** Half-moves played before this position (0 at the start of a game). */
function plyOf(fen: string): number {
  const parts = fen.split(' ');
  const full = parseInt(parts[5] ?? '1', 10) || 1;
  return (full - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
}

export interface GradeResult {
  grade: Grade;
  /** Win-percent points lost compared with the best move (0–100). */
  loss: number;
  /** Mover's score before (best play) and after the move. */
  bestScore: Score;
  playedScore: Score;
  bestMove: string;
}

/** Material the mover gives away with this move (pawns, ≥0), counting the opponent's best capture. */
export function sacrificedMaterial(fenBefore: string, uci: string): number {
  const chess = new Chess(fenBefore);
  let move;
  try {
    move = chess.move(parseUci(uci));
  } catch {
    return 0;
  }
  if (chess.isGameOver()) return 0;
  const gained = move.captured ? VALUE[move.captured] : 0;
  const threat = winningCaptures(chess, 1).find((t) => !t.mate);
  const lost = threat?.gain ?? 0;
  return Math.max(0, lost - gained);
}

export function gradeMove(input: GradeInput): GradeResult | null {
  const { fenBefore, uci, before, after } = input;
  if (!before.length) return null;
  const legal = new Chess(fenBefore).moves().length;
  const best = before[0];
  const bestScore = lineScore(best);

  // After the move the score belongs to the opponent; flip it.
  const chessAfter = new Chess(fenBefore);
  try {
    chessAfter.move(parseUci(uci));
  } catch {
    return null;
  }
  let playedScore: Score;
  if (chessAfter.isCheckmate()) playedScore = { mate: 1 };
  else if (chessAfter.isDraw() || chessAfter.isStalemate()) playedScore = { cp: 0 };
  else if (after.length) playedScore = negate(lineScore(after[0]));
  else {
    const same = before.find((l) => l.pv[0] === uci);
    if (!same) return null;
    playedScore = lineScore(same);
  }

  const result = (grade: Grade, loss: number): GradeResult => ({
    grade,
    loss,
    bestScore,
    playedScore,
    bestMove: best.pv[0],
  });

  if (legal === 1) return result('forced', 0);

  const wpBest = winPercent(bestScore);
  const wpPlayed = winPercent(playedScore);
  // A mate found deeper after the move can look "better" than best; clamp.
  const loss = Math.max(0, wpBest - wpPlayed);
  const t = gradingThresholds(input.generosity);
  const isTop = uci === best.pv[0] || loss < t.bestLoss;

  if (input.inBook && loss < t.bookLoss) return result('book', loss);
  if (plyOf(fenBefore) < t.earlyBookPlies && loss < 3.5) return result('book', loss);

  if (isTop) {
    // Brilliant: a real sacrifice that is also the best move, in a position that is not already won.
    const sac = sacrificedMaterial(fenBefore, uci);
    if (sac >= t.brilliantSac && wpPlayed >= t.brilliantKeep && wpBest < t.brilliantWonAbove) return result('brilliant', loss);
    // Mate in one is plain best, however much worse everything else is.
    if (chessAfter.isCheckmate()) return result('best', loss);
    // Great: the only move that keeps the evaluation.
    const second = before[1];
    if (second && second.pv[0] !== uci) {
      const gap = wpBest - winPercent(lineScore(second));
      if (gap >= t.greatGap && wpPlayed > 30) return result('great', loss);
    }
    return result('best', loss);
  }
  if (loss < 6) {
    // Interesting: gives up material for play, not the most precise move but still sound.
    if (wpPlayed >= 40 && sacrificedMaterial(fenBefore, uci) >= 2) return result('interesting', loss);
    return result(loss < 2.5 ? 'excellent' : 'good', loss);
  }
  // A winning position (or a forced mate) thrown back to unclear.
  const hadMate = bestScore.mate !== undefined && bestScore.mate > 0;
  if ((wpBest >= 80 || hadMate) && wpPlayed >= 30 && wpPlayed < 70) return result('miss', loss);
  if (loss < 12) return result('inaccuracy', loss);
  if (loss < 22) return result('mistake', loss);
  return result('blunder', loss);
}

/** Accuracy (0–100) from the average win-percent loss, using lichess' curve. */
export function accuracyFromLosses(losses: number[]): number | null {
  if (!losses.length) return null;
  const per = losses.map((l) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * l) - 3.1669)));
  return per.reduce((a, b) => a + b, 0) / per.length;
}
