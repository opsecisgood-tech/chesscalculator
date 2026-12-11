import type { ThinkTime } from '../core/elo';
import type { BadgeStyle } from '../ui/icons';

export type BoardTheme = 'green' | 'walnut' | 'slate';
export type ArrowMode = 'best' | 'lines' | 'off';
export type Side = 'w' | 'b';
/** 'standard' is the usual board (chess.com); 'mirrored' shows the files h…a, so the king and queen trade places (Duolingo). */
export type BoardLayout = 'standard' | 'mirrored';
/** King-danger arrows: none, toward your own king, or toward both kings. */
export type DangerMode = 'off' | 'mine' | 'both';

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
  /** Coach strength, 0 (brand new) … 4 (tough). */
  coachLevel: number;
  /** Stop the game after a big mistake so it can be taken back. */
  coachPause: boolean;
  /** Point out threats against you and chances you have. */
  coachWarn: boolean;
  /** Arrows from enemy pieces toward your king, and checkmate threats. */
  danger: DangerMode;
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
  coachLevel: 1,
  coachPause: true,
  coachWarn: true,
  danger: 'mine',
};

const KEY = 'chesscalc:settings:v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings> & { theme?: string; pieces?: string; suggestFor?: string; mode?: string };
      // Settings saved before piece sets existed hold the old default board; let the new look apply.
      if (!('pieces' in saved) && !('side' in saved)) delete saved.theme;
      if (!['green', 'walnut', 'slate'].includes(saved.theme ?? '')) delete saved.theme;
      // "Suggest for White/Black only" became the side you play.
      if (!('side' in saved) && (saved.suggestFor === 'w' || saved.suggestFor === 'b')) saved.side = saved.suggestFor;
      delete saved.pieces;
      delete saved.suggestFor;
      // The calculator and the coach used to share a page with a mode switch; now each has its own page.
      delete saved.mode;
      const s = { ...DEFAULTS, ...saved } as Settings;
      if (s.layout !== 'mirrored') s.layout = 'standard';
      if (!['off', 'mine', 'both'].includes(s.danger)) s.danger = 'mine';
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
