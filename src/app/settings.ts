import type { ThinkTime } from '../core/elo';

export type BoardTheme = 'walnut' | 'moss' | 'slate';
export type ArrowMode = 'best' | 'lines' | 'off';
export type SuggestFor = 'both' | 'w' | 'b';

export interface Settings {
  elo: number;
  lines: number;
  think: ThinkTime;
  arrows: ArrowMode;
  grades: boolean;
  sound: boolean;
  theme: BoardTheme;
  suggestFor: SuggestFor;
  orientation: 'w' | 'b';
  animation: boolean;
}

export const DEFAULTS: Settings = {
  elo: 3000,
  lines: 3,
  think: 'balanced',
  arrows: 'best',
  grades: true,
  sound: true,
  theme: 'walnut',
  suggestFor: 'both',
  orientation: 'w',
  animation: true,
};

const KEY = 'chesscalc:settings:v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
