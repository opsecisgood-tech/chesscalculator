/**
 * Move-grade badges and game-result badges.
 *
 * "Glossy" badges are the PNGs in src/assets/badges (chess.com artwork supplied
 * by the project owner, not covered by this project's GPL license). "Flat"
 * badges are drawn here as small SVGs and are free to reuse.
 */
import type { Grade } from '../core/classify';
import type { ResultKind } from '../core/result';

export type BadgeStyle = 'glossy' | 'flat';

export const GRADE_COLOR: Record<Grade, string> = {
  brilliant: '#18a5a7',
  great: '#4f86c6',
  best: '#7aab3c',
  excellent: '#5e9a4f',
  good: '#8d9c7c',
  book: '#a8865c',
  interesting: '#7f6cd0',
  inaccuracy: '#e3b03a',
  mistake: '#e7843b',
  blunder: '#cf3e3a',
  miss: '#b8506e',
  forced: '#7d8088',
};

const BADGE_PNG = import.meta.glob<string>('../assets/badges/*.png', { eager: true, import: 'default' });
const RESULT_PNG = import.meta.glob<string>('../assets/results/*.png', { eager: true, import: 'default' });

let badgeStyle: BadgeStyle = 'glossy';

export function setBadgeStyle(style: BadgeStyle) {
  badgeStyle = style;
}

const W = 'fill="#fff"';

function text(t: string, size = 11.5, dx = 0): string {
  return `<text x="${12 + dx}" y="12.2" ${W} font-family="'Atkinson Hyperlegible Next', system-ui, sans-serif" font-weight="700" font-size="${size}" text-anchor="middle" dominant-baseline="central" letter-spacing="-0.6">${t}</text>`;
}

const GLYPH: Record<Grade, string> = {
  brilliant: text('!!', 11.5, -0.3),
  great: text('!', 13),
  best: `<path ${W} d="M12 5.2l2.05 4.3 4.7.6-3.45 3.25.88 4.65L12 15.75 7.82 18l.88-4.65L5.25 10.1l4.7-.6z"/>`,
  excellent: `<path ${W} d="M6.6 11.2h2.3v6.6H6.6zM10 17.8h5.4c.75 0 1.4-.5 1.6-1.22l1.12-4.05c.26-.95-.45-1.9-1.44-1.9h-3.1l.48-2.45c.18-.92-.52-1.78-1.46-1.78L10 11.1z"/>`,
  good: `<path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M7.2 12.4l3.1 3.1 6.5-6.7"/>`,
  book: `<path ${W} d="M5.4 7.6c2.1-.7 4.3-.5 6 .75v8.9c-1.7-1.2-3.9-1.45-6-.75zM18.6 7.6c-2.1-.7-4.3-.5-6 .75v8.9c1.7-1.2 3.9-1.45 6-.75z"/>`,
  interesting: text('!?', 11, -0.2),
  inaccuracy: text('?!', 11, -0.2),
  mistake: text('?', 13.5),
  blunder: text('??', 11.5, -0.3),
  miss: `<path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M8.3 8.3l7.4 7.4M15.7 8.3l-7.4 7.4"/>`,
  forced: `<rect x="7.6" y="7.6" width="8.8" height="8.8" rx="1" fill="none" stroke="#fff" stroke-width="2.2"/>`,
};

function img(src: string, size: number, cls: string): string {
  return `<img class="${cls}" src="${src}" width="${size}" height="${size}" alt="" draggable="false">`;
}

export function gradeIcon(grade: Grade, size = 24): string {
  const png = BADGE_PNG[`../assets/badges/${grade}.png`];
  if (badgeStyle === 'glossy' && png) return img(png, size, 'grade-icon');
  const c = GRADE_COLOR[grade];
  return `<svg class="grade-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12.6" r="11" fill="rgba(0,0,0,.28)"/><circle cx="12" cy="12" r="11" fill="${c}"/>${GLYPH[grade]}</svg>`;
}

const RESULT_FLAT: Record<ResultKind, [string, string]> = {
  winner: ['#7aab3c', `<path ${W} d="M5.6 9.2l3.3 2.5L12 6.6l3.1 5.1 3.3-2.5-1.2 7.6H6.8z"/>`],
  'checkmate-white': ['#cf3e3a', text('#', 13.5)],
  'checkmate-black': ['#cf3e3a', text('#', 13.5)],
  draw: ['#8b8987', text('½', 13)],
};

/** Badge for a king at the end of the game: crown for the winner, mate sign for the loser, ½ for a draw. */
export function resultIcon(kind: ResultKind, size = 24): string {
  const png = RESULT_PNG[`../assets/results/${kind}.png`];
  if (badgeStyle === 'glossy' && png) return img(png, size, 'result-icon');
  const [color, glyph] = RESULT_FLAT[kind];
  return `<svg class="result-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="${color}"/>${glyph}</svg>`;
}
