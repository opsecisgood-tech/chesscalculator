import { describe, expect, it } from 'vitest';
import { Chess, validateFen } from 'chess.js';
import {
  ALL_LESSONS,
  COURSES,
  checkGoal,
  freeDests,
  freeMove,
  nextLesson,
  placementFromFen,
  placementToFen,
  solveStars,
  taskLabel,
} from '../src/core/lessons';

const exercises = ALL_LESSONS.flatMap(({ lesson }) => lesson.exercises.map((ex, i) => ({ id: `${lesson.id}#${i}`, ex })));

describe('course structure', () => {
  it('has eight numbered courses with unique lesson ids', () => {
    expect(COURSES.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const ids = ALL_LESSONS.map((l) => l.lesson.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of COURSES) expect(c.lessons.length).toBeGreaterThan(0);
    for (const l of ALL_LESSONS) expect(l.lesson.exercises.length).toBeGreaterThan(0);
  });

  it('links lessons in order across courses', () => {
    expect(nextLesson('c1-pawn')?.lesson.id).toBe('c2-take');
    expect(nextLesson(ALL_LESSONS[ALL_LESSONS.length - 1].lesson.id)).toBeUndefined();
  });

  it('gives every exercise a task label', () => {
    for (const { ex } of exercises) expect(taskLabel(ex)).toBeTruthy();
  });
});

describe('every exercise can be done', () => {
  for (const { id, ex } of exercises) {
    it(id, () => {
      switch (ex.kind) {
        case 'stars': {
          const p = placementFromFen(ex.fen);
          for (const s of ex.stars) expect(p.get(s)?.[0], `star on own piece ${s}`).not.toBe('w');
          expect([...p.values()].some((c) => c[0] === 'w')).toBe(true);
          const path = solveStars(p, ex.stars, ex.fixed);
          expect(path, 'stars reachable').not.toBeNull();
          break;
        }
        case 'move': {
          expect(validateFen(ex.fen).ok).toBe(true);
          const r = checkGoal(ex.fen, ex.solution, ex.goal);
          expect(r.ok, r.why).toBe(true);
          break;
        }
        case 'line': {
          const chess = new Chess(ex.fen);
          for (const uci of ex.moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
          expect(ex.steps.length).toBe(Math.ceil(ex.moves.length / 2));
          break;
        }
        case 'play':
        case 'good': {
          const chess = new Chess(ex.fen);
          expect(chess.turn()).toBe('w');
          expect(chess.isGameOver()).toBe(false);
          break;
        }
        case 'quiz':
          expect(ex.answer).toBeGreaterThanOrEqual(0);
          expect(ex.answer).toBeLessThan(ex.options.length);
          if (ex.fen) expect(validateFen(ex.fen).ok).toBe(true);
          break;
      }
    });
  }
});

describe('free movement for star exercises', () => {
  it('round-trips a placement', () => {
    const fen = '4p3/8/8/p3p3/8/8/8/R7 w - - 0 1';
    expect(placementToFen(placementFromFen(fen))).toBe(fen);
  });

  it('stops rooks at pieces and lets knights jump', () => {
    const p = placementFromFen('8/8/8/P7/8/8/8/R3N3');
    expect(freeDests(p, 'a1').sort()).toEqual(['a2', 'a3', 'a4', 'b1', 'c1', 'd1']);
    const k = placementFromFen('8/8/8/8/8/8/PPPPPPPP/1N6');
    expect(freeDests(k, 'b1').sort()).toEqual(['a3', 'c3']);
  });

  it('moves pawns forward, two from the start, and captures diagonally', () => {
    const p = placementFromFen('8/8/8/8/8/3pn3/3P4/8');
    expect(freeDests(p, 'd2')).toEqual(['e3']);
    const q = placementFromFen('8/8/8/8/8/8/4P3/8');
    expect(freeDests(q, 'e2').sort()).toEqual(['e3', 'e4']);
  });

  it('promotes a pawn on the last row', () => {
    const p = freeMove(placementFromFen('8/4P3/8/8/8/8/8/8'), 'e7', 'e8');
    expect(p.get('e8')).toBe('wq');
  });

  it('finds the shortest way to collect stars', () => {
    expect(solveStars(placementFromFen('8/8/8/8/8/8/8/R7'), ['a6', 'f6', 'f2'])?.length).toBe(3);
  });
});

describe('goal checks', () => {
  it('spots stalemate when asked for checkmate', () => {
    const r = checkGoal('k7/8/1K6/8/8/8/8/2Q5 w - - 0 1', 'c1c7', { type: 'mate' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/stalemate/i);
  });

  it('says where the king escapes after a plain check', () => {
    const r = checkGoal('k7/8/1K6/8/8/8/8/7Q w - - 0 1', 'h1a1', { type: 'mate' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/escape to b8/);
  });

  it('refuses a protected piece as a free capture', () => {
    const r = checkGoal('4k3/8/3p4/4p1b1/8/5N2/8/4K3 w - - 0 1', 'f3e5', { type: 'capture-free' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/protected/);
  });

  it('refuses moving an attacked piece to another attacked square', () => {
    // From f3 the knight can go to g5, still safe; e5 is fine too. Moving the pawn does nothing.
    const fen = '4k3/8/8/7b/8/5N2/7P/R3K3 w - - 0 1';
    expect(checkGoal(fen, 'h2h3', { type: 'save', square: 'f3' }).ok).toBe(false);
    expect(checkGoal(fen, 'f3e5', { type: 'save', square: 'f3' }).ok).toBe(true);
  });

  it('wants a guard, not a retreat, for "protect it"', () => {
    const fen = '6k1/8/1b6/8/3N4/8/2P1P3/R6K w - - 0 1';
    expect(checkGoal(fen, 'd4f5', { type: 'defend', square: 'd4' }).ok).toBe(false);
    expect(checkGoal(fen, 'e2e3', { type: 'defend', square: 'd4' }).ok).toBe(true);
    expect(checkGoal(fen, 'a1a4', { type: 'defend', square: 'd4' }).ok).toBe(true);
    expect(checkGoal(fen, 'h1g2', { type: 'defend', square: 'd4' }).ok).toBe(false);
  });

  it('tells the three ways out of check apart', () => {
    const fen = '4k3/8/8/8/1b6/8/8/1N2K2R w - - 0 1';
    expect(checkGoal(fen, 'b1c3', { type: 'escape', how: 'king' }).ok).toBe(false);
    expect(checkGoal(fen, 'b1d2', { type: 'escape', how: 'block' }).ok).toBe(true);
    // A block that hangs the blocker doesn't count.
    expect(checkGoal('6k1/8/8/8/8/3B4/5PP1/r5K1 w - - 0 1', 'd3b1', { type: 'escape', how: 'block' }).ok).toBe(false);
  });

  it('checks castling, developing and the center', () => {
    expect(checkGoal('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'h1f1', { type: 'castle' }).ok).toBe(false);
    const dev = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    expect(checkGoal(dev, 'b1c3', { type: 'develop' }).ok).toBe(true);
    expect(checkGoal(dev, 'f1a6', { type: 'develop' }).ok).toBe(false);
    expect(checkGoal(dev, 'd1h5', { type: 'develop' }).ok).toBe(false);
    expect(checkGoal('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'a2a4', { type: 'center' }).ok).toBe(false);
  });

  it('rejects illegal moves', () => {
    expect(checkGoal('4k3/8/8/8/8/8/8/R5K1 w - - 0 1', 'a1b3', { type: 'check' }).ok).toBe(false);
  });
});

describe('opening rules', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  it('lets good developing moves through', async () => {
    const { openingRule } = await import('../src/core/lessons');
    for (const m of ['f1c4', 'f1b5', 'b1c3', 'd2d4', 'd2d3']) expect(openingRule(fen, m), m).toBeNull();
  });
  it('explains what is wrong with edge pawns, queen and king moves, and moving a piece twice', async () => {
    const { openingRule } = await import('../src/core/lessons');
    expect(openingRule(fen, 'a2a4')).toMatch(/edge/);
    expect(openingRule(fen, 'd1e2')).toMatch(/queen/);
    expect(openingRule(fen, 'e1e2')).toMatch(/king/);
    expect(openingRule(fen, 'f3g5')).toMatch(/already moved/);
  });
});

describe('checkmate courses', () => {
  const lesson = (id: string) => ALL_LESSONS.find((l) => l.lesson.id === id)!.lesson;

  it('ends the two-move lines in checkmate', () => {
    for (const id of ['c7-smothered', 'c7-mate2']) {
      for (const ex of lesson(id).exercises) {
        if (ex.kind !== 'line') continue;
        const chess = new Chess(ex.fen);
        for (const uci of ex.moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
        expect(chess.isCheckmate(), id).toBe(true);
      }
    }
  });

  it('only uses forced replies in the checkmate lines', () => {
    // The smothered mate: after Qg8+ the rook must take (the knight guards g8).
    const chess = new Chess('5r1k/6pp/7N/3Q4/8/8/8/6K1 w - - 0 1');
    chess.move('Qg8+');
    expect(chess.moves()).toEqual(['Rxg8']);
  });

  it('shows a checkmated king in the "why is it mate" quiz', () => {
    const ex = lesson('c7-net').exercises[1];
    expect(ex.kind === 'quiz' && new Chess(ex.fen!).isCheckmate()).toBe(true);
  });

  it('accepts every real defence to a mate threat and turns down the rest', () => {
    const fen = 'rnb1k1nr/pppp1ppp/8/2b1p3/4P2q/2N5/PPPP1PPP/R1BQKBNR w KQkq - 4 4';
    // g3 counts too: the pawn blocks the queen's path to f2.
    for (const good of ['g1h3', 'd1e2', 'd1f3', 'g2g3']) expect(checkGoal(fen, good, { type: 'stop-mate' }).ok, good).toBe(true);
    const bad = checkGoal(fen, 'a2a3', { type: 'stop-mate' });
    expect(bad.ok).toBe(false);
    expect(bad.why).toMatch(/Qxf2#/);
  });

  it('does not count a check that leaves the threat in place', () => {
    const fen = '6k1/1b3pp1/7p/3q4/8/8/5PPP/4R1K1 w - - 0 1';
    const r = checkGoal(fen, 'e1e8', { type: 'stop-mate' });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/still threaten Qxg2#/);
    expect(checkGoal(fen, 'f2f3', { type: 'stop-mate' }).ok).toBe(true);
    expect(checkGoal(fen, 'e1e4', { type: 'stop-mate' }).ok).toBe(true);
  });

  it('accepts luft against a back-rank threat', () => {
    const fen = '4r1k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 1';
    // Ra8 works too: it pins my rook to my king.
    for (const good of ['h2h3', 'g2g3', 'h2h4', 'g1f1', 'a7a8']) expect(checkGoal(fen, good, { type: 'stop-mate' }).ok, good).toBe(true);
    expect(checkGoal(fen, 'a7b7', { type: 'stop-mate' }).ok).toBe(false);
  });

  it('has a real mate threat in every threat exercise that is not solved yet', () => {
    for (const { lesson: l } of ALL_LESSONS) {
      for (const ex of l.exercises) {
        if (ex.kind !== 'move' || ex.goal.type !== 'stop-mate') continue;
        const passed = new Chess(ex.fen.replace(/ [wb] /, (m) => (m === ' w ' ? ' b ' : ' w ')).replace(/ [a-h][36] /, ' - '));
        expect(passed.moves().some((m) => m.endsWith('#')), l.id).toBe(true);
      }
    }
  });
});
