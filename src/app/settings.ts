import type { ThinkTime } from '../core/elo';
import type { BadgeStyle } from '../ui/icons';

export type BoardTheme = 'green' | 'walnut' | 'slate';
export type ArrowMode = 'best' | 'lines' | 'off';
export type Side = 'w' | 'b';
/** 'standard' is the usual board (chess.com); 'mirrored' shows the files h…a, so the king and queen trade places (Duolingo). */
export type BoardLayout = 'standard' | 'mirrored';
/** 'calc' helps with a game played elsewhere; 'coach' is a game against the built-in coach. */
export type AppMode = 'calc' | 'coach';

export interface Settings {
  elo: number;
  lines: number;
  think: ThinkTime;
  arrows: ArrowMode;
  grades: boolean;
  /** 0 (tough) … 100 (generous): how easily Brilliant, Great, Best and Book are given. */
  generosity: number;
  sound: boolean;
  theme: BoardTheme;
  badges: BadgeStyle;
  /** The side the user plays. Suggestions are for this side; the board shows it at the bottom. */
  side: Side;
  /** Also suggest a move when it's the opponent's turn. */
  showOpponent: boolean;
  orientation: Side;
  layout: BoardLayout;
  animation: boolean;
  mode: AppMode;
  /** Coach strength, 0 (brand new) … 4 (tough). */
  coachLevel: number;
  /** Stop the game after a big mistake so it can be taken back. */
  coachPause: boolean;
  /** Point out threats against you and chances you have. */
  coachWarn: boolean;
}

export const DEFAULTS: Settings = {
  elo: 3000,
  lines: 3,
  think: 'balanced',
  arrows: 'best',
  grades: true,
  generosity: 50,
  sound: true,
  theme: 'green',
  badges: 'glossy',
  side: 'w',
  showOpponent: false,
  orientation: 'w',
  layout: 'standard',
  animation: true,
  mode: 'calc',
  coachLevel: 1,
  coachPause: true,
  coachWarn: true,
};

const KEY = 'chesscalc:settings:v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings> & { theme?: string; pieces?: string; suggestFor?: string };
      // Settings saved before piece sets existed hold the old default board; let the new look apply.
      if (!('pieces' in saved) && !('side' in saved)) delete saved.theme;
      if (!['green', 'walnut', 'slate'].includes(saved.theme ?? '')) delete saved.theme;
      // "Suggest for White/Black only" became the side you play.
      if (!('side' in saved) && (saved.suggestFor === 'w' || saved.suggestFor === 'b')) saved.side = saved.suggestFor;
      delete saved.pieces;
      delete saved.suggestFor;
      const s = { ...DEFAULTS, ...saved } as Settings;
      if (s.layout !== 'mirrored') s.layout = 'standard';
      if (s.mode !== 'coach') s.mode = 'calc';
      s.coachLevel = Math.max(0, Math.min(4, Math.round(Number(s.coachLevel)) || 0));
      s.generosity = Math.max(0, Math.min(100, Number(s.generosity) || 0));
      return s;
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
