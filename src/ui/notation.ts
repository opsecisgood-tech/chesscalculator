import { pieceUrl, type PieceCode } from './pieces';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Figurine algebraic notation: "Nf3" → [knight icon]f3. Used for the big
 * suggested move and in move lists. Outline (white) figurines are used for
 * both sides, as in printed chess books; they stay visible on the dark panel.
 */
export function figurine(san: string, _color?: 'w' | 'b'): string {
  const m = /^([KQRBN])(.*)$/.exec(san);
  if (!m) return `<span class="san">${esc(san)}</span>`;
  const code = `w${m[1].toLowerCase()}` as PieceCode;
  return `<span class="san"><span class="fig" style="background-image:${pieceUrl(code)}" role="img" aria-label="${{ K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' }[m[1]]}"></span>${esc(m[2])}</span>`;
}

export { esc };
