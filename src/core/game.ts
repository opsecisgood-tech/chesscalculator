/** The game being analysed: a start position plus a main line with a cursor. */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { START_FEN, parseUci } from './chessutil';

export interface Ply {
  san: string;
  uci: string;
  from: Square;
  to: Square;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  color: Color;
  fenBefore: string;
  fenAfter: string;
}

export interface SavedGame {
  startFen: string;
  moves: string[];
  cursor: number;
}

export class Game {
  startFen = START_FEN;
  plies: Ply[] = [];
  /** Number of plies played on the board (0 … plies.length). */
  cursor = 0;

  get fen(): string {
    return this.cursor === 0 ? this.startFen : this.plies[this.cursor - 1].fenAfter;
  }

  get lastPly(): Ply | null {
    return this.cursor > 0 ? this.plies[this.cursor - 1] : null;
  }

  /** Positions from the start up to the cursor. */
  fens(): string[] {
    return [this.startFen, ...this.plies.slice(0, this.cursor).map((p) => p.fenAfter)];
  }

  /** Plays a move at the cursor. Follows the existing line when it matches, otherwise replaces what came after. */
  play(uci: string): Ply | null {
    const next = this.plies[this.cursor];
    if (next && next.uci === uci) {
      this.cursor++;
      return next;
    }
    const chess = new Chess(this.fen);
    let m;
    try {
      m = chess.move(parseUci(uci));
    } catch {
      return null;
    }
    const ply: Ply = {
      san: m.san,
      uci: m.from + m.to + (m.promotion ?? ''),
      from: m.from,
      to: m.to,
      piece: m.piece,
      captured: m.captured,
      color: m.color,
      fenBefore: m.before,
      fenAfter: m.after,
    };
    this.plies = this.plies.slice(0, this.cursor);
    this.plies.push(ply);
    this.cursor++;
    return ply;
  }

  goTo(n: number): boolean {
    const c = Math.max(0, Math.min(this.plies.length, n));
    if (c === this.cursor) return false;
    this.cursor = c;
    return true;
  }

  /** Removes the last played move (and anything after it). */
  takeBack(): boolean {
    if (this.cursor === 0) return false;
    this.cursor--;
    this.plies = this.plies.slice(0, this.cursor);
    return true;
  }

  reset(fen: string = START_FEN) {
    this.startFen = fen;
    this.plies = [];
    this.cursor = 0;
  }

  /** Loads PGN or a bare move list. Throws when it cannot be read. */
  loadPgn(pgn: string) {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const headers = chess.getHeaders();
    const start = headers.FEN || START_FEN;
    const moves = chess.history({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? ''));
    this.reset(start);
    for (const uci of moves) this.play(uci);
  }

  pgn(): string {
    const chess = new Chess(this.startFen);
    if (this.startFen !== START_FEN) {
      chess.setHeader('SetUp', '1');
      chess.setHeader('FEN', this.startFen);
    }
    for (const p of this.plies) chess.move(parseUci(p.uci));
    return chess.pgn();
  }

  save(): SavedGame {
    return { startFen: this.startFen, moves: this.plies.map((p) => p.uci), cursor: this.cursor };
  }

  restore(s: SavedGame): boolean {
    try {
      new Chess(s.startFen);
    } catch {
      return false;
    }
    this.reset(s.startFen);
    for (const uci of s.moves) if (!this.play(uci)) break;
    this.cursor = Math.max(0, Math.min(this.plies.length, s.cursor));
    return true;
  }
}
