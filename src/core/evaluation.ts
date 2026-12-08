import type { EngineLine } from '../engine/engine';

/** A score from one side's point of view. */
export interface Score {
  cp?: number;
  mate?: number;
}

const MATE_CP = 100000;

/** Single number for sorting/comparing; mates map far beyond any centipawn score. */
export function scoreValue(s: Score): number {
  if (s.mate !== undefined) {
    if (s.mate === 0) return -MATE_CP; // side to move is already mated
    return s.mate > 0 ? MATE_CP - s.mate : -MATE_CP - s.mate;
  }
  return s.cp ?? 0;
}

export function negate(s: Score): Score {
  if (s.mate !== undefined) return { mate: -s.mate };
  return { cp: -(s.cp ?? 0) };
}

/**
 * Expected score in percent (0–100) for the side the score belongs to.
 * Same logistic curve lichess uses for its accuracy metric.
 */
export function winPercent(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 100 : 0;
  const cp = Math.max(-1500, Math.min(1500, s.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function lineScore(l: EngineLine): Score {
  return l.mate !== undefined ? { mate: l.mate } : { cp: l.cp ?? 0 };
}

/** "+1.25", "−0.40", "M3", "−M2", "0.00". */
export function formatScore(s: Score, signed = true): string {
  if (s.mate !== undefined) {
    if (s.mate === 0) return '#';
    return `${s.mate < 0 ? '−' : signed ? '+' : ''}M${Math.abs(s.mate)}`;
  }
  const v = (s.cp ?? 0) / 100;
  if (Math.abs(v) < 0.005) return '0.00';
  return `${v < 0 ? '−' : signed ? '+' : ''}${Math.abs(v).toFixed(2)}`;
}

/** Plain-language verdict for a white-relative score. */
export function verdict(white: Score): string {
  if (white.mate !== undefined) {
    if (white.mate === 0) return 'Checkmate';
    return white.mate > 0 ? `White mates in ${white.mate}` : `Black mates in ${-white.mate}`;
  }
  const cp = white.cp ?? 0;
  const a = Math.abs(cp);
  const side = cp > 0 ? 'White' : 'Black';
  if (a < 35) return 'Equal position';
  if (a < 90) return `${side} is slightly better`;
  if (a < 200) return `${side} is clearly better`;
  if (a < 500) return `${side} is winning`;
  return `${side} is completely winning`;
}

/** Converts a side-to-move score into White's point of view. */
export function toWhite(s: Score, turn: 'w' | 'b'): Score {
  return turn === 'w' ? s : negate(s);
}
