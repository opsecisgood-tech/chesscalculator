/** How a game ended, and which badge each king gets for it. */
import { Chess, type Color, type Square } from 'chess.js';
import { fenKey } from './chessutil';

export type Outcome =
  | { kind: 'checkmate'; winner: Color }
  | { kind: 'stalemate' | 'insufficient' | 'repetition' | 'fifty'; winner?: undefined };

export type ResultKind = 'winner' | 'checkmate-white' | 'checkmate-black' | 'draw';

export interface ResultMark {
  square: Square;
  color: Color;
  kind: ResultKind;
}

/**
 * The outcome at the last of `fens` (the positions of the game so far, oldest
 * first), or null while the game goes on. The history is needed to spot a
 * threefold repetition; the other endings only need the final position.
 */
export function gameOutcome(fens: string[]): Outcome | null {
  const fen = fens[fens.length - 1];
  if (!fen) return null;
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isCheckmate()) return { kind: 'checkmate', winner: chess.turn() === 'w' ? 'b' : 'w' };
  if (chess.isStalemate()) return { kind: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { kind: 'insufficient' };
  const key = fenKey(fen);
  if (fens.filter((f) => fenKey(f) === key).length >= 3) return { kind: 'repetition' };
  if (chess.isDrawByFiftyMoves()) return { kind: 'fifty' };
  return null;
}

/** Badges for both kings once the game is over. */
export function resultMarks(fen: string, outcome: Outcome | null): ResultMark[] {
  if (!outcome) return [];
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const marks: ResultMark[] = [];
  for (const color of ['w', 'b'] as const) {
    const square = chess.findPiece({ type: 'k', color })[0];
    if (!square) continue;
    let kind: ResultKind = 'draw';
    if (outcome.kind === 'checkmate') kind = outcome.winner === color ? 'winner' : color === 'w' ? 'checkmate-white' : 'checkmate-black';
    marks.push({ square, color, kind });
  }
  return marks;
}
