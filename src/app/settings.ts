import type { ThinkTime } from '../core/elo';
import type { BadgeStyle } from '../ui/icons';
import type { PieceSet } from '../ui/pieces';

export type BoardTheme = 'green' | 'walnut' | 'slate';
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
  pieces: PieceSet;
  badges: BadgeStyle;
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
  theme: 'green',
  pieces: 'neo',
  badges: 'glossy',
  suggestFor: 'both',
  orientation: 'w',
  animation: true,
};

const KEY = 'chesscalc:settings:v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings> & { theme?: string };
      // Settings saved before piece sets existed hold the old default board; let the new look apply.
      if (!('pieces' in saved) || !['green', 'walnut', 'slate'].includes(saved.theme ?? '')) delete saved.theme;
      return { ...DEFAULTS, ...saved } as Settings;
    }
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
