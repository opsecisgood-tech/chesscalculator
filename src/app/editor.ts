/**
 * Board editor. Pieces live in two trays, one above and one below the board:
 * drag one onto a square, or tap it and then tap squares. Pieces on the board
 * can be dragged around, dragged off to remove them, or tapped to pick them up
 * and tapped again somewhere else. A bin removes whatever you tap.
 */
import { Chess, validateFen, type Square } from 'chess.js';
import { START_FEN } from '../core/chessutil';
import type { Board } from '../ui/board';
import { pieceUrl, type PieceCode } from '../ui/pieces';

type Tool = PieceCode | 'trash' | null;

const KINDS = ['k', 'q', 'r', 'b', 'n', 'p'] as const;
const NAMES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

/** Positions to start from. Openings are built from their moves so they are always legal. */
const PRESETS: { group: string; items: { id: string; label: string; fen?: string; moves?: string }[] }[] = [
  {
    group: 'Basics',
    items: [
      { id: 'start', label: 'Starting position', fen: START_FEN },
      { id: 'kings', label: 'Just the two kings', fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1' },
    ],
  },
  {
    group: 'Openings',
    items: [
      { id: 'italian', label: 'Italian Game', moves: 'e4 e5 Nf3 Nc6 Bc4' },
      { id: 'sicilian', label: 'Sicilian Defense', moves: 'e4 c5' },
      { id: 'french', label: 'French Defense', moves: 'e4 e6 d4 d5' },
      { id: 'qgd', label: "Queen's Gambit", moves: 'd4 d5 c4' },
      { id: 'london', label: 'London System', moves: 'd4 d5 Bf4 Nf6 e3' },
      { id: 'caro', label: 'Caro-Kann Defense', moves: 'e4 c6 d4 d5' },
    ],
  },
  {
    group: 'Endgames',
    items: [
      { id: 'kp', label: 'King and pawn vs king', fen: '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1' },
      { id: 'kq', label: 'Checkmate with a queen', fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1' },
      { id: 'kr', label: 'Checkmate with a rook', fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1' },
      { id: 'lucena', label: 'Rook endgame (Lucena)', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1' },
    ],
  },
];

/** The FEN of a preset. */
export function presetFen(id: string): string | null {
  for (const g of PRESETS) {
    const p = g.items.find((i) => i.id === id);
    if (!p) continue;
    if (p.fen) return p.fen;
    const chess = new Chess();
    for (const m of p.moves!.split(' ')) chess.move(m);
    return chess.fen();
  }
  return null;
}

/** Every preset id, for tests. */
export const PRESET_IDS = PRESETS.flatMap((g) => g.items.map((i) => i.id));

function parsePlacement(fen: string): Map<Square, PieceCode> {
  const out = new Map<Square, PieceCode>();
  fen
    .split(' ')[0]
    .split('/')
    .forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) {
          f += +ch;
          continue;
        }
        out.set(`${'abcdefgh'[f]}${8 - i}` as Square, `${ch === ch.toUpperCase() ? 'w' : 'b'}${ch.toLowerCase()}` as PieceCode);
        f++;
      }
    });
  return out;
}

export interface EditorTrays {
  top: HTMLElement;
  bottom: HTMLElement;
}

export class Editor {
  readonly el: HTMLElement;
  private placement: Map<Square, PieceCode>;
  private turn: 'w' | 'b';
  private castle = { K: true, Q: true, k: true, q: true };
  private tool: Tool = null;
  private picked: Square | null = null;
  private ghost: HTMLDivElement | null = null;
  private trayDrag: { code: PieceCode; x0: number; y0: number; moved: boolean; id: number } | null = null;

  constructor(
    private board: Board,
    private trays: EditorTrays,
    fen: string,
    private onDone: (fen: string) => void,
    private onCancel: () => void,
  ) {
    this.placement = parsePlacement(fen);
    this.turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const rights = fen.split(' ')[2] || '-';
    // Castling follows the pieces: it is allowed whenever king and rook are on their home squares.
    this.castle = { K: true, Q: true, k: true, q: true };
    if (rights !== '-' && rights !== 'KQkq') {
      this.castle = { K: rights.includes('K'), Q: rights.includes('Q'), k: rights.includes('k'), q: rights.includes('q') };
    }

    this.el = document.createElement('section');
    this.el.className = 'card editor';
    this.el.innerHTML = `
      <div class="card-head"><h2>Edit board</h2></div>
      <ul class="ed-help">
        <li><strong>Add:</strong> drag a piece from above or below the board, or tap it and then tap squares.</li>
        <li><strong>Move:</strong> drag pieces around, or tap one and then tap where it goes.</li>
        <li><strong>Remove:</strong> drag a piece off the board, or pick the bin and tap pieces.</li>
      </ul>
      <div class="ed-row">
        <span class="ed-label">Who moves next?</span>
        <div class="seg" role="radiogroup" aria-label="Who moves next">
          <button type="button" role="radio" data-turn="w">White<span class="you-tag" hidden>(you)</span></button>
          <button type="button" role="radio" data-turn="b">Black<span class="you-tag" hidden>(you)</span></button>
        </div>
      </div>
      <label class="ed-row">
        <span class="ed-label">Start from</span>
        <select class="ed-preset">
          <option value="">Pick a position…</option>
          ${PRESETS.map((g) => `<optgroup label="${g.group}">${g.items.map((i) => `<option value="${i.id}">${i.label}</option>`).join('')}</optgroup>`).join('')}
        </select>
      </label>
      <details class="ed-more">
        <summary>Castling</summary>
        <p class="fine">Castling is only possible while the king and that rook are still on their starting squares. Untick a box if one of them has already moved.</p>
        <div class="ed-castle">
          <label><input type="checkbox" data-c="K"> White short (O-O)</label>
          <label><input type="checkbox" data-c="Q"> White long (O-O-O)</label>
          <label><input type="checkbox" data-c="k"> Black short (O-O)</label>
          <label><input type="checkbox" data-c="q"> Black long (O-O-O)</label>
        </div>
      </details>
      <div class="ed-actions">
        <button type="button" data-ed="clear">Clear board</button>
        <span class="fine">Press <strong>Done</strong> above the board when you're finished.</span>
      </div>`;

    this.el.querySelectorAll<HTMLButtonElement>('[data-turn]').forEach((b) =>
      b.addEventListener('click', () => {
        this.turn = b.dataset.turn as 'w' | 'b';
        this.syncControls();
        this.sync();
      }),
    );
    this.el.querySelectorAll<HTMLInputElement>('input[data-c]').forEach((c) => {
      c.addEventListener('change', () => {
        this.castle[c.dataset.c as keyof Editor['castle']] = c.checked;
        this.sync();
      });
    });
    const preset = this.el.querySelector<HTMLSelectElement>('.ed-preset')!;
    preset.addEventListener('change', () => {
      const f = presetFen(preset.value);
      if (f) this.load(f);
    });
    this.el.querySelector('[data-ed="clear"]')!.addEventListener('click', () => this.load('4k3/8/8/8/8/8/8/4K3 w - - 0 1'));

    this.renderTrays();
    window.addEventListener('pointermove', this.onTrayMove);
    window.addEventListener('pointerup', this.onTrayUp);
    window.addEventListener('pointercancel', this.onTrayCancel);
    window.addEventListener('blur', this.dropTrayDrag);
    this.syncControls();
    this.sync();
  }

  destroy() {
    window.removeEventListener('pointermove', this.onTrayMove);
    window.removeEventListener('pointerup', this.onTrayUp);
    window.removeEventListener('pointercancel', this.onTrayCancel);
    window.removeEventListener('blur', this.dropTrayDrag);
    this.ghost?.remove();
    this.trays.top.innerHTML = '';
    this.trays.bottom.innerHTML = '';
    this.board.select(null);
  }

  /** The trays: the color at the bottom of the board gets the lower tray, with the bin. */
  renderTrays() {
    const bottom = this.board.getOrientation();
    const top = bottom === 'w' ? 'b' : 'w';
    const tray = (color: 'w' | 'b', bin: boolean) =>
      KINDS.map((k) => {
        const code = `${color}${k}` as PieceCode;
        const name = `${color === 'w' ? 'White' : 'Black'} ${NAMES[k]}`;
        return `<button type="button" class="spare" data-code="${code}" aria-label="${name}" title="${name}"><span style="background-image:${pieceUrl(code)}"></span></button>`;
      }).join('') +
      (bin
        ? `<button type="button" class="spare bin" data-code="trash" aria-label="Bin: tap pieces to remove them" title="Bin: tap pieces to remove them"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7z"/></svg></button>`
        : '');
    this.trays.top.innerHTML = tray(top, false);
    this.trays.bottom.innerHTML = tray(bottom, true);
    for (const el of [this.trays.top, this.trays.bottom]) {
      el.querySelectorAll<HTMLButtonElement>('.spare').forEach((b) => b.addEventListener('pointerdown', this.onTrayDown));
    }
    this.markTool();
  }

  private load(fen: string) {
    this.placement = parsePlacement(fen);
    this.turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    this.castle = { K: true, Q: true, k: true, q: true };
    this.picked = null;
    this.syncControls();
    this.sync();
  }

  /** Marks which color you play in "Who moves next?". */
  setYou(side: 'w' | 'b') {
    this.el.querySelectorAll<HTMLElement>('[data-turn]').forEach((b) => {
      b.querySelector<HTMLElement>('.you-tag')!.hidden = b.dataset.turn !== side;
    });
  }

  private syncControls() {
    this.el.querySelectorAll<HTMLButtonElement>('[data-turn]').forEach((b) => {
      const on = b.dataset.turn === this.turn;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    this.el
      .querySelectorAll<HTMLInputElement>('input[data-c]')
      .forEach((c) => (c.checked = this.castle[c.dataset.c as keyof Editor['castle']]));
  }

  private setTool(t: Tool) {
    this.tool = this.tool === t ? null : t;
    this.picked = null;
    this.board.select(null);
    this.markTool();
  }

  private markTool() {
    for (const el of [this.trays.top, this.trays.bottom]) {
      el.querySelectorAll<HTMLButtonElement>('.spare').forEach((b) => {
        const on = b.dataset.code === this.tool;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }
    this.trays.top.closest('.app')?.classList.toggle('placing', this.tool !== null);
  }

  /* ---------- trays: tap to choose, drag to drop ---------- */

  private onTrayDown = (e: PointerEvent) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const code = btn.dataset.code!;
    if (e.button !== 0) return;
    if (code === 'trash') {
      this.setTool('trash');
      return;
    }
    e.preventDefault();
    // A drag whose release we never saw: clear it before starting a new one.
    if (this.trayDrag) {
      const other = this.trayDrag.id !== e.pointerId;
      this.dropTrayDrag();
      if (other) return;
    }
    this.trayDrag = { code: code as PieceCode, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId };
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* the window listeners still see the release */
    }
  };

  private onTrayMove = (e: PointerEvent) => {
    const d = this.trayDrag;
    if (!d || e.pointerId !== d.id) return;
    // The mouse button was let go somewhere we didn't hear about.
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      this.dropTrayDrag();
      return;
    }
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
      d.moved = true;
      const size = this.board.el.getBoundingClientRect().width / 8;
      this.ghost = document.createElement('div');
      this.ghost.className = 'spare-ghost';
      this.ghost.style.cssText = `width:${size}px;height:${size}px;background-image:${pieceUrl(d.code)}`;
      document.body.appendChild(this.ghost);
    }
    const g = this.ghost!;
    const size = g.offsetWidth;
    g.style.transform = `translate(${e.clientX - size / 2}px, ${e.clientY - size / 2}px)`;
  };

  private onTrayUp = (e: PointerEvent) => {
    const d = this.trayDrag;
    if (!d || e.pointerId !== d.id) return;
    this.trayDrag = null;
    if (!d.moved) {
      this.setTool(d.code);
      return;
    }
    this.ghost?.remove();
    this.ghost = null;
    const sq = this.board.squareFromPoint(e.clientX, e.clientY);
    if (sq) {
      this.placement.set(sq, d.code);
      this.picked = null;
      this.sync();
    }
  };

  private onTrayCancel = (e: PointerEvent) => {
    if (this.trayDrag && e.pointerId !== this.trayDrag.id) return;
    this.dropTrayDrag();
  };

  /** Forgets a tray drag without placing anything. */
  private dropTrayDrag = () => {
    this.trayDrag = null;
    this.ghost?.remove();
    this.ghost = null;
  };

  /* ---------- board callbacks ---------- */

  dests(): Square[] {
    return [];
  }

  tap(sq: Square): boolean {
    const here = this.placement.get(sq);
    if (this.tool === 'trash') {
      this.placement.delete(sq);
    } else if (this.tool) {
      if (here === this.tool) this.placement.delete(sq);
      else this.placement.set(sq, this.tool);
    } else if (this.picked) {
      // Second tap: put the picked-up piece here (or drop it back where it was).
      const p = this.placement.get(this.picked);
      if (p && sq !== this.picked) {
        this.placement.delete(this.picked);
        this.placement.set(sq, p);
      }
      this.picked = null;
    } else if (here) {
      this.picked = sq;
      this.board.select(sq);
      return true;
    } else {
      return true;
    }
    this.sync();
    return true;
  }

  freeMove(from: Square, to: Square | null) {
    const p = this.placement.get(from);
    if (!p) return;
    this.placement.delete(from);
    if (to) this.placement.set(to, p);
    this.picked = null;
    this.sync();
  }

  private castlingString(): string {
    const at = (sq: Square, p: PieceCode) => this.placement.get(sq) === p;
    let s = '';
    if (this.castle.K && at('e1', 'wk') && at('h1', 'wr')) s += 'K';
    if (this.castle.Q && at('e1', 'wk') && at('a1', 'wr')) s += 'Q';
    if (this.castle.k && at('e8', 'bk') && at('h8', 'br')) s += 'k';
    if (this.castle.q && at('e8', 'bk') && at('a8', 'br')) s += 'q';
    return s || '-';
  }

  fen(): string {
    const rows: string[] = [];
    for (let r = 8; r >= 1; r--) {
      let row = '';
      let empty = 0;
      for (const f of 'abcdefgh') {
        const p = this.placement.get(`${f}${r}` as Square);
        if (!p) {
          empty++;
          continue;
        }
        if (empty) row += empty;
        empty = 0;
        row += p[0] === 'w' ? p[1].toUpperCase() : p[1];
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return `${rows.join('/')} ${this.turn} ${this.castlingString()} - 0 1`;
  }

  /** Called after every change to the position. */
  onEdit: (() => void) | null = null;

  private sync() {
    this.onEdit?.();
    this.board.setPosition(this.fen(), { animate: false });
    this.board.select(this.picked);
  }

  /** Returns a reason the position cannot be analysed, or null if it is fine. */
  problem(): string | null {
    const pieces = [...this.placement.values()];
    const wk = pieces.filter((p) => p === 'wk').length;
    const bk = pieces.filter((p) => p === 'bk').length;
    if (wk !== 1 || bk !== 1) return 'Each side needs exactly one king.';
    for (const [sq, p] of this.placement) {
      if (p[1] === 'p' && (sq[1] === '1' || sq[1] === '8')) return `Pawns can't stand on the first or last row (${sq}).`;
    }
    if (pieces.filter((p) => p[0] === 'w').length > 16 || pieces.filter((p) => p[0] === 'b').length > 16)
      return 'A side can have at most 16 pieces.';
    const fen = this.fen();
    const v = validateFen(fen);
    if (!v.ok) return v.error ?? 'This position is not valid.';
    // The side that just moved must not be left in check (finish() fixes the easy case).
    if (this.inCheck(this.turn === 'w' ? 'b' : 'w')) return 'Both kings are in check. Move a piece so only one of them is.';
    return null;
  }

  private inCheck(turn: 'w' | 'b'): boolean {
    try {
      return new Chess(this.fen().replace(/ [wb] /, ` ${turn} `)).inCheck();
    } catch {
      return false;
    }
  }

  /** If only the side that isn't moving is in check, it has to be their move: switch it for them. */
  private fixTurn() {
    const other = this.turn === 'w' ? 'b' : 'w';
    if (this.inCheck(other) && !this.inCheck(this.turn)) {
      this.turn = other;
      this.syncControls();
    }
  }

  /** Applies the position, or returns why it can't be used yet. */
  finish(): string | null {
    this.fixTurn();
    const p = this.problem();
    if (p) return p;
    this.onDone(this.fen());
    return null;
  }

  cancel() {
    this.onCancel();
  }
}
