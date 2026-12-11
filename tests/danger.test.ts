import { describe, expect, it } from 'vitest';
import { aimsToDraw, attackOn, kingDanger } from '../src/core/danger';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('kingDanger', () => {
  it('calls a king at the start safe', () => {
    const d = kingDanger(START, 'w')!;
    expect(d.level).toBe('safe');
    expect(d.aims).toEqual([]);
    expect(d.mates).toEqual([]);
  });

  it("spots the Scholar's Mate threat against Black, and every way to stop it is in the text", () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4: Black to move, White threatens Qxf7#.
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const d = kingDanger(fen, 'b')!;
    expect(d.level).toBe('threat');
    expect(d.mateNow).toBe(false);
    expect(d.mates.map((m) => m.san)).toEqual(['Qxf7#']);
    expect(d.mates[0]).toMatchObject({ from: 'h5', to: 'f7', piece: 'q' });
    // The queen and the bishop both hit f7, next to the king.
    expect(d.aims).toEqual(expect.arrayContaining([
      { from: 'h5', to: 'f7', piece: 'q' },
      { from: 'c4', to: 'f7', piece: 'b' },
    ]));
    expect(d.text).toContain('Qxf7#');
    expect(d.text).toContain('guard f7');
  });

  it('says the mate can happen right now when it is the enemy to move', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 3 3';
    const d = kingDanger(fen, 'b')!;
    expect(d.mateNow).toBe(true);
    expect(d.headline).toMatch(/now/);
  });

  it('finds a back-rank mate threat and suggests making room', () => {
    const fen = '4r1k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 1';
    const d = kingDanger(fen, 'w')!;
    expect(d.level).toBe('threat');
    expect(d.mates.map((m) => m.san)).toEqual(['Re1#']);
    expect(d.blocked.sort()).toEqual(['f2', 'g2', 'h2']);
    expect(d.text).toContain('give your king a square to run to');
  });

  it('does not count a square behind the king on a checking line as an escape', () => {
    // Rook checks from e1 along the first rank; the king on g1 cannot step to h1.
    const fen = '6k1/8/8/8/8/8/8/4r1K1 w - - 0 1';
    const d = kingDanger(fen, 'w')!;
    expect(d.level).toBe('check');
    expect(d.checkers).toEqual(['e1']);
    expect(d.escapes).not.toContain('h1');
    expect(d.escapes).not.toContain('f1');
    expect(d.escapes.sort()).toEqual(['f2', 'g2', 'h2']);
  });

  it('recognises checkmate', () => {
    const fen = '4R1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1';
    const d = kingDanger(fen, 'b')!;
    expect(d.level).toBe('mated');
  });

  it('marks pieces gathering near the king as danger', () => {
    // White's queen and knight both hit h7, but Qxh7+ is not mate: the king runs to f8.
    const fen = '4r1k1/5ppp/8/6N1/8/3Q4/5PPP/6K1 b - - 0 1';
    const d = kingDanger(fen, 'b')!;
    expect(d.level).toBe('danger');
    expect(d.mates).toEqual([]);
    expect(d.text).toMatch(/knight and my queen are aiming/);
  });

  it('talks as the coach or as the opponent', () => {
    const fen = '4r1k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 1';
    expect(kingDanger(fen, 'w', 'coach')!.text).toContain('my rook');
    expect(kingDanger(fen, 'w', 'neutral')!.text).toContain('their rook');
  });

  it('returns null without that king', () => {
    expect(kingDanger('8/8/8/8/8/8/8/R7 w - - 0 1', 'w')).toBeNull();
  });
});

describe('attackOn and aimsToDraw', () => {
  it('shows your own mate in one against the enemy king', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const a = attackOn(fen, 'w')!;
    expect(a.mateNow).toBe(true);
    expect(a.mates.map((m) => m.san)).toEqual(['Rd8#']);
  });

  it('keeps the drawing short: a few arrows per piece, none repeating a mate arrow', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const d = kingDanger(fen, 'b')!;
    const drawn = aimsToDraw(d, 9, 3);
    expect(drawn.length).toBeLessThanOrEqual(9);
    expect(drawn.some((a) => a.from === 'h5' && a.to === 'f7')).toBe(false);
    const perPiece = new Map<string, number>();
    for (const a of drawn) perPiece.set(a.from, (perPiece.get(a.from) ?? 0) + 1);
    for (const n of perPiece.values()) expect(n).toBeLessThanOrEqual(3);
  });

  it('only offers ways out of check that exist', () => {
    // A bishop right next to the king can be taken but not blocked.
    const d = kingDanger('6k1/8/8/8/8/8/3b4/4K3 w - - 0 1', 'w')!;
    expect(d.level).toBe('check');
    expect(d.text).toMatch(/^My bishop on d2 is attacking your king\. You can move your king to .* or take my bishop\.$/);
    expect(d.text).not.toMatch(/block/);
    // A rook check from afar can be blocked.
    const r = kingDanger('4r1k1/8/8/8/8/8/3B4/4K3 w - - 0 1', 'w')!;
    expect(r.text).toMatch(/block the check/);
  });
});
