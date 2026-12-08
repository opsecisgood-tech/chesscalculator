/** Position editor: place pieces freely, choose side to move and castling rights. */
import { Chess, validateFen, type Square } from 'chess.js';
import { START_FEN } from '../core/chessutil';
import type { Board } from '../ui/board';
import { pieceUrl, type PieceCode } from '../ui/pieces';

type Tool = 'hand' | 'erase' | PieceCode;

const PIECES: PieceCode[] = ['wk', 'wq', 'wr', 'wb', 'wn', 'wp', 'bk', 'bq', 'br', 'bb', 'bn', 'bp'];
const NAMES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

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

export class Editor {
  readonly el: HTMLElement;
  private placement: Map<Square, PieceCode>;
  private turn: 'w' | 'b';
  private castle = { K: true, Q: true, k: true, q: true };
  private tool: Tool = 'hand';
  private errorEl: HTMLElement;

  constructor(
    private board: Board,
    fen: string,
    private onDone: (fen: string) => void,
    private onCancel: () => void,
  ) {
    this.placement = parsePlacement(fen);
    this.turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const rights = fen.split(' ')[2] || '-';
    this.castle = { K: rights.includes('K'), Q: rights.includes('Q'), k: rights.includes('k'), q: rights.includes('q') };

    this.el = document.createElement('section');
    this.el.className = 'editor';
    this.el.innerHTML = `
      <h2>Set up a position</h2>
      <p class="hint">Choose a piece and tap squares to place it. Drag pieces to move them, or drag them off the board to remove them.</p>
      <div class="palette" role="radiogroup" aria-label="Piece to place">
        <button type="button" class="tool" data-tool="hand" aria-label="Move pieces" title="Move pieces"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 2l3 3h-2v4h4V7l3 3-3 3v-2h-4v4h2l-3 3-3-3h2v-4H7v2l-3-3 3-3v2h4V5H9z"/></svg></button>
        ${PIECES.map(
          (p) =>
            `<button type="button" class="tool" data-tool="${p}" aria-label="${p[0] === 'w' ? 'White' : 'Black'} ${NAMES[p[1]]}" title="${p[0] === 'w' ? 'White' : 'Black'} ${NAMES[p[1]]}"><span class="tool-piece" style="background-image:${pieceUrl(p)}"></span></button>`,
        ).join('')}
        <button type="button" class="tool" data-tool="erase" aria-label="Remove pieces" title="Remove pieces"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M15.1 3.6l5.3 5.3c.8.8.8 2 0 2.8L12 20h8v2H8.6l-5-5c-.8-.8-.8-2 0-2.8L12.3 3.6c.8-.8 2-.8 2.8 0zM5 15.6l4 4h.2l3.9-3.9-4-4z"/></svg></button>
      </div>
      <div class="editor-options">
        <fieldset>
          <legend>Side to move</legend>
          <label><input type="radio" name="ed-turn" value="w"> White</label>
          <label><input type="radio" name="ed-turn" value="b"> Black</label>
        </fieldset>
        <fieldset>
          <legend>Castling allowed</legend>
          <label><input type="checkbox" data-c="K"> White short</label>
          <label><input type="checkbox" data-c="Q"> White long</label>
          <label><input type="checkbox" data-c="k"> Black short</label>
          <label><input type="checkbox" data-c="q"> Black long</label>
        </fieldset>
      </div>
      <div class="editor-actions">
        <button type="button" data-ed="start">Starting position</button>
        <button type="button" data-ed="clear">Clear board</button>
        <button type="button" data-ed="flip">Flip board</button>
      </div>
      <p class="editor-error" role="alert"></p>
      <div class="editor-actions end">
        <button type="button" class="primary" data-ed="done">Analyze this position</button>
        <button type="button" data-ed="cancel">Cancel</button>
      </div>`;
    this.errorEl = this.el.querySelector('.editor-error')!;

    this.el.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) =>
      b.addEventListener('click', () => this.setTool(b.dataset.tool as Tool)),
    );
    this.el.querySelectorAll<HTMLInputElement>('input[name="ed-turn"]').forEach((r) => {
      r.checked = r.value === this.turn;
      r.addEventListener('change', () => {
        this.turn = r.value as 'w' | 'b';
        this.sync();
      });
    });
    this.el.querySelectorAll<HTMLInputElement>('input[data-c]').forEach((c) => {
      const k = c.dataset.c as keyof Editor['castle'];
      c.checked = this.castle[k];
      c.addEventListener('change', () => {
        this.castle[k] = c.checked;
        this.sync();
      });
    });
    this.el.querySelector('[data-ed="start"]')!.addEventListener('click', () => {
      this.placement = parsePlacement(START_FEN);
      this.turn = 'w';
      this.castle = { K: true, Q: true, k: true, q: true };
      this.syncControls();
      this.sync();
    });
    this.el.querySelector('[data-ed="clear"]')!.addEventListener('click', () => {
      this.placement = new Map([
        ['e1', 'wk'],
        ['e8', 'bk'],
      ]);
      this.castle = { K: false, Q: false, k: false, q: false };
      this.syncControls();
      this.sync();
    });
    this.el.querySelector('[data-ed="flip"]')!.addEventListener('click', () => this.board.flip());
    this.el.querySelector('[data-ed="done"]')!.addEventListener('click', () => this.finish());
    this.el.querySelector('[data-ed="cancel"]')!.addEventListener('click', () => this.onCancel());
    this.setTool('hand');
    this.sync();
  }

  private syncControls() {
    this.el.querySelectorAll<HTMLInputElement>('input[name="ed-turn"]').forEach((r) => (r.checked = r.value === this.turn));
    this.el
      .querySelectorAll<HTMLInputElement>('input[data-c]')
      .forEach((c) => (c.checked = this.castle[c.dataset.c as keyof Editor['castle']]));
  }

  private setTool(t: Tool) {
    this.tool = t;
    this.el.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => {
      const on = b.dataset.tool === t;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  /** Board callbacks while editing. */
  dests(from: Square): Square[] | null {
    if (this.tool !== 'hand') return null;
    return this.placement.has(from) ? [] : null;
  }

  tap(sq: Square): boolean {
    if (this.tool === 'hand') return false;
    if (this.tool === 'erase') this.placement.delete(sq);
    else if (this.placement.get(sq) === this.tool) this.placement.delete(sq);
    else this.placement.set(sq, this.tool);
    this.sync();
    return true;
  }

  freeMove(from: Square, to: Square | null) {
    const p = this.placement.get(from);
    if (!p) return;
    this.placement.delete(from);
    if (to) this.placement.set(to, p);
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

  private sync() {
    this.errorEl.textContent = '';
    this.board.setPosition(this.fen(), { animate: false });
  }

  /** Returns a reason the position cannot be analysed, or null if it is fine. */
  problem(): string | null {
    const pieces = [...this.placement.values()];
    const wk = pieces.filter((p) => p === 'wk').length;
    const bk = pieces.filter((p) => p === 'bk').length;
    if (wk !== 1 || bk !== 1) return 'Each side needs exactly one king.';
    for (const [sq, p] of this.placement) {
      if (p[1] === 'p' && (sq[1] === '1' || sq[1] === '8')) return `Pawns can't stand on the first or last rank (${sq}).`;
    }
    if (pieces.filter((p) => p[0] === 'w').length > 16 || pieces.filter((p) => p[0] === 'b').length > 16)
      return 'A side can have at most 16 pieces.';
    const fen = this.fen();
    const v = validateFen(fen);
    if (!v.ok) return v.error ?? 'This position is not valid.';
    // The side that just moved must not be left in check.
    const flipped = fen.replace(/ [wb] /, ` ${this.turn === 'w' ? 'b' : 'w'} `);
    try {
      const c = new Chess(flipped);
      if (c.inCheck()) return `${this.turn === 'w' ? 'Black' : 'White'} is in check, so it must be ${this.turn === 'w' ? 'Black' : 'White'}'s move. Change the side to move.`;
    } catch {
      /* validateFen already passed */
    }
    return null;
  }

  private finish() {
    const p = this.problem();
    if (p) {
      this.errorEl.textContent = p;
      return;
    }
    this.onDone(this.fen());
  }
}
