// Copies the Stockfish WASM builds from node_modules into public/engine so Vite
// serves them as static files (they must sit next to each other, unbundled).
import { copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'stockfish', 'bin');
const dest = join(root, 'public', 'engine');

// lite-single: works on any static host. lite: multi-threaded, used only when
// the page is cross-origin isolated (SharedArrayBuffer available).
const files = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
  'stockfish-19-lite.js',
  'stockfish-19-lite.wasm',
];

if (!existsSync(src)) {
  console.error('stockfish package not found. Run `npm install` first.');
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const f of files) {
  const from = join(src, f);
  const to = join(dest, f);
  if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
  copyFileSync(from, to);
  console.log(`copied ${f}`);
}
