// Chess piece artwork: the "neo" PNGs in src/assets/pieces/neo (chess.com artwork supplied by the
// project owner, not covered by this project's GPL license). Vite turns each into a URL, or an
// inline data URI when small.

export type PieceCode = `${'w' | 'b'}${'p' | 'n' | 'b' | 'r' | 'q' | 'k'}`;

const CODES: PieceCode[] = ['wk', 'wq', 'wr', 'wb', 'wn', 'wp', 'bk', 'bq', 'br', 'bb', 'bn', 'bp'];

const NEO = import.meta.glob<string>('../assets/pieces/neo/*.png', { eager: true, import: 'default' });

/**
 * Pieces are drawn with `background-image: var(--pc-wk)` and friends; this
 * sets those twelve custom properties and warms the image cache.
 */
export function applyPieces(root: HTMLElement = document.documentElement) {
  for (const code of CODES) {
    const src = NEO[`../assets/pieces/neo/${code}.png`];
    if (!src) continue;
    root.style.setProperty(`--pc-${code}`, `url("${src}")`);
    new Image().src = src;
  }
}

/** CSS value for a piece image (see applyPieces). */
export function pieceUrl(code: PieceCode): string {
  return `var(--pc-${code})`;
}
