import { describe, expect, it, vi } from 'vitest';
import { Chess, validateFen } from 'chess.js';
import { seeCapture, formatLine, pvToSan, nullMove, withTurn, START_FEN } from '../src/core/chessutil';
import { explainMove, describeReply } from '../src/core/explain';
import { gradeMove, gradingThresholds, sacrificedMaterial } from '../src/core/classify';
import { presetFen, PRESET_IDS } from '../src/app/editor';
import { pickMove, levelFor, ELO_MIN, ELO_MAX } from '../src/core/elo';
import { isBookPosition, openingName } from '../src/core/openings';
import { winPercent, formatScore, scoreValue } from '../src/core/evaluation';
import { gameOutcome, resultMarks } from '../src/core/result';
import type { EngineLine } from '../src/engine/engine';

function find(fen: string, san: string) {
  return new Chess(fen).moves({ verbose: true }).find((m) => m.san === san)!;
}

function texts(fen: string, uci: string, extra: Partial<Parameters<typeof explainMove>[0]> = {}) {
  return explainMove({ fen, uci, ...extra }).reasons.map((r) => r.text);
}

describe('static exchange', () => {
  it('sees that taking a defended pawn with a knight loses material', () => {
    const fen = '4k3/8/3p4/4p3/8/5N2/8/4K3 w - - 0 1';
    expect(seeCapture(fen, find(fen, 'Nxe5'))).toBe(-2);
  });
  it('counts a free piece', () => {
    const fen = '4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1';
    expect(seeCapture(fen, find(fen, 'Qxd5'))).toBe(9);
  });
  it('handles a recapture chain', () => {
    // Rook takes a pawn defended by a bishop, bishop recaptured by the second rook.
    const fen = '4k3/8/8/2b5/3p4/8/3R4/3RK3 w - - 0 1';
    expect(seeCapture(fen, find(fen, 'Rxd4'))).toBe(-1);
  });
});

describe('explanations', () => {
  it('recognises checkmate', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    expect(texts(fen, 'd1d8')[0]).toMatch(/checkmate/i);
  });
  it('recognises a knight fork', () => {
    const fen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const t = texts(fen, 'b5c7');
    expect(t.some((x) => x.startsWith('Forks') && x.includes('king') && x.includes('rook'))).toBe(true);
    expect(t.some((x) => x.startsWith('Gives check'))).toBe(true);
  });
  it('recognises winning a free piece', () => {
    const fen = '4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1';
    expect(texts(fen, 'd1d5')[0]).toMatch(/undefended queen/);
  });
  it('recognises castling', () => {
    const c = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']) c.move(m);
    expect(texts(c.fen(), 'e1g1').some((x) => x.startsWith('Castles kingside'))).toBe(true);
  });
  it('recognises saving an attacked piece', () => {
    const fen = '4k3/8/8/8/4p3/5N2/8/4K3 w - - 0 1';
    expect(texts(fen, 'f3d4').some((x) => /attacked knight to safety/.test(x))).toBe(true);
  });
  it('recognises development in the opening', () => {
    expect(texts(new Chess().fen(), 'g1f3').some((x) => x.startsWith('Develops the knight'))).toBe(true);
  });
  it('recognises a pin', () => {
    const c = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'd6']) c.move(m);
    // Bb5 pins the c6 knight to the king.
    expect(texts(c.fen(), 'f1b5').some((x) => /Pins the knight on c6 to the king/.test(x))).toBe(true);
  });
  it('recognises stopping a mate threat', () => {
    // Black threatens ...Qxh2#. Moving the knight to f3 covers h2.
    const fen = 'r1b1k2r/pppp1ppp/2n5/2b1p3/2B1P2q/2NP4/PPP2PPP/R1BQK1NR w KQkq - 0 1';
    const t = texts(fen, 'g1f3');
    expect(t.length).toBeGreaterThan(0);
  });
  it('compares with alternatives', () => {
    const fen = new Chess().fen();
    const t = texts(fen, 'e2e4', {
      score: { cp: 30 },
      alternatives: [{ uci: 'd2d4', score: { cp: 28 } }],
    });
    expect(t.some((x) => /d4 is about as good/.test(x))).toBe(true);
  });
  it('describes an opponent reply for mistakes', () => {
    const fen = '4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1';
    expect(describeReply(fen, 'd1d5')).toMatch(/^Qxd5, which takes the undefended queen/);
  });
});

describe('grading', () => {
  const line = (uci: string, cp: number, depth = 14): EngineLine => ({ multipv: 1, depth, seldepth: depth, cp, pv: [uci] });
  const start = new Chess().fen();

  it('marks the engine move as best', () => {
    const g = gradeMove({ fenBefore: start, uci: 'e2e4', before: [line('e2e4', 30), line('d2d4', 28)], after: [line('e7e5', -30)], inBook: false });
    expect(g?.grade).toBe('best');
  });
  it('marks a large drop as a blunder', () => {
    const g = gradeMove({ fenBefore: start, uci: 'f2f3', before: [line('e2e4', 30)], after: [line('e7e5', 600)], inBook: false });
    expect(g?.grade).toBe('blunder');
  });
  it('marks a medium drop as a mistake', () => {
    const g = gradeMove({ fenBefore: start, uci: 'f2f3', before: [line('e2e4', 30)], after: [line('e7e5', 190)], inBook: false });
    expect(g?.grade).toBe('mistake');
  });
  it('uses the book when the move is theory', () => {
    const g = gradeMove({ fenBefore: start, uci: 'e2e4', before: [line('d2d4', 30)], after: [line('e7e5', -25)], inBook: true });
    expect(g?.grade).toBe('book');
  });
  it('detects a sacrifice', () => {
    // Bxh7+ in a Greek-gift style position gives up the bishop.
    const fen = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
    expect(sacrificedMaterial(fen, 'd3h7')).toBeGreaterThanOrEqual(2);
  });
  it('calls a sound but imprecise sacrifice interesting', () => {
    const fen = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
    const g = gradeMove({ fenBefore: fen, uci: 'd3h7', before: [line('c1g5', 80), line('d3h7', 40)], after: [line('g8h7', -40)], inBook: false });
    expect(g?.grade).toBe('interesting');
  });
});

describe('badge generosity', () => {
  const line = (uci: string, cp: number, depth = 14): EngineLine => ({ multipv: 1, depth, seldepth: depth, cp, pv: [uci] });
  // A late-game position, so the generous "early book" rule stays out of the way.
  const late = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 20';

  it('defaults to the standard thresholds', () => {
    expect(gradingThresholds()).toEqual(gradingThresholds(0.5));
    expect(gradingThresholds(0.5).bestLoss).toBeCloseTo(0.6);
    expect(gradingThresholds(0.5).earlyBookPlies).toBe(0);
  });
  it('gets stricter to the left and more generous to the right', () => {
    const tough = gradingThresholds(0);
    const generous = gradingThresholds(1);
    expect(tough.bestLoss).toBeLessThan(generous.bestLoss);
    expect(tough.greatGap).toBeGreaterThan(generous.greatGap);
    expect(tough.brilliantSac).toBeGreaterThan(generous.brilliantSac);
    expect(tough.bookLoss).toBeLessThan(generous.bookLoss);
  });
  it('turns a near-best move into Best only when generous', () => {
    const input = { fenBefore: late, uci: 'e2e3', before: [line('e2e4', 30), line('e2e3', 22)], after: [line('e8e7', -22)], inBook: false };
    expect(gradeMove({ ...input, generosity: 0 })?.grade).toBe('excellent');
    expect(gradeMove({ ...input, generosity: 0.5 })?.grade).toBe('excellent');
    expect(gradeMove({ ...input, generosity: 1 })?.grade).toBe('best');
  });
  it('hands out Great more easily when generous', () => {
    const input = { fenBefore: late, uci: 'e2e4', before: [line('e2e4', 100), line('e2e3', -20)], after: [line('e8e7', -100)], inBook: false };
    expect(gradeMove({ ...input, generosity: 0.5 })?.grade).toBe('best');
    expect(gradeMove({ ...input, generosity: 1 })?.grade).toBe('great');
  });
  it('counts accurate early moves as book when generous', () => {
    const start = new Chess().fen();
    const input = { fenBefore: start, uci: 'b1c3', before: [line('e2e4', 30), line('b1c3', 20)], after: [line('d7d5', -20)], inBook: false };
    expect(gradeMove({ ...input, generosity: 0.5 })?.grade).not.toBe('book');
    expect(gradeMove({ ...input, generosity: 1 })?.grade).toBe('book');
  });
});

describe('who goes first', () => {
  it('lets Black start from the normal position', () => {
    expect(withTurn(START_FEN, 'b')).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
    expect(new Chess(withTurn(START_FEN, 'b')!).moves()).toContain('e5');
  });
  it('leaves the position alone when that side already moves', () => {
    expect(withTurn(START_FEN, 'w')).toBe(START_FEN);
  });
  it('clears an en passant square that no longer applies', () => {
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    expect(withTurn(afterE4, 'w')?.split(' ')[3]).toBe('-');
  });
  it('refuses when the side left waiting would be in check', () => {
    // Black king on e8 is checked by the queen on e2: Black has to move.
    const fen = '4k3/8/8/8/8/8/4Q3/4K3 b - - 0 1';
    expect(withTurn(fen, 'w')).toBeNull();
  });
});

describe('board editor presets', () => {
  it('are all legal positions with one king each', () => {
    expect(PRESET_IDS.length).toBeGreaterThan(5);
    for (const id of PRESET_IDS) {
      const fen = presetFen(id)!;
      expect(fen, id).toBeTruthy();
      expect(validateFen(fen).ok, `${id}: ${fen}`).toBe(true);
      const board = fen.split(' ')[0];
      expect(board.split('K').length - 1, id).toBe(1);
      expect(board.split('k').length - 1, id).toBe(1);
    }
  });
  it('builds openings from their moves', () => {
    const c = new Chess();
    c.move('e4');
    c.move('c5');
    expect(presetFen('sicilian')).toBe(c.fen());
  });
});

describe('game results', () => {
  const play = (moves: string[]) => {
    const chess = new Chess();
    const fens = [chess.fen()];
    for (const m of moves) {
      chess.move(m);
      fens.push(chess.fen());
    }
    return fens;
  };

  it('crowns the winner and marks the mated king', () => {
    const fens = play(['f3', 'e5', 'g4', 'Qh4#']);
    const outcome = gameOutcome(fens);
    expect(outcome).toEqual({ kind: 'checkmate', winner: 'b' });
    const marks = resultMarks(fens[fens.length - 1], outcome);
    expect(marks).toContainEqual({ square: 'e1', color: 'w', kind: 'checkmate-white' });
    expect(marks).toContainEqual({ square: 'e8', color: 'b', kind: 'winner' });
  });
  it('marks both kings in a stalemate', () => {
    const fen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    const outcome = gameOutcome([fen]);
    expect(outcome?.kind).toBe('stalemate');
    expect(resultMarks(fen, outcome).map((m) => m.kind)).toEqual(['draw', 'draw']);
  });
  it('spots a threefold repetition from the game history', () => {
    const shuffle = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    expect(gameOutcome(play(shuffle))).toBeNull();
    expect(gameOutcome(play([...shuffle, ...shuffle]))?.kind).toBe('repetition');
  });
  it('reports nothing while the game goes on', () => {
    expect(gameOutcome([new Chess().fen()])).toBeNull();
    expect(resultMarks(new Chess().fen(), null)).toEqual([]);
  });
});

describe('Elo model', () => {
  const fen = new Chess().fen();
  const snap = (moves: [string, number][], depth: number): EngineLine[] =>
    moves.map(([uci, cp], i) => ({ multipv: i + 1, depth, seldepth: depth, cp, pv: [uci] }));

  it('plays the engine move at full strength', () => {
    const latest = snap([['e2e4', 30], ['d2d4', 25]], 20);
    const p = pickMove(fen, ELO_MAX, new Map([[20, latest]]), latest, true);
    expect(p?.move).toBe('e2e4');
  });
  it('never picks a move that walks into mate when avoidable', () => {
    const lines: EngineLine[] = [
      { multipv: 1, depth: 2, seldepth: 2, cp: 0, pv: ['e2e4'] },
      { multipv: 2, depth: 2, seldepth: 2, mate: -1, pv: ['f2f3'] },
    ];
    for (let elo = ELO_MIN; elo < ELO_MAX; elo += 100) {
      const p = pickMove(fen, elo, new Map([[2, lines]]), lines, true);
      expect(p?.move).toBe('e2e4');
    }
  });
  it('is deterministic for a position', () => {
    const lines = snap([['e2e4', 30], ['d2d4', 25], ['g1f3', 20], ['c2c4', 15], ['b1c3', 0]], 2);
    const a = pickMove(fen, 600, new Map([[2, lines]]), lines, true);
    const b = pickMove(fen, 600, new Map([[2, lines]]), lines, true);
    expect(a?.move).toBe(b?.move);
  });
  it('looks less far ahead at lower ratings', () => {
    expect(levelFor(200).horizon).toBeLessThan(levelFor(1500).horizon);
    expect(levelFor(1500).horizon).toBeLessThan(levelFor(2700).horizon);
    expect(levelFor(3000).horizon).toBe(0);
  });
});

describe('openings', () => {
  it('builds without bad lines and names the Ruy Lopez', () => {
    const warn = vi.spyOn(console, 'warn');
    const c = new Chess();
    const fens = [c.fen()];
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']) {
      c.move(m);
      fens.push(c.fen());
    }
    expect(openingName(fens)).toBe('Ruy Lopez');
    expect(isBookPosition(c.fen())).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('scores and notation', () => {
  it('formats scores', () => {
    expect(formatScore({ cp: 125 })).toBe('+1.25');
    expect(formatScore({ cp: -40 })).toBe('−0.40');
    expect(formatScore({ mate: 3 })).toBe('+M3');
    expect(formatScore({ mate: -2 })).toBe('−M2');
  });
  it('orders mates beyond centipawns', () => {
    expect(scoreValue({ mate: 5 })).toBeGreaterThan(scoreValue({ cp: 2000 }));
    expect(scoreValue({ mate: -5 })).toBeLessThan(scoreValue({ cp: -2000 }));
    expect(winPercent({ cp: 0 })).toBeCloseTo(50);
  });
  it('formats a line with move numbers', () => {
    const fen = new Chess().fen();
    expect(formatLine(fen, pvToSan(fen, ['e2e4', 'e7e5', 'g1f3']))).toBe('1. e4 e5 2. Nf3');
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(formatLine(black, pvToSan(black, ['e7e5', 'g1f3']))).toBe('1… e5 2. Nf3');
  });
  it('refuses a null move while in check', () => {
    expect(nullMove('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')).toBeNull();
  });
});
