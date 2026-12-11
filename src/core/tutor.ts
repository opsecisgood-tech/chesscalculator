/**
 * The tutor: remembers finished lessons and the mistakes you make against the
 * coach, then picks the lesson that helps most and says when to change level.
 * All of it is plain rules over what is stored in this browser.
 */
import type { Skill } from './coach';
import { ALL_LESSONS, COURSES, findLesson, type Course, type Lesson } from './lessons';

export interface Progress {
  /** Best stars per finished lesson. */
  lessons: Record<string, 1 | 2 | 3>;
  /** Mistakes per skill in coach games since the matching lesson was last done. */
  slips: Partial<Record<Skill, number>>;
  /** Results of recent coach games, newest last, with the level they were at. */
  games: { result: 'win' | 'loss' | 'draw'; level: number }[];
}

export const SKILL_LESSONS: Record<Skill, string[]> = {
  mate: ['c4-mate1', 'c4-patterns', 'c7-net', 'c7-backrank', 'c7-queen', 'c4-check'],
  'mate-danger': ['c8-spot', 'c8-scholar', 'c8-backrank', 'c8-only', 'c4-patterns'],
  safety: ['c3-attacked', 'c3-move', 'c3-protect'],
  defend: ['c3-move', 'c3-protect', 'c3-block'],
  captures: ['c2-free', 'c2-values'],
  opening: ['c5-center', 'c5-develop', 'c5-castle', 'c5-mistakes'],
  tactics: ['c6-fork', 'c6-pin', 'c6-skewer', 'c6-double'],
};

/** "You keep …" phrases for each skill. */
const SKILL_SLIP: Record<Skill, string> = {
  mate: 'missing checkmates you could have played',
  'mate-danger': 'letting me set up checkmate',
  safety: 'moving pieces to squares where they can be taken',
  defend: 'leaving pieces unprotected',
  captures: 'missing free pieces you could take',
  opening: 'making big mistakes early in the game',
  tactics: 'missing tricks in the middle of the game',
};

export function emptyProgress(): Progress {
  return { lessons: {}, slips: {}, games: [] };
}

/** Cleans up whatever was stored, so a broken save can't break the page. */
export function parseProgress(raw: unknown): Progress {
  const p = emptyProgress();
  if (!raw || typeof raw !== 'object') return p;
  const r = raw as Partial<Progress>;
  if (r.lessons && typeof r.lessons === 'object') {
    for (const [id, stars] of Object.entries(r.lessons)) {
      if (findLesson(id) && (stars === 1 || stars === 2 || stars === 3)) p.lessons[id] = stars;
    }
  }
  if (r.slips && typeof r.slips === 'object') {
    for (const skill of Object.keys(SKILL_LESSONS) as Skill[]) {
      const n = (r.slips as Record<string, unknown>)[skill];
      if (typeof n === 'number' && n > 0) p.slips[skill] = Math.min(99, Math.floor(n));
    }
  }
  if (Array.isArray(r.games)) {
    p.games = r.games
      .filter((g) => g && ['win', 'loss', 'draw'].includes(g.result) && typeof g.level === 'number')
      .slice(-10);
  }
  return p;
}

/** Saves the best stars for a lesson, and clears the slips that lesson covers. */
export function recordLesson(p: Progress, id: string, stars: 1 | 2 | 3): Progress {
  const lessons = { ...p.lessons, [id]: Math.max(stars, p.lessons[id] ?? 0) as 1 | 2 | 3 };
  const slips = { ...p.slips };
  for (const [skill, ids] of Object.entries(SKILL_LESSONS) as [Skill, string[]][]) {
    if (ids.includes(id)) delete slips[skill];
  }
  return { ...p, lessons, slips };
}

export function recordSlip(p: Progress, skill: Skill): Progress {
  return { ...p, slips: { ...p.slips, [skill]: (p.slips[skill] ?? 0) + 1 } };
}

export function recordGame(p: Progress, result: 'win' | 'loss' | 'draw', level: number): Progress {
  return { ...p, games: [...p.games, { result, level }].slice(-10) };
}

export interface Pick {
  course: Course;
  lesson: Lesson;
  /** Why this one, said by the coach. */
  why: string;
  /** Picked from your games (rather than just the next lesson in order). */
  fromGames: boolean;
}

/** How many slips of one kind before the coach suggests a lesson for it. */
export const SLIP_LIMIT = 2;

/**
 * The lesson to do next. Weak spots from your games come first; otherwise the
 * next lesson you haven't finished, in course order.
 */
export function recommend(p: Progress): Pick | null {
  const weak = (Object.entries(p.slips) as [Skill, number][])
    .filter(([, n]) => n >= SLIP_LIMIT)
    .sort((a, b) => b[1] - a[1]);
  for (const [skill, n] of weak) {
    const ids = SKILL_LESSONS[skill];
    // The first lesson for that skill you haven't done, or the one with the fewest stars.
    const id = ids.find((x) => !p.lessons[x]) ?? [...ids].sort((a, b) => (p.lessons[a] ?? 0) - (p.lessons[b] ?? 0))[0];
    const found = findLesson(id);
    if (found) {
      return {
        course: found.course,
        lesson: found.lesson,
        why: `In our games you keep ${SKILL_SLIP[skill]} (${n} times lately). This lesson will help.`,
        fromGames: true,
      };
    }
  }
  const next = ALL_LESSONS.find((l) => !p.lessons[l.lesson.id]);
  if (!next) return null;
  const started = ALL_LESSONS.some((l) => p.lessons[l.lesson.id]);
  return {
    course: next.course,
    lesson: next.lesson,
    why: started ? `Up next in Course ${next.course.n}.` : 'Start here: the very first lesson.',
    fromGames: false,
  };
}

/** Stars and lessons done for one course. */
export function courseProgress(p: Progress, course: Course): { done: number; total: number; stars: number } {
  const done = course.lessons.filter((l) => p.lessons[l.id]).length;
  const stars = course.lessons.reduce((s, l) => s + (p.lessons[l.id] ?? 0), 0);
  return { done, total: course.lessons.length, stars };
}

export function totalStars(p: Progress): { stars: number; max: number } {
  return { stars: Object.values(p.lessons).reduce<number>((s, n) => s + n, 0), max: ALL_LESSONS.length * 3 };
}

/** After a coach game: move up after three wins in a row at this level, down after three losses. */
export function levelAdvice(p: Progress, level: number): 'up' | 'down' | null {
  const recent = p.games.slice(-3);
  if (recent.length < 3 || recent.some((g) => g.level !== level)) return null;
  if (level < 4 && recent.every((g) => g.result === 'win')) return 'up';
  if (level > 0 && recent.every((g) => g.result === 'loss')) return 'down';
  return null;
}

export { COURSES };
