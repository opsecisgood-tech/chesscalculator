/**
 * King danger: which enemy pieces aim at a king and the squares around it,
 * where it could still run, and which enemy moves would checkmate it.
 * Used to draw arrows toward the king and to explain the danger in words.
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { NAME, fileOf, joinList, nullMove, other, rankOf, squareAt } from './chessutil';

export type DangerLevel = 'safe' | 'watch' | 'danger' | 'threat' | 'check' | 'mated';

/** An enemy piece hitting the king's square or a square next to it. */
export interface Aim {
  from: Square;
  to: Square;
  piece: PieceSymbol;
}

/** An enemy move that checkmates. */
export interface MateMove {
  from: Square;
  to: Square;
  san: string;
  piece: PieceSymbol;
}

export interface KingDanger {
  side: Color;
  king: Square;
  level: DangerLevel;
  /** Enemy moves that checkmate: right now if it's their turn, otherwise next move if this side passed. */
  mates: MateMove[];
  /** Whether the enemy can play one of `mates` right now (it's their turn). */
  mateNow: boolean;
  /** Enemy pieces hitting the king or the squares next to it. */
  aims: Aim[];
  /** Squares next to the king it could step to safely. */
  escapes: Square[];
  /** Empty or enemy-held squares next to the king that enemy pieces cover. */
  covered: Square[];
  /** Squares next to the king taken by its own pieces. */
  blocked: Square[];
  /** Enemy pieces giving check right now. */
  checkers: Square[];
  headline: string;
  text: string;
}

/** Who is talking: the coach is the enemy ("my queen"); elsewhere it's the opponent ("their queen"). */
export type Voice = 'coach' | 'neutral';

const RANK: Record<DangerLevel, number> = { safe: 0, watch: 1, danger: 2, threat: 3, check: 4, mated: 5 };

export function dangerRank(level: DangerLevel): number {
  return RANK[level];
}

function neighbours(sq: Square): Square[] {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const out: Square[] = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      const s = squareAt(f + df, r + dr);
      if (s) out.push(s);
    }
  }
  return out;
}

/** Every move the side to move has that checkmates at once. */
export function mateMovesOf(chess: Chess): MateMove[] {
  return mateMoves(chess);
}

function mateMoves(chess: Chess): MateMove[] {
  const out: MateMove[] = [];
  for (const m of chess.moves({ verbose: true })) {
    if (!m.san.endsWith('#')) continue;
    out.push({ from: m.from, to: m.to, san: m.san, piece: m.piece });
  }
  return out;
}

/**
 * How much danger `side`'s king is in. Returns null when there is no such
 * king (a lesson board, for example).
 */
export function kingDanger(fen: string, side: Color, voice: Voice = 'coach'): KingDanger | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  const king = chess.findPiece({ type: 'k', color: side })[0];
  if (!king) return null;
  const enemy = other(side);
  const zone = neighbours(king);

  // Look through the king: a square behind it on a checking line is not an escape.
  const kingless = new Chess(fen, { skipValidation: true });
  kingless.remove(king);

  const aims: Aim[] = [];
  const covered: Square[] = [];
  const blocked: Square[] = [];
  const escapes: Square[] = [];
  const checkers = chess.attackers(king, enemy);
  for (const from of checkers) aims.push({ from, to: king, piece: chess.get(from)!.type });
  for (const sq of zone) {
    const here = chess.get(sq);
    const own = !!here && here.color === side;
    const hitters = kingless.attackers(sq, enemy);
    for (const from of hitters) aims.push({ from, to: sq, piece: chess.get(from)!.type });
    if (own) blocked.push(sq);
    else if (hitters.length) covered.push(sq);
    else escapes.push(sq);
  }

  let mates: MateMove[] = [];
  let mateNow = false;
  if (chess.turn() === enemy) {
    mates = mateMoves(chess);
    mateNow = mates.length > 0;
  } else if (!checkers.length) {
    const passed = nullMove(fen);
    if (passed) mates = mateMoves(passed);
  }

  const mated = chess.turn() === side && chess.isCheckmate();
  const attackers = new Set(aims.map((a) => a.from));
  let level: DangerLevel = 'safe';
  if (mated) level = 'mated';
  else if (checkers.length) level = 'check';
  else if (mates.length) level = 'threat';
  else if (attackers.size >= 2 || covered.length >= 3) level = 'danger';
  else if (aims.length) level = 'watch';

  const { headline, text } = describe({ chess, side, king, level, mates, mateNow, aims, escapes, covered, blocked, checkers }, voice);
  return { side, king, level, mates, mateNow, aims, escapes, covered, blocked, checkers, headline, text };
}

interface DescribeInput {
  chess: Chess;
  side: Color;
  king: Square;
  level: DangerLevel;
  mates: MateMove[];
  mateNow: boolean;
  aims: Aim[];
  escapes: Square[];
  covered: Square[];
  blocked: Square[];
  checkers: Square[];
}

function describe(d: DescribeInput, voice: Voice): { headline: string; text: string } {
  const their = voice === 'coach' ? 'my' : 'their';
  const piece = (sq: Square) => `${their} ${NAME[d.chess.get(sq)!.type]} on ${sq}`;
  const noRoom =
    d.escapes.length === 0
      ? ' Your king has no free square to step to, so a check could be checkmate. Moving a pawn in front of it (making "luft") gives it room.'
      : '';
  switch (d.level) {
    case 'mated':
      return { headline: 'Checkmate', text: 'Your king is in check and every square it could run to is covered.' };
    case 'check': {
      const who = d.checkers.map(piece);
      // The ways out that really exist: the legal moves say which.
      const moves = d.chess.turn() === d.side ? d.chess.moves({ verbose: true }) : [];
      const steps = unique(moves.filter((m) => m.piece === 'k' && !d.checkers.includes(m.to)).map((m) => m.to));
      const take = moves.some((m) => d.checkers.includes(m.to));
      const block = moves.some((m) => m.piece !== 'k' && !d.checkers.includes(m.to));
      const ways: string[] = [];
      if (steps.length) ways.push(`move your king to ${orList(steps)}`);
      if (take) ways.push(d.checkers.length === 1 ? `take ${their} ${NAME[d.chess.get(d.checkers[0])!.type]}` : 'take the attacker');
      if (block) ways.push('block the check');
      const out = ways.length ? `You can ${orList(ways)}.` : 'There is no way out.';
      return { headline: 'Check!', text: `${cap(joinList(who))} ${who.length > 1 ? 'are' : 'is'} attacking your king. ${out}` };
    }
    case 'threat': {
      const sans = unique(d.mates.map((m) => m.san));
      const first = d.mates[0];
      if (d.mateNow) {
        return {
          headline: 'You can be checkmated now',
          text: `${voice === 'coach' ? 'I' : 'They'} can checkmate you right away with ${orList(sans)}. The red arrow shows it.`,
        };
      }
      const squares = unique(d.mates.map((m) => m.to));
      const how = [`guard ${joinList(squares)}`, 'block the line', 'capture the attacker'];
      // A back-rank mate: a pawn step in front of the king gives it a square to run to.
      const back = d.side === 'w' ? 0 : 7;
      if (rankOf(d.king) === back && d.mates.some((m) => rankOf(m.to) === back) && d.blocked.length >= 2) {
        how.push('give your king a square to run to (push a pawn in front of it)');
      }
      return {
        headline: 'Checkmate threat!',
        text: `If you don't stop it, ${their} ${NAME[first.piece]} can checkmate you with ${orList(sans)} (red arrow${d.mates.length > 1 ? 's' : ''}). You can ${orList(how)}.`,
      };
    }
    case 'danger': {
      const names = unique(d.aims.map((a) => `${their} ${NAME[a.piece]}`));
      return {
        headline: 'Danger near your king',
        text: `${cap(joinList(names))} ${names.length > 1 ? 'are' : 'is'} aiming at the squares around your king (orange arrows). Keep defenders close.${noRoom}`,
      };
    }
    case 'watch': {
      const names = unique(d.aims.map((a) => `${their} ${NAME[a.piece]}`));
      return { headline: 'Keep an eye on your king', text: `${cap(joinList(names))} ${names.length > 1 ? 'are' : 'is'} aiming near your king.${noRoom}` };
    }
    default:
      return { headline: 'Your king is safe', text: 'No enemy piece is aiming at your king or the squares around it.' };
  }
}

/** What `side` can aim at the enemy king: the other half of the picture, for "what gets you a checkmate". */
export function attackOn(fen: string, side: Color): { aims: Aim[]; mates: MateMove[]; mateNow: boolean; king: Square } | null {
  const d = kingDanger(fen, other(side), 'neutral');
  if (!d) return null;
  return { aims: d.aims, mates: d.mates, mateNow: d.mateNow, king: d.king };
}

/**
 * The aims worth drawing: at most `perPiece` per attacker and `max` in all,
 * nearest-to-the-king squares first, mates' own arrows left out.
 */
export function aimsToDraw(d: { aims: Aim[]; mates: MateMove[]; king: Square }, max = 9, perPiece = 3): Aim[] {
  const mateKeys = new Set(d.mates.map((m) => m.from + m.to));
  const score = (a: Aim) => (a.to === d.king ? 0 : 1);
  const sorted = [...d.aims].filter((a) => !mateKeys.has(a.from + a.to)).sort((a, b) => score(a) - score(b));
  const per = new Map<Square, number>();
  const out: Aim[] = [];
  for (const a of sorted) {
    const n = per.get(a.from) ?? 0;
    if (n >= perPiece) continue;
    per.set(a.from, n + 1);
    out.push(a);
    if (out.length >= max) break;
  }
  return out;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function orList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}
