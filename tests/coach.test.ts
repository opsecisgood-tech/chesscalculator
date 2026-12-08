import { describe, expect, it } from 'vitest';
import { Chess, validateFen } from 'chess.js';
import {
  BOT_LEVELS,
  PRACTICE,
  botLevel,
  checkHelp,
  coachFeedback,
  gameOverNote,
  hintFor,
  narrateReply,
  pickBotMove,
  practiceFor,
  simpleWhy,
} from '../src/core/coach';
import type { EngineLine } from '../src/engine/engine';

const line = (uci: string, cp: number): EngineLine => ({ multipv: 1, depth: 12, cp, pv: [uci] }) as EngineLine;

describe('coach opponent', () => {
  it('takes its mate in one when it does not miss it', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    expect(pickBotMove(fen, [], botLevel(4), () => 0.99)).toBe('d1d8');
  });
  it('plays the top line at the toughest level', () => {
    const fen = new Chess().fen();
    const lines = [line('e2e4', 30), line('a2a3', -40)];
    for (let i = 0; i < 20; i++) expect(pickBotMove(fen, lines, botLevel(4), () => (i % 10) / 10 + 0.05)).toBe('e2e4');
  });
  it('sometimes picks a weaker move at the lowest level', () => {
    const fen = new Chess().fen();
    const lines = [line('e2e4', 30), line('d2d4', 25), line('a2a3', -60)];
    const seen = new Set<string>();
    let seed = 12345;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < 200; i++) seen.add(pickBotMove(fen, lines, botLevel(0), rand)!);
    expect(seen.size).toBeGreaterThan(2);
  });
  it('falls back to a legal move without engine lines', () => {
    const fen = new Chess().fen();
    const uci = pickBotMove(fen, [], botLevel(1), () => 0.5)!;
    expect(new Chess(fen).moves({ verbose: true }).some((m) => m.from + m.to === uci)).toBe(true);
  });
  it('has five named levels', () => {
    expect(BOT_LEVELS).toHaveLength(5);
    expect(botLevel(99).name).toBe('Tough');
    expect(botLevel(-3).name).toBe('Brand new');
  });
});

describe('coach feedback', () => {
  it('spots a piece left where a pawn can take it', () => {
    const n = coachFeedback({ fenBefore: '4k3/8/8/4p3/8/5N2/8/4K3 w - - 0 1', uci: 'f3d4', grade: 'blunder', best: 'f3e5', after: [] })!;
    expect(n.title).toMatch(/knight can be taken/);
    expect(n.danger).toEqual({ from: 'e5', to: 'd4' });
    expect(n.better?.san).toBe('Nxe5');
    expect(n.pause).toBe(true);
  });
  it('warns when a move allows checkmate', () => {
    const n = coachFeedback({ fenBefore: '3r2k1/5ppp/8/N7/8/8/P4PPP/6K1 w - - 0 1', uci: 'a2a3', grade: 'blunder', best: null, after: [] })!;
    expect(n.title).toMatch(/checkmate you/);
    expect(n.danger).toEqual({ from: 'd8', to: 'd1' });
    expect(n.text).toContain('Rd1#');
  });
  it('points out a missed mate in one, whatever the grade', () => {
    const n = coachFeedback({ fenBefore: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', uci: 'h2h3', grade: 'good', best: 'd1d8', after: [] })!;
    expect(n.title).toBe('You had checkmate!');
    expect(n.better?.san).toBe('Rd8#');
    expect(n.pause).toBe(true);
  });
  it('points out a free piece that was not taken', () => {
    const n = coachFeedback({ fenBefore: '4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1', uci: 'e1e2', grade: 'blunder', best: 'd1d5', after: [] })!;
    expect(n.title).toBe('You missed a free piece!');
    expect(n.better?.san).toBe('Qxd5');
    expect(n.better?.why).toMatch(/queen for free/);
  });
  it('praises good habits in plain words', () => {
    const e4 = coachFeedback({ fenBefore: new Chess().fen(), uci: 'e2e4', grade: 'book', best: 'e2e4', after: [], opening: "King's Pawn Opening" })!;
    expect(e4.tone).toBe('good');
    expect(e4.text).toMatch(/middle of the board/);
    const castle = coachFeedback({
      fenBefore: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 6 5',
      uci: 'e1g1',
      grade: 'best',
      best: 'e1g1',
      after: [],
    })!;
    expect(castle.tip).toMatch(/Castling/);
  });
  it('explains why the better move is better', () => {
    expect(simpleWhy('4k3/8/8/4p3/8/5N2/8/4K3 w - - 0 1', 'f3e5').text).toBe('It wins my pawn for free.');
    expect(simpleWhy(new Chess().fen(), 'g1f3').text).toBe('It brings your knight into the game.');
    // A knight attacked by a pawn steps away.
    expect(simpleWhy('4k3/8/8/4p3/8/5N2/8/4K3 w - - 0 1', 'f3h4')).toMatchObject({ kind: 'other' });
    expect(simpleWhy('4k3/8/8/8/4p3/5N2/8/4K3 w - - 0 1', 'f3h4')).toEqual({ kind: 'save', text: 'It moves your knight out of danger.' });
  });
});

describe('coach talk after its own move', () => {
  it('explains how to get out of check', () => {
    const n = narrateReply('rnbqkbnr/pppp1ppp/4p3/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 0 2', 'f8b4', { warn: true })!;
    expect(n.text).toBe('I moved my bishop to b4.');
    expect(n.check).toMatch(/My bishop on b4 is attacking your king/);
    expect(n.check).toMatch(/put one of your pieces in the way/);
  });
  it('warns about a piece under attack', () => {
    const n = narrateReply('4k3/4p3/8/8/3N4/8/8/4K3 b - - 0 1', 'e7e5', { warn: true })!;
    expect(n.alert).toMatch(/attacking your knight on d4/);
    expect(n.danger).toEqual({ from: 'e5', to: 'd4' });
  });
  it('stays quiet about threats when warnings are off', () => {
    expect(narrateReply('4k3/4p3/8/8/3N4/8/8/4K3 b - - 0 1', 'e7e5', { warn: false })!.alert).toBeUndefined();
  });
  it('tells you when you can checkmate', () => {
    const n = narrateReply('3r2k1/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1', 'd8d2', { warn: true })!;
    expect(n.alert).toMatch(/checkmate me in one/);
  });
  it('hints when it left a piece hanging', () => {
    // The coach's knight walks to a square the player's pawn attacks.
    const n = narrateReply('4k3/8/8/8/8/2P2n2/8/K7 b - - 0 1', 'f3d4', { warn: true, best: null })!;
    expect(n.text).toBe('I moved my knight to d4.');
    expect(n.alert).toMatch(/left my knight unprotected/);
    // Not when the engine's best move is something else (it may be a trap).
    expect(narrateReply('4k3/8/8/8/8/2P2n2/8/K7 b - - 0 1', 'f3d4', { warn: true, best: 'a1b2' })!.alert ?? '').not.toMatch(/unprotected/);
  });
  it('lists the ways out of a check', () => {
    const text = checkHelp('4k3/8/8/8/8/3B4/8/r3K2R w - - 0 1');
    expect(text).toMatch(/move your king/);
    expect(text).toMatch(/put one of your pieces in the way/);
    expect(text).not.toMatch(/take my rook/);
  });
});

describe('coach endings, hints and practice', () => {
  it('describes a checkmate both ways', () => {
    const fen = '3R2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1';
    expect(gameOverNote(fen, { kind: 'checkmate', winner: 'w' }, 'w').text).toMatch(/Your rook on d8 attacks my king/);
    expect(gameOverNote(fen, { kind: 'checkmate', winner: 'w' }, 'b').text).toMatch(/My rook on d8 attacks your king/);
  });
  it('explains stalemate as a draw', () => {
    const fen = 'k7/2Q5/1K6/8/8/8/8/8 b - - 0 1';
    expect(gameOverNote(fen, { kind: 'stalemate' }, 'w').text).toMatch(/draw/);
  });
  it('gives hints in three steps', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    expect(hintFor(fen, 'd1d8', 1)!.text).toMatch(/checkmate/);
    expect(hintFor(fen, 'd1d8', 2)).toMatchObject({ square: 'd1' });
    expect(hintFor(fen, 'd1d8', 3)).toMatchObject({ arrow: true, text: expect.stringContaining('Rd8#') });
  });
  it('has valid practice positions, and the mate-in-one ones really are', () => {
    for (const p of PRACTICE) {
      expect(validateFen(p.fen).ok).toBe(true);
      expect(practiceFor(p.fen)?.id).toBe(p.id);
      if (p.id.startsWith('mate-')) expect(new Chess(p.fen).moves().some((s) => s.endsWith('#'))).toBe(true);
    }
  });
});
