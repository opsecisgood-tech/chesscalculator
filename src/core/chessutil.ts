import { Chess, type Color, type Move, type PieceSymbol, type Square, SQUARES, validateFen } from 'chess.js';

export type { Color, Move, PieceSymbol, Square };

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export const SIDE: Record<Color, string> = { w: 'White', b: 'Black' };

export function other(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

export function fileOf(sq: Square): number {
  return sq.charCodeAt(0) - 97;
}

export function rankOf(sq: Square): number {
  return sq.charCodeAt(1) - 49;
}

export function squareAt(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return (String.fromCharCode(97 + file) + String.fromCharCode(49 + rank)) as Square;
}

/** Position identity without the move counters (used as a cache key). */
export function fenKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export interface UciMove {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
}

export function parseUci(uci: string): UciMove {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci[4] as PieceSymbol | undefined) || undefined,
  };
}

export function moveToUci(m: { from: string; to: string; promotion?: string }): string {
  return m.from + m.to + (m.promotion ?? '');
}

/** Plays a UCI move on a fresh board. Returns null when it is not legal. */
export function playUci(fen: string, uci: string): { chess: Chess; move: Move } | null {
  const chess = new Chess(fen);
  try {
    const move = chess.move(parseUci(uci));
    return { chess, move };
  } catch {
    return null;
  }
}

/** Converts a UCI principal variation into SAN moves, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], max = 99): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      out.push(chess.move(parseUci(uci)).san);
    } catch {
      break;
    }
  }
  return out;
}

/** "12. Nf3 Nc6 13. Bb5" style numbering for a SAN list starting at `fen`. */
export function formatLine(fen: string, sans: string[]): string {
  const parts = fen.split(' ');
  let moveNo = parseInt(parts[5] || '1', 10) || 1;
  let color: Color = parts[1] === 'b' ? 'b' : 'w';
  const out: string[] = [];
  sans.forEach((san, i) => {
    if (color === 'w') out.push(`${moveNo}. ${san}`);
    else out.push(i === 0 ? `${moveNo}… ${san}` : san);
    if (color === 'b') moveNo++;
    color = other(color);
  });
  return out.join(' ');
}

/** Material from `color`'s point of view (own minus opponent), in pawns. */
export function materialBalance(chess: Chess, color: Color): number {
  let sum = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p) continue;
      sum += p.color === color ? VALUE[p.type] : -VALUE[p.type];
    }
  }
  return sum;
}

export function totalMaterial(chess: Chess): number {
  let sum = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.type !== 'p') sum += VALUE[p.type];
  return sum;
}

/** Endgame when little non-pawn material is left. */
export function isEndgame(chess: Chess): boolean {
  return totalMaterial(chess) <= 26;
}

/** Board with the side to move switched (a "pass"), or null when that position is illegal. */
export function nullMove(fen: string): Chess | null {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    const c = new Chess(parts.join(' '));
    // Passing while in check is not a legal idea; the opponent could capture the king.
    const prevMover = parts[1] === 'w' ? 'b' : 'w';
    const king = c.findPiece({ type: 'k', color: prevMover as Color })[0];
    if (king && c.isAttacked(king, parts[1] as Color)) return null;
    return c;
  } catch {
    return null;
  }
}

/**
 * Static exchange evaluation: material the side to move wins by starting a
 * capture sequence on `target` with `first` and both sides then recapturing
 * with their least valuable piece (either side may stop). Uses legal moves, so
 * pins and x-rays are respected.
 */
export function seeCapture(fen: string, first: Move): number {
  const chess = new Chess(fen);
  const target = first.to;
  const gains: number[] = [];
  let captured = first.captured ? VALUE[first.captured] : 0;
  if (first.isEnPassant()) captured = 1;
  gains.push(captured);
  let onSquare = first.promotion ? VALUE[first.promotion] : VALUE[first.piece];
  try {
    chess.move(first);
  } catch {
    return 0;
  }
  if (first.promotion) gains[0] += VALUE[first.promotion] - 1;
  for (let depth = 1; depth < 16; depth++) {
    // Legal moves only: a king can never recapture onto a defended square.
    const order = (m: Move) => (m.piece === 'k' ? 100 : VALUE[m.piece]);
    const caps = chess
      .moves({ verbose: true })
      .filter((m) => m.to === target && m.captured)
      .sort((a, b) => order(a) - order(b));
    if (!caps.length) break;
    const m = caps.find((c) => !c.promotion || c.promotion === 'q') ?? caps[0];
    gains.push(onSquare - gains[depth - 1]);
    onSquare = m.promotion ? VALUE[m.promotion] : m.piece === 'k' ? 100 : VALUE[m.piece];
    chess.move(m);
  }
  for (let i = gains.length - 1; i > 0; i--) gains[i - 1] = -Math.max(-gains[i - 1], gains[i]);
  return gains[0];
}

export interface Threat {
  move: Move;
  gain: number; // pawns won by the side to move
  mate: boolean;
}

/**
 * Captures (and mates in one) available to the side to move that win material.
 * Sorted by gain, most valuable first.
 */
export function winningCaptures(chess: Chess, minGain = 1): Threat[] {
  const fen = chess.fen();
  // The coach's notes, its narration, the reasons for moves and the chat all ask about the same
  // positions after each move, and this is the slow part (every move, each one checked for mate).
  const key = `${fen}|${minGain}`;
  const hit = CAPTURES.get(key);
  if (hit) {
    CAPTURES.delete(key);
    CAPTURES.set(key, hit);
    return hit.slice();
  }
  const out = findCaptures(chess, fen, minGain);
  CAPTURES.set(key, out);
  if (CAPTURES.size > 300) CAPTURES.delete(CAPTURES.keys().next().value!);
  return out.slice();
}

/** Recent answers of winningCaptures, oldest first. */
const CAPTURES = new Map<string, Threat[]>();

function findCaptures(chess: Chess, fen: string, minGain: number): Threat[] {
  const out: Threat[] = [];
  for (const m of chess.moves({ verbose: true })) {
    if (m.san.endsWith('#')) {
      out.push({ move: m, gain: 100, mate: true });
      continue;
    }
    if (!m.captured) continue;
    const gain = seeCapture(fen, m);
    if (gain >= minGain) out.push({ move: m, gain, mate: false });
  }
  out.sort((a, b) => b.gain - a.gain);
  return out;
}

/** Squares attacked by the piece on `from` (pseudo attacks, through the board as it stands). */
export function attacksFrom(chess: Chess, from: Square): Square[] {
  const piece = chess.get(from);
  if (!piece) return [];
  const out: Square[] = [];
  for (const sq of SQUARES) {
    if (sq === from) continue;
    if (chess.attackers(sq, piece.color).includes(from)) out.push(sq);
  }
  return out;
}

const DIRS: Record<'b' | 'r' | 'q', [number, number][]> = {
  b: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
  r: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  q: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
};

export interface LineTarget {
  front: Square;
  back: Square;
}

/** For a slider on `from`, finds enemy pieces with another enemy piece directly behind them. */
export function lineTargets(chess: Chess, from: Square): LineTarget[] {
  const piece = chess.get(from);
  if (!piece || !['b', 'r', 'q'].includes(piece.type)) return [];
  const out: LineTarget[] = [];
  for (const [df, dr] of DIRS[piece.type as 'b' | 'r' | 'q']) {
    let f = fileOf(from) + df;
    let r = rankOf(from) + dr;
    let front: Square | null = null;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const sq = squareAt(f, r)!;
      const p = chess.get(sq);
      if (p) {
        if (p.color === piece.color) break;
        if (!front) front = sq;
        else {
          out.push({ front, back: sq });
          break;
        }
      }
      f += df;
      r += dr;
    }
  }
  return out;
}

/** True when no enemy pawn can stop or capture the pawn on its way to promotion. */
export function isPassedPawn(chess: Chess, sq: Square): boolean {
  const p = chess.get(sq);
  if (!p || p.type !== 'p') return false;
  const dir = p.color === 'w' ? 1 : -1;
  const f0 = fileOf(sq);
  for (let f = f0 - 1; f <= f0 + 1; f++) {
    for (let r = rankOf(sq) + dir; r >= 0 && r < 8; r += dir) {
      const s = squareAt(f, r);
      if (!s) continue;
      const q = chess.get(s);
      if (q && q.type === 'p' && q.color !== p.color) return false;
    }
  }
  return true;
}

export function fileIsOpen(chess: Chess, file: number): 'open' | 'half' | 'closed' {
  let w = false;
  let b = false;
  for (let r = 0; r < 8; r++) {
    const p = chess.get(squareAt(file, r)!);
    if (p && p.type === 'p') {
      if (p.color === 'w') w = true;
      else b = true;
    }
  }
  if (!w && !b) return 'open';
  if (!w || !b) return 'half';
  return 'closed';
}

/** Short human list: "a, b and c". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

/**
 * The same position with the other side (or the given side) to move, or null
 * if that is illegal: the side that is not moving may not be in check.
 */
export function withTurn(fen: string, turn: Color): string | null {
  const parts = fen.split(' ');
  if (parts[1] === turn) return fen;
  parts[1] = turn;
  parts[3] = '-';
  const next = parts.join(' ');
  if (!validateFen(next).ok) return null;
  try {
    const waiting = [...parts];
    waiting[1] = turn === 'w' ? 'b' : 'w';
    if (new Chess(waiting.join(' ')).inCheck()) return null;
    new Chess(next);
  } catch {
    return null;
  }
  return next;
}
