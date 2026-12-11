/**
 * Interactive chessboard: drag-and-drop or click-to-move, animated moves,
 * arrows, square marks, promotion picker and grade badges. Scales to its
 * container, so it works full-page and in the small floating widget.
 */
import type { PieceSymbol, Square } from 'chess.js';
import { pieceUrl, type PieceCode } from './pieces';

export type Orientation = 'w' | 'b';

export interface Arrow {
  from: Square;
  to: Square;
  color: string;
  opacity?: number;
  /** Stroke width in board units (a square is 100). */
  width?: number;
  dashed?: boolean;
}

export interface Mark {
  square: Square;
  color: string;
}

export interface BoardOptions {
  orientation?: Orientation;
  /** Show the files right to left (h…a for White), so the king and queen look swapped. */
  mirrored?: boolean;
  /** Legal destinations for the piece on `from`, or null when it cannot move now. */
  dests: (from: Square) => Square[] | null;
  onMove: (from: Square, to: Square, promotion?: PieceSymbol) => void;
  /** Called when a square is clicked with no move happening (used by the editor). */
  onSquareTap?: (sq: Square) => boolean;
  /** Free placement: any piece goes anywhere; dropping off the board removes it. */
  onFreeMove?: (from: Square, to: Square | null) => void;
}

const FILES = 'abcdefgh';
const isLight = (sq: string) => (sq.charCodeAt(0) - 97 + (sq.charCodeAt(1) - 49)) % 2 === 1;
const USER_COLORS = { default: '#3f9b4f', shift: '#d0453b', alt: '#3d7bd9', ctrl: '#e9a23b' };

/** The pens for drawing your own arrows and circles. */
export const PEN_COLORS: { id: string; color: string; label: string }[] = [
  { id: 'green', color: USER_COLORS.default, label: 'Green' },
  { id: 'red', color: USER_COLORS.shift, label: 'Red' },
  { id: 'blue', color: USER_COLORS.alt, label: 'Blue' },
  { id: 'orange', color: USER_COLORS.ctrl, label: 'Orange' },
];

/** King-danger drawings: the checkmate move, pieces aiming at a king, your own attack, your own mate square. */
export const DANGER_COLORS = {
  mate: '#e5484d',
  aim: '#f28c38',
  chance: '#2fb380',
  gold: '#f4c531',
};

/** A square tinted by the app, e.g. the squares around a king in danger. */
export interface Tint {
  square: Square;
  color: string;
  opacity?: number;
}

function parseBoard(fen: string): Map<Square, PieceCode> {
  const out = new Map<Square, PieceCode>();
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        f += +ch;
        continue;
      }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      out.set(`${FILES[f]}${8 - i}` as Square, `${color}${ch.toLowerCase()}` as PieceCode);
      f++;
    }
  });
  return out;
}

interface PieceEl {
  el: HTMLDivElement;
  code: PieceCode;
}

interface Drag {
  /** The pointer (mouse, finger or pen) holding the piece; other pointers are ignored. */
  pointerId: number;
  from: Square;
  el: HTMLDivElement;
  x0: number;
  y0: number;
  started: boolean;
  wasSelected: boolean;
}

/** A five-pointed star centred on (cx, cy). */
function starPath(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)} ${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `M${pts.join('L')}Z`;
}

export class Board {
  readonly el: HTMLDivElement;
  private squaresEl: HTMLDivElement;
  private piecesEl: HTMLDivElement;
  private svg: SVGSVGElement;
  private tintsEl: SVGSVGElement;
  private badgeEl: HTMLDivElement;
  private promoEl: HTMLDivElement;
  private coordsEl: HTMLDivElement;
  private cells = new Map<Square, HTMLDivElement>();
  private pieces = new Map<Square, PieceEl>();
  private orientation: Orientation;
  private mirrored: boolean;
  private selected: Square | null = null;
  private drag: Drag | null = null;
  /** An arrow being drawn: with the right button, or with any press in draw mode. */
  private sketch: { pointerId: number; from: Square; to: Square | null; color: string } | null = null;
  /** Draw mode: left-button and touch presses draw arrows instead of moving pieces. */
  private drawMode = false;
  private penColor = USER_COLORS.default;
  /** Told how many arrows and circles the user has drawn, whenever that changes. */
  onDrawingsChange: ((count: number) => void) | null = null;
  private tints: Tint[] = [];
  private lastMove: [Square, Square] | null = null;
  private check: Square | null = null;
  private engineArrows: Arrow[] = [];
  private userArrows: Arrow[] = [];
  private userMarks: Mark[] = [];
  private engineMarks: Mark[] = [];
  /** Stars to collect (lessons). */
  private targets: Square[] = [];
  /** Badges on squares, by slot: 'grade' for the last move, 'result-w' / 'result-b' for the kings. */
  private badges = new Map<string, { square: Square; html: string }>();
  private noAnim: HTMLDivElement | null = null;
  private fen = '8/8/8/8/8/8/8/8 w - - 0 1';
  animationMs = 200;
  /** Position-editor mode: pieces move freely and promotion is skipped. */
  freeMode = false;

  constructor(
    parent: HTMLElement,
    private opts: BoardOptions,
  ) {
    this.orientation = opts.orientation ?? 'w';
    this.mirrored = opts.mirrored ?? false;
    this.el = document.createElement('div');
    this.el.className = 'cb';
    this.el.innerHTML = `<div class="cb-squares"></div><svg class="cb-tints" viewBox="0 0 800 800" aria-hidden="true"></svg><div class="cb-coords" aria-hidden="true"></div><div class="cb-pieces"></div><svg class="cb-arrows" viewBox="0 0 800 800" aria-hidden="true"></svg><div class="cb-badges"></div><div class="cb-promo" hidden></div>`;
    this.squaresEl = this.el.querySelector('.cb-squares')!;
    this.coordsEl = this.el.querySelector('.cb-coords')!;
    this.piecesEl = this.el.querySelector('.cb-pieces')!;
    this.svg = this.el.querySelector('.cb-arrows')!;
    this.tintsEl = this.el.querySelector('.cb-tints')!;
    this.badgeEl = this.el.querySelector('.cb-badges')!;
    this.promoEl = this.el.querySelector('.cb-promo')!;
    for (let i = 0; i < 64; i++) {
      const cell = document.createElement('div');
      cell.className = 'cb-sq';
      this.squaresEl.appendChild(cell);
    }
    this.layoutSquares();
    parent.appendChild(this.el);
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.el.addEventListener('lostpointercapture', this.onLostCapture);
    window.addEventListener('pointermove', this.onMoveEvt);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    // A release we never see (another window took the focus) must not leave a piece stuck.
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /* ---------- geometry ---------- */

  private xy(sq: Square): [number, number] {
    const f = sq.charCodeAt(0) - 97;
    const r = sq.charCodeAt(1) - 49;
    const [x, y] = this.orientation === 'w' ? [f, 7 - r] : [7 - f, r];
    return [this.mirrored ? 7 - x : x, y];
  }

  private sqAt(x: number, y: number): Square | null {
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    if (this.mirrored) x = 7 - x;
    const f = this.orientation === 'w' ? x : 7 - x;
    const r = this.orientation === 'w' ? 7 - y : y;
    return `${FILES[f]}${r + 1}` as Square;
  }

  /** The square under a screen point, or null when it is off the board. */
  squareFromPoint(clientX: number, clientY: number): Square | null {
    const rect = this.el.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    return this.sqAt(x, y);
  }

  private place(el: HTMLElement, sq: Square) {
    const [x, y] = this.xy(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  private layoutSquares() {
    this.cells.clear();
    const kids = this.squaresEl.children;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const sq = this.sqAt(x, y)!;
        const cell = kids[y * 8 + x] as HTMLDivElement;
        const light = isLight(sq);
        cell.className = `cb-sq ${light ? 'light' : 'dark'}`;
        cell.dataset.sq = sq;
        this.cells.set(sq, cell);
      }
    }
    // Coordinates: files along the bottom edge, ranks along the left edge.
    let html = '';
    for (let x = 0; x < 8; x++) {
      const sq = this.sqAt(x, 7)!;
      const light = isLight(sq);
      html += `<span class="cb-file ${light ? 'on-light' : 'on-dark'}" style="left:${x * 12.5}%">${sq[0]}</span>`;
    }
    for (let y = 0; y < 8; y++) {
      const sq = this.sqAt(0, y)!;
      const light = isLight(sq);
      html += `<span class="cb-rank ${light ? 'on-light' : 'on-dark'}" style="top:${y * 12.5}%">${sq[1]}</span>`;
    }
    this.coordsEl.innerHTML = html;
    this.refreshHighlights();
  }

  /* ---------- public API ---------- */

  getOrientation(): Orientation {
    return this.orientation;
  }

  setOrientation(o: Orientation) {
    if (o === this.orientation) return;
    this.orientation = o;
    this.relayout();
  }

  isMirrored(): boolean {
    return this.mirrored;
  }

  /** Mirrored shows the files right to left, so the king and queen trade places on screen. */
  setMirrored(m: boolean) {
    if (m === this.mirrored) return;
    this.mirrored = m;
    this.relayout();
  }

  private relayout() {
    this.layoutSquares();
    for (const [sq, p] of this.pieces) {
      p.el.classList.add('no-anim');
      this.place(p.el, sq);
    }
    requestAnimationFrame(() => this.pieces.forEach((p) => p.el.classList.remove('no-anim')));
    this.drawArrows();
    this.drawTints();
    this.drawBadges();
  }

  flip() {
    this.setOrientation(this.orientation === 'w' ? 'b' : 'w');
  }

  setPosition(fen: string, o: { animate?: boolean; lastMove?: [Square, Square] | null; check?: Square | null } = {}) {
    this.fen = fen;
    // The position changed under a piece being dragged: let go of it.
    if (this.drag) this.endDrag();
    const next = parseBoard(fen);
    const animate = o.animate !== false && this.animationMs > 0;
    const keep = new Map<Square, PieceEl>();
    const stale: [Square, PieceEl][] = [];
    for (const [sq, p] of this.pieces) {
      if (next.get(sq) === p.code) {
        keep.set(sq, p);
        // Same piece, same square, but it may have been left where a drag dropped it
        // (a move the app turned down): put it back on its square.
        if (p.el.classList.contains('dragging') || p.el === this.noAnim) {
          if (p.el === this.noAnim && !animate) p.el.classList.add('no-anim');
          p.el.classList.remove('dragging');
        }
        this.place(p.el, sq);
      } else stale.push([sq, p]);
    }
    const dist = (a: Square, b: Square) => {
      const [ax, ay] = this.xy(a);
      const [bx, by] = this.xy(b);
      return Math.hypot(ax - bx, ay - by);
    };
    for (const [sq, code] of next) {
      if (keep.has(sq)) continue;
      let bestI = -1;
      let bestD = Infinity;
      stale.forEach(([s, p], i) => {
        if (p.code !== code) return;
        const d = dist(s, sq);
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      });
      if (bestI >= 0) {
        const [, p] = stale.splice(bestI, 1)[0];
        if (!animate || p.el === this.noAnim) p.el.classList.add('no-anim');
        p.el.classList.remove('dragging');
        this.place(p.el, sq);
        keep.set(sq, p);
      } else {
        const el = document.createElement('div');
        el.className = `cb-piece${animate ? ' appear' : ''}`;
        el.style.backgroundImage = pieceUrl(code);
        el.dataset.piece = code;
        this.place(el, sq);
        this.piecesEl.appendChild(el);
        keep.set(sq, { el, code });
      }
    }
    for (const [, p] of stale) {
      if (animate) {
        p.el.classList.add('vanish');
        window.setTimeout(() => p.el.remove(), this.animationMs);
      } else p.el.remove();
    }
    this.pieces = keep;
    this.noAnim = null;
    requestAnimationFrame(() => {
      for (const p of keep.values()) p.el.classList.remove('no-anim', 'appear');
    });
    this.lastMove = o.lastMove ?? null;
    this.check = o.check ?? null;
    this.selected = null;
    this.closePromo();
    this.refreshHighlights();
  }

  setEngineArrows(arrows: Arrow[]) {
    this.engineArrows = arrows;
    this.drawArrows();
  }

  /** Rings drawn by the app (e.g. a hint pointing at a piece). */
  setEngineMarks(marks: Mark[]) {
    this.engineMarks = marks;
    this.drawArrows();
  }

  /** Stars on squares, for the lessons' "collect the stars" exercises. */
  setTargets(squares: Square[]) {
    this.targets = squares;
    this.drawArrows();
  }

  clearUserDrawings() {
    if (!this.userArrows.length && !this.userMarks.length) return;
    this.userArrows = [];
    this.userMarks = [];
    this.drawArrows();
    this.onDrawingsChange?.(0);
  }

  /** How many arrows and circles the user has drawn. */
  drawingCount(): number {
    return this.userArrows.length + this.userMarks.length;
  }

  /** In draw mode a drag draws an arrow and a tap draws a circle; pieces don't move. */
  setDrawMode(on: boolean) {
    if (on === this.drawMode) return;
    this.drawMode = on;
    this.el.classList.toggle('drawing', on);
    if (this.drag) this.endDrag();
    this.cancelSketch();
    if (on && this.selected && !this.freeMode) {
      this.selected = null;
      this.refreshHighlights();
    }
  }

  isDrawMode(): boolean {
    return this.drawMode;
  }

  /** The color new arrows and circles get (Shift, Alt and Ctrl still pick red, blue and orange). */
  setPenColor(color: string) {
    this.penColor = color;
    this.el.style.setProperty('--pen-ring', color);
  }

  getPenColor(): string {
    return this.penColor;
  }

  /** Soft color washes on squares, under the pieces' arrows. */
  setTints(tints: Tint[]) {
    this.tints = tints;
    this.drawTints();
  }

  private drawTints() {
    let html = '';
    for (const t of this.tints) {
      const [x, y] = this.xy(t.square);
      html += `<rect x="${x * 100}" y="${y * 100}" width="100" height="100" fill="${t.color}" opacity="${t.opacity ?? 0.35}"/>`;
    }
    if (html === this.tintHtml) return;
    this.tintHtml = html;
    this.tintsEl.innerHTML = html;
  }
  private tintHtml = '';

  /** Shows (or with null, removes) the badge in one slot. Unchanged badges keep their element, so they don't pop again. */
  setBadge(square: Square | null, html = '', slot = 'grade') {
    const prev = this.badges.get(slot);
    if (!square) {
      if (!prev) return;
      this.badges.delete(slot);
    } else {
      if (prev && prev.square === square && prev.html === html) return;
      this.badges.set(slot, { square, html });
    }
    this.drawBadges();
  }

  /** Clears the current selection (e.g. when it becomes the other side's turn). */
  deselect() {
    this.selected = null;
    this.refreshHighlights();
  }

  /** Highlights one square as picked up (used by the board editor). */
  select(sq: Square | null) {
    this.selected = sq;
    this.refreshHighlights();
  }

  /* ---------- highlights ---------- */

  private refreshHighlights() {
    const dests = this.selected ? (this.opts.dests(this.selected) ?? []) : [];
    const destSet = new Set(dests);
    for (const [sq, cell] of this.cells) {
      cell.classList.toggle('last', !!this.lastMove && (this.lastMove[0] === sq || this.lastMove[1] === sq));
      cell.classList.toggle('selected', this.selected === sq);
      cell.classList.toggle('check', this.check === sq);
      const isDest = destSet.has(sq);
      cell.classList.toggle('dest', isDest && !this.pieces.has(sq));
      cell.classList.toggle('dest-capture', isDest && this.pieces.has(sq));
    }
  }

  private setHover(sq: Square | null) {
    for (const [s, cell] of this.cells) cell.classList.toggle('hover', s === sq);
  }

  /* ---------- arrows ---------- */

  /**
   * One arrow: a round-tailed shaft and a swept head, with a soft dark rim so
   * it reads on light and dark squares. Knight moves bend into an L.
   */
  private arrowSvg(a: Arrow, fresh: boolean): string {
    const [fx, fy] = this.xy(a.from);
    const [tx, ty] = this.xy(a.to);
    const w = a.width ?? 15;
    const x1 = fx * 100 + 50;
    const y1 = fy * 100 + 50;
    const x2 = tx * 100 + 50;
    const y2 = ty * 100 + 50;
    const dx = Math.abs(tx - fx);
    const dy = Math.abs(ty - fy);
    const knight = (dx === 1 && dy === 2) || (dx === 2 && dy === 1);
    const pts: [number, number][] = knight ? [[x1, y1], dy > dx ? [x1, y2] : [x2, y1], [x2, y2]] : [[x1, y1], [x2, y2]];
    const [px, py] = pts[pts.length - 2];
    const ang = Math.atan2(y2 - py, x2 - px);
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const headLen = w * 2.4;
    const headHalf = w * 1.6;
    const notch = w * 0.6;
    const tipX = x2 - cos * 10;
    const tipY = y2 - sin * 10;
    const baseX = tipX - cos * headLen;
    const baseY = tipY - sin * headLen;
    const nX = baseX + cos * notch;
    const nY = baseY + sin * notch;
    const f = (n: number) => n.toFixed(1);
    const head = [
      [tipX, tipY],
      [baseX - sin * headHalf, baseY + cos * headHalf],
      [nX, nY],
      [baseX + sin * headHalf, baseY - cos * headHalf],
    ]
      .map(([x, y]) => `${f(x)},${f(y)}`)
      .join(' ');
    const shaft = [...pts.slice(0, -1), [nX + cos, nY + sin]].map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join(' ');
    const dash = a.dashed ? ` stroke-dasharray="${f(w * 1.1)} ${f(w * 1.3)}"` : '';
    const rim = 'rgba(0,0,0,.3)';
    return (
      `<g opacity="${a.opacity ?? 0.9}"><g${fresh ? ` class="arw-new" style="transform-origin:${x1}px ${y1}px"` : ''}>` +
      `<path d="${shaft}" fill="none" stroke="${rim}" stroke-width="${w + 5}" stroke-linecap="round" stroke-linejoin="round"${dash}/>` +
      `<polygon points="${head}" fill="${rim}" stroke="${rim}" stroke-width="5" stroke-linejoin="round"/>` +
      `<path d="${shaft}" fill="none" stroke="${a.color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${dash}/>` +
      `<polygon points="${head}" fill="${a.color}" stroke="${a.color}" stroke-width="1.5" stroke-linejoin="round"/>` +
      `</g></g>`
    );
  }

  private shownArrows = new Set<string>();
  private arrowHtml = '';

  private drawArrows() {
    let html = '';
    for (const t of this.targets) {
      const [x, y] = this.xy(t);
      // On an empty square the star fills it; on a piece to capture it sits in the corner.
      const full = !this.pieces.has(t);
      const cx = x * 100 + (full ? 50 : 24);
      const cy = y * 100 + (full ? 50 : 24);
      html += `<path class="cb-star${full ? '' : ' small'}" d="${starPath(cx, cy, full ? 30 : 19)}"/>`;
    }
    const sk = this.sketch;
    const previewMark = sk && sk.to === sk.from ? { square: sk.from, color: sk.color } : null;
    for (const m of [...this.engineMarks, ...this.userMarks, ...(previewMark ? [previewMark] : [])]) {
      const [x, y] = this.xy(m.square);
      const op = m === previewMark ? '.5' : '.85';
      html += `<circle cx="${x * 100 + 50}" cy="${y * 100 + 50}" r="44" fill="none" stroke="${m.color}" stroke-width="7" opacity="${op}"/>`;
    }
    // Weaker arrows first so the strongest sits on top. New arrows grow out of their piece.
    const all = [...[...this.engineArrows].reverse(), ...this.userArrows];
    const keys = new Set<string>();
    for (const a of all) {
      const key = `${a.from}${a.to}${a.color}${this.orientation}${this.mirrored ? 'm' : ''}`;
      keys.add(key);
      html += this.arrowSvg(a, !this.shownArrows.has(key));
    }
    // The arrow being drawn follows the pointer, a little see-through until it's let go.
    if (sk && sk.to && sk.to !== sk.from) html += this.arrowSvg({ from: sk.from, to: sk.to, color: sk.color, opacity: 0.55, width: 14 }, false);
    this.shownArrows = keys;
    // Same picture as before: leave the DOM alone so nothing flickers or replays.
    const plain = html.replace(/ class="arw-new" style="[^"]*"/g, '');
    if (plain === this.arrowHtml) return;
    this.arrowHtml = plain;
    this.svg.innerHTML = html;
  }

  private drawBadges() {
    const taken = new Set<Square>();
    for (const [slot, b] of this.badges) if (slot !== 'grade') taken.add(b.square);
    const live = new Set<string>();
    for (const [slot, b] of this.badges) {
      // A king's result badge wins over a grade badge on the same square.
      if (slot === 'grade' && taken.has(b.square)) continue;
      live.add(slot);
      let el = this.badgeEl.querySelector<HTMLDivElement>(`.cb-badge[data-slot="${slot}"]`);
      const key = `${b.square}|${b.html}`;
      if (!el || el.dataset.key !== key) {
        el?.remove();
        el = document.createElement('div');
        el.className = 'cb-badge';
        el.dataset.slot = slot;
        el.dataset.key = key;
        el.innerHTML = b.html;
        this.badgeEl.appendChild(el);
      }
      const [x, y] = this.xy(b.square);
      // Top-right corner of the square, kept inside the board.
      el.style.left = `${Math.min(x * 12.5 + 12.5 - 2.6, 100 - 5.4)}%`;
      el.style.top = `${Math.max(y * 12.5 - 2.4, 0.2)}%`;
    }
    for (const el of [...this.badgeEl.querySelectorAll<HTMLDivElement>('.cb-badge')]) if (!live.has(el.dataset.slot!)) el.remove();
  }

  /* ---------- promotion ---------- */

  private promoResolve: ((p: PieceSymbol | null) => void) | null = null;

  private askPromotion(to: Square, color: 'w' | 'b'): Promise<PieceSymbol | null> {
    return new Promise((resolve) => {
      this.promoResolve = resolve;
      const [x, y] = this.xy(to);
      const down = y === 0;
      const choices: PieceSymbol[] = ['q', 'n', 'r', 'b'];
      this.promoEl.innerHTML = choices
        .map((p, i) => {
          const top = (down ? y + i : y - i) * 12.5;
          return `<button class="cb-promo-choice" data-p="${p}" style="left:${x * 12.5}%;top:${top}%;background-image:${pieceUrl(`${color}${p}` as PieceCode)}" aria-label="Promote to ${{ q: 'queen', n: 'knight', r: 'rook', b: 'bishop' }[p as 'q']}"></button>`;
        })
        .join('');
      this.promoEl.hidden = false;
    });
  }

  private closePromo(choice: PieceSymbol | null = null) {
    if (this.promoEl.hidden) return;
    this.promoEl.hidden = true;
    this.promoEl.innerHTML = '';
    const r = this.promoResolve;
    this.promoResolve = null;
    r?.(choice);
  }

  /* ---------- moving ---------- */

  private async tryMove(from: Square, to: Square, dropped: HTMLDivElement | null) {
    const p = this.pieces.get(from);
    if (!p) return;
    const lastRank = (p.code === 'wp' && to[1] === '8') || (p.code === 'bp' && to[1] === '1');
    if (lastRank && !this.freeMode) {
      if (dropped) {
        dropped.classList.remove('dragging');
        dropped.classList.add('no-anim');
        this.place(dropped, to);
      }
      const choice = await this.askPromotion(to, p.code[0] as 'w' | 'b');
      if (!choice) {
        // Cancelled: put the pawn back.
        if (dropped) {
          dropped.classList.remove('no-anim');
          this.place(dropped, from);
        }
        this.selected = null;
        this.refreshHighlights();
        return;
      }
      this.noAnim = dropped;
      try {
        this.opts.onMove(from, to, choice);
      } finally {
        this.resync();
      }
      return;
    }
    this.noAnim = dropped;
    this.selected = null;
    try {
      if (this.freeMode) this.opts.onFreeMove?.(from, to);
      else this.opts.onMove(from, to);
    } finally {
      this.resync();
      this.refreshHighlights();
    }
  }

  /** Every piece on its square, none left mid-drag: whatever the app did (or didn't do) with a move. */
  private resync() {
    for (const [sq, p] of this.pieces) {
      if (p.el.classList.contains('dragging')) p.el.classList.remove('dragging');
      this.place(p.el, sq);
    }
    // A piece the position no longer has (captured while held) must not linger.
    for (const el of this.piecesEl.querySelectorAll<HTMLDivElement>('.cb-piece.dragging')) el.remove();
  }

  /** Stops a drag: the piece goes back to its square, and the pointer is let go. */
  private endDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.setHover(null);
    try {
      if (this.el.hasPointerCapture?.(d.pointerId)) this.el.releasePointerCapture(d.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    this.resync();
  }

  private onDown = (e: PointerEvent) => {
    if (!this.promoEl.hidden) {
      const t = (e.target as HTMLElement).closest('.cb-promo-choice') as HTMLElement | null;
      this.closePromo(t ? (t.dataset.p as PieceSymbol) : null);
      e.preventDefault();
      return;
    }
    const sq = this.squareFromPoint(e.clientX, e.clientY);
    if (!sq) return;
    // A second press while drawing (another finger): drop the arrow in progress.
    if (this.sketch) {
      this.cancelSketch();
      return;
    }
    if (e.button === 2 || (e.button === 0 && this.drawMode)) {
      e.preventDefault();
      if (this.drag) this.endDrag();
      this.sketch = { pointerId: e.pointerId, from: sq, to: sq, color: this.colorFor(e) };
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        /* the window listeners still see the release */
      }
      this.drawArrows();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    if (this.drag) {
      const other = this.drag.pointerId !== e.pointerId;
      // A second finger while one is holding a piece: put the piece back and ignore both.
      // The same pointer again means its release got lost: start over from this press.
      this.endDrag();
      if (other) return;
    }
    if (this.selected && this.selected !== sq) {
      const dests = this.opts.dests(this.selected) ?? [];
      if (dests.includes(sq)) {
        void this.tryMove(this.selected, sq, null);
        return;
      }
    }
    const piece = this.pieces.get(sq);
    const movable = piece && (this.freeMode || this.opts.dests(sq) !== null);
    if (piece && movable) {
      const wasSelected = this.selected === sq;
      // The editor keeps its own selection (see select()).
      if (!this.freeMode) {
        this.selected = sq;
        this.refreshHighlights();
      }
      this.drag = { pointerId: e.pointerId, from: sq, el: piece.el, x0: e.clientX, y0: e.clientY, started: false, wasSelected };
      // Keep getting this pointer's moves and release even outside the board (or this frame).
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        /* not supported: the window listeners still see most releases */
      }
      return;
    }
    if (!this.freeMode) {
      this.selected = null;
      this.refreshHighlights();
    }
    this.opts.onSquareTap?.(sq);
  };

  private onMoveEvt = (e: PointerEvent) => {
    const sk = this.sketch;
    if (sk && e.pointerId === sk.pointerId) {
      // The button came up somewhere we didn't hear about.
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        this.cancelSketch();
        return;
      }
      const to = this.squareFromPoint(e.clientX, e.clientY);
      if (to !== sk.to) {
        sk.to = to;
        this.drawArrows();
      }
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    // The mouse button is up but we never got the release (it happened elsewhere): let go.
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      this.endDrag();
      return;
    }
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
      d.started = true;
      d.el.classList.add('dragging');
    }
    const rect = this.el.getBoundingClientRect();
    const size = rect.width / 8;
    const x = e.clientX - rect.left - size / 2;
    const y = e.clientY - rect.top - size / 2;
    d.el.style.transform = `translate(${x}px, ${y}px)`;
    this.setHover(this.squareFromPoint(e.clientX, e.clientY));
  };

  private onUp = (e: PointerEvent) => {
    const sk = this.sketch;
    if (sk && e.pointerId === sk.pointerId) {
      this.sketch = null;
      try {
        if (this.el.hasPointerCapture?.(sk.pointerId)) this.el.releasePointerCapture(sk.pointerId);
      } catch {
        /* already released */
      }
      const end = this.squareFromPoint(e.clientX, e.clientY);
      if (end) this.toggleDrawing(sk.from, end, sk.color);
      this.drawArrows();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.drag = null;
    this.setHover(null);
    try {
      if (this.el.hasPointerCapture?.(d.pointerId)) this.el.releasePointerCapture(d.pointerId);
    } catch {
      /* already released */
    }
    const target = this.squareFromPoint(e.clientX, e.clientY);
    if (!d.started) {
      // In the editor a click on a piece is a tap (place, erase or pick up).
      if (this.freeMode) {
        this.opts.onSquareTap?.(d.from);
        return;
      }
      // A plain click on an already-selected piece deselects it.
      if (d.wasSelected) {
        this.selected = null;
        this.refreshHighlights();
      }
      return;
    }
    if (this.freeMode) {
      if (target !== d.from) {
        this.noAnim = d.el;
        this.selected = null;
        try {
          this.opts.onFreeMove?.(d.from, target);
        } finally {
          this.resync();
        }
        return;
      }
    } else if (target && target !== d.from && (this.opts.dests(d.from) ?? []).includes(target)) {
      void this.tryMove(d.from, target, d.el);
      return;
    }
    // Snap back.
    d.el.classList.remove('dragging');
    this.place(d.el, d.from);
  };

  /** Shift draws red, Alt blue, Ctrl orange; otherwise the chosen pen. */
  private colorFor(e: PointerEvent): string {
    if (e.shiftKey) return USER_COLORS.shift;
    if (e.altKey) return USER_COLORS.alt;
    if (e.ctrlKey || e.metaKey) return USER_COLORS.ctrl;
    return this.penColor;
  }

  /** Adds an arrow (or a circle when start and end match); drawing the same one again removes it. */
  private toggleDrawing(start: Square, end: Square, color: string) {
    if (end === start) {
      const i = this.userMarks.findIndex((m) => m.square === end);
      if (i >= 0 && this.userMarks[i].color === color) this.userMarks.splice(i, 1);
      else if (i >= 0) this.userMarks[i].color = color;
      else this.userMarks.push({ square: end, color });
    } else {
      const i = this.userArrows.findIndex((a) => a.from === start && a.to === end);
      if (i >= 0 && this.userArrows[i].color === color) this.userArrows.splice(i, 1);
      else if (i >= 0) this.userArrows[i].color = color;
      else this.userArrows.push({ from: start, to: end, color, opacity: 0.8, width: 14 });
    }
    this.onDrawingsChange?.(this.drawingCount());
  }

  private cancelSketch() {
    const sk = this.sketch;
    if (!sk) return;
    this.sketch = null;
    try {
      if (this.el.hasPointerCapture?.(sk.pointerId)) this.el.releasePointerCapture(sk.pointerId);
    } catch {
      /* already released */
    }
    this.drawArrows();
  }

  private onCancel = (e: PointerEvent) => {
    if (this.sketch && e.pointerId === this.sketch.pointerId) {
      this.cancelSketch();
      return;
    }
    if (this.drag && e.pointerId !== this.drag.pointerId) return;
    this.endDrag();
  };

  /** Capture ended while still holding a piece (the browser took the pointer away). */
  private onLostCapture = (e: PointerEvent) => {
    if (this.drag?.pointerId === e.pointerId) this.endDrag();
    // A normal release clears the sketch first, so one still here was really lost.
    if (this.sketch?.pointerId === e.pointerId) this.cancelSketch();
  };

  private onBlur = () => {
    this.cancelSketch();
    this.endDrag();
  };

  private onVisibility = () => {
    if (document.hidden) this.onBlur();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.drag) this.endDrag();
  };

  currentFen(): string {
    return this.fen;
  }

  destroy() {
    window.removeEventListener('pointermove', this.onMoveEvt);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.el.remove();
  }
}
