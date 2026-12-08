import { defineConfig } from 'vitest/config';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // Relative base so the build works from any folder (GitHub Pages project
  // sites, a subdirectory, or a local file server).
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        coach: resolve(root, 'coach.html'),
        embed: resolve(root, 'embed.html'),
        bookmarklet: resolve(root, 'bookmarklet.html'),
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
