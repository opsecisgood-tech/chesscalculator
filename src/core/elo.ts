/**
 * "Elo thinking": what a player of a given rating would likely choose.
 *
 * The engine always searches at full strength (for the evaluation, the lines
 * and move grading). The suggestion for a rating is then picked from the
 * engine's candidate moves *as they looked at a shallow depth* — the horizon a
 * player at that level actually calculates — with an error tolerance that
 * shrinks as the rating rises. At 3000 it is simply the engine's best move.
 */
import { Chess } from 'chess.js';
import type { EngineLine } from '../engine/engine';
import { lineScore, scoreValue, winPercent } from './evaluation';
import { parseUci } from './chessutil';

export const ELO_MIN = 200;
export const ELO_MAX = 3000;

interface Level {
  elo: number;
  name: string;
  /** Depth (plies) the player effectively looks ahead. 0 = no limit. */
  horizon: number;
  /** Softmax temperature in win-percent points. */
  temperature: number;
  /** Never pick a move that really (at full depth) loses more than this many win-percent points. */
  maxLoss: number;
  /** How strongly captures and checks attract the player (1 = not at all). */
  greed: number;
}

// maxLoss stays within "inaccuracy" territory at every level: a suggestion
// may be simpler than the engine's choice, but never a real mistake.
const LEVELS: Level[] = [
  { elo: 200, name: 'New to chess', horizon: 1, temperature: 9, maxLoss: 12, greed: 1.8 },
  { elo: 600, name: 'Beginner', horizon: 2, temperature: 7, maxLoss: 10, greed: 1.6 },
  { elo: 1000, name: 'Casual player', horizon: 4, temperature: 5, maxLoss: 8, greed: 1.4 },
  { elo: 1400, name: 'Club player', horizon: 6, temperature: 3.5, maxLoss: 6, greed: 1.2 },
  { elo: 1800, name: 'Strong club player', horizon: 9, temperature: 2.2, maxLoss: 4, greed: 1.08 },
  { elo: 2200, name: 'Expert', horizon: 12, temperature: 1.2, maxLoss: 2.5, greed: 1 },
  { elo: 2500, name: 'International master', horizon: 15, temperature: 0.6, maxLoss: 1.5, greed: 1 },
  { elo: 2750, name: 'Grandmaster', horizon: 18, temperature: 0.25, maxLoss: 0.8, greed: 1 },
  { elo: 3000, name: 'Full engine strength', horizon: 0, temperature: 0, maxLoss: 0, greed: 1 },
];

export function levelName(elo: number): string {
  let name = LEVELS[0].name;
  for (const l of LEVELS) if (elo >= l.elo) name = l.name;
  return name;
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function levelFor(elo: number): Level {
  const e = Math.max(ELO_MIN, Math.min(ELO_MAX, elo));
  for (let i = 0; i < LEVELS.length - 1; i++) {
    const a = LEVELS[i];
    const b = LEVELS[i + 1];
    if (e >= a.elo && e <= b.elo) {
      const t = (e - a.elo) / (b.elo - a.elo);
      return {
        elo: e,
        name: levelName(e),
        horizon: b.horizon === 0 ? (t > 0.999 ? 0 : Math.round(lerp(a.horizon, 21, t))) : Math.round(lerp(a.horizon, b.horizon, t)),
        temperature: lerp(a.temperature, b.temperature, t),
        maxLoss: lerp(a.maxLoss, b.maxLoss, t),
        greed: lerp(a.greed, b.greed, t),
      };
    }
  }
  return LEVELS[LEVELS.length - 1];
}

/** How many candidate lines the engine should report for this rating. */
export function candidateCount(elo: number, userLines: number): number {
  return Math.max(userLines, elo >= 2900 ? 1 : elo >= 2400 ? 3 : 5);
}

/** Deterministic PRNG seeded from a string, so a position's suggestion stays put. */
export function seededRandom(seed: string): number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface Pick {
  move: string;
  /** Rank of the picked move among the candidates (0 = engine's choice at that depth). */
  rank: number;
  /** Probability the model assigned to the picked move. */
  probability: number;
  /** Depth of the snapshot the pick was made from. */
  depth: number;
}

/**
 * Chooses a move for `elo`.
 *
 * Candidates are the engine's top moves at full depth, so the suggestion is
 * always a sound move: none loses more than the level allows. Among them, a
 * lower-rated player prefers what looks good within their horizon (the
 * shallow snapshot) and is drawn to captures and checks; a higher-rated player
 * converges on the engine's choice. Returns null until there is data.
 */
export function pickMove(
  fen: string,
  elo: number,
  byDepth: Map<number, EngineLine[]>,
  latest: EngineLine[],
  finished: boolean,
): Pick | null {
  const level = levelFor(elo);
  const best = latest[0];
  if (!best) return null;
  if (level.horizon === 0 || latest.length === 1) {
    return { move: best.pv[0], rank: 0, probability: 1, depth: best.depth };
  }
  // The player's view: the deepest complete snapshot within their horizon.
  let depth = 0;
  for (const d of byDepth.keys()) if (d <= level.horizon && d > depth) depth = d;
  if (!depth && !finished) return null;
  const shallow = byDepth.get(depth) ?? [];
  const shallowBest = shallow[0] ? winPercent(lineScore(shallow[0])) : null;

  const bestWin = winPercent(lineScore(best));
  const bestValue = scoreValue(lineScore(best));
  const weights = latest.map((l, i) => {
    if (i === 0) return 1;
    // Never walk into a forced mate when the best line avoids it.
    if (l.mate !== undefined && l.mate < 0 && bestValue > -50000) return 0;
    const trueLoss = Math.max(0, bestWin - winPercent(lineScore(l)));
    if (trueLoss > level.maxLoss || level.temperature <= 0) return 0;
    const seen = shallow.find((s) => s.pv[0] === l.pv[0]);
    const apparentLoss =
      seen && shallowBest !== null ? Math.max(0, shallowBest - winPercent(lineScore(seen))) : trueLoss + level.temperature;
    let w = Math.exp(-(0.5 * trueLoss + 0.5 * apparentLoss) / level.temperature);
    if (!seen) w *= 0.6; // harder to find: it didn't stand out at the player's depth
    if (level.greed > 1) {
      try {
        const m = new Chess(fen).move(parseUci(l.pv[0]));
        if (m.captured || m.san.includes('+')) w *= level.greed;
      } catch {
        /* ignore */
      }
    }
    return w;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  const u = seededRandom(fen);
  let acc = 0;
  for (let i = 0; i < latest.length; i++) {
    if (weights[i] === 0) continue;
    acc += weights[i] / total;
    if (u < acc) return { move: latest[i].pv[0], rank: i, probability: weights[i] / total, depth: depth || best.depth };
  }
  return { move: best.pv[0], rank: 0, probability: weights[0] / total, depth: best.depth };
}

/** Think-time presets in milliseconds (0 = keep thinking until stopped). */
export const THINK_TIMES = [
  { id: 'fast', label: 'Fast', ms: 1200 },
  { id: 'balanced', label: 'Balanced', ms: 3000 },
  { id: 'deep', label: 'Deep', ms: 8000 },
  { id: 'infinite', label: 'Until stopped', ms: 0 },
] as const;

export type ThinkTime = (typeof THINK_TIMES)[number]['id'];
