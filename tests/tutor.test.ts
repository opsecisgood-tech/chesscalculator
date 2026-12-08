import { describe, expect, it } from 'vitest';
import { coachFeedback } from '../src/core/coach';
import { ALL_LESSONS, fallbackDefense } from '../src/core/lessons';
import {
  SKILL_LESSONS,
  emptyProgress,
  levelAdvice,
  parseProgress,
  recommend,
  recordGame,
  recordLesson,
  recordSlip,
  totalStars,
} from '../src/core/tutor';

describe('tutor', () => {
  it('starts a new player on the first lesson', () => {
    const pick = recommend(emptyProgress());
    expect(pick?.lesson.id).toBe('c1-rook');
    expect(pick?.fromGames).toBe(false);
  });

  it('moves on to the next unfinished lesson', () => {
    const p = recordLesson(recordLesson(emptyProgress(), 'c1-rook', 3), 'c1-bishop', 2);
    expect(recommend(p)?.lesson.id).toBe('c1-queen');
    expect(recommend(p)?.why).toMatch(/Course 1/);
  });

  it('puts a weak spot from games first', () => {
    let p = emptyProgress();
    p = recordSlip(p, 'defend');
    expect(recommend(p)?.fromGames).toBe(false);
    p = recordSlip(p, 'defend');
    const pick = recommend(p)!;
    expect(pick.fromGames).toBe(true);
    expect(SKILL_LESSONS.defend).toContain(pick.lesson.id);
    expect(pick.why).toMatch(/unprotected/);
  });

  it('clears a weak spot once its lesson is done', () => {
    let p = recordSlip(recordSlip(emptyProgress(), 'captures'), 'captures');
    p = recordLesson(p, 'c2-free', 2);
    expect(p.slips.captures).toBeUndefined();
    expect(recommend(p)?.fromGames).toBe(false);
  });

  it('keeps the best stars', () => {
    let p = recordLesson(emptyProgress(), 'c1-rook', 3);
    p = recordLesson(p, 'c1-rook', 1);
    expect(p.lessons['c1-rook']).toBe(3);
    expect(totalStars(p)).toEqual({ stars: 3, max: ALL_LESSONS.length * 3 });
  });

  it('suggests a level change after three wins or losses in a row', () => {
    let p = emptyProgress();
    for (let i = 0; i < 3; i++) p = recordGame(p, 'win', 1);
    expect(levelAdvice(p, 1)).toBe('up');
    expect(levelAdvice(p, 2)).toBeNull();
    let q = emptyProgress();
    for (let i = 0; i < 3; i++) q = recordGame(q, 'loss', 2);
    expect(levelAdvice(q, 2)).toBe('down');
    q = recordGame(q, 'draw', 2);
    expect(levelAdvice(q, 2)).toBeNull();
    let z = emptyProgress();
    for (let i = 0; i < 3; i++) z = recordGame(z, 'loss', 0);
    expect(levelAdvice(z, 0)).toBeNull();
  });

  it('survives broken saves', () => {
    expect(parseProgress(null)).toEqual(emptyProgress());
    const p = parseProgress({ lessons: { 'c1-rook': 2, nope: 3, 'c1-king': 7 }, slips: { defend: 2.7, bogus: 4 }, games: [{ result: 'win', level: 1 }, { result: 'x' }] });
    expect(p.lessons).toEqual({ 'c1-rook': 2 });
    expect(p.slips).toEqual({ defend: 2 });
    expect(p.games).toHaveLength(1);
  });

  it('links every skill to real lessons', () => {
    const ids = new Set(ALL_LESSONS.map((l) => l.lesson.id));
    for (const list of Object.values(SKILL_LESSONS)) for (const id of list) expect(ids.has(id)).toBe(true);
  });
});

describe('coach notes carry a skill', () => {
  it('tags a hanging piece', () => {
    // White moves the knight to a square the pawn attacks.
    const note = coachFeedback({
      fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 2',
      uci: 'f3g5',
      grade: 'blunder',
      best: 'f3e5',
      after: [],
    });
    expect(note?.skill).toBeDefined();
  });

  it('tags a missed mate', () => {
    const note = coachFeedback({ fenBefore: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', uci: 'd1d2', grade: 'miss', best: 'd1d8', after: [] });
    expect(note?.skill).toBe('mate');
  });
});

describe('fallback defence', () => {
  it('takes a loose piece and otherwise runs to the middle', () => {
    expect(fallbackDefense('8/8/8/8/8/8/1kR5/7K b - - 0 1')).toBe('b2c2');
    const m = fallbackDefense('k7/8/8/8/8/8/8/R6K b - - 0 1');
    expect(m).toBeTruthy();
  });
});
