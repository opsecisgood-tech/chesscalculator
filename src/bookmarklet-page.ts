import '@fontsource/spectral/latin-700.css';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import './bookmarklet.css';
import { chessCalcLoader } from './embed/loader';

const embedUrl = new URL('embed.html', location.href).href;
const code = `(${chessCalcLoader.toString()})(${JSON.stringify(embedUrl)})`;
const href = `javascript:${encodeURIComponent(code)}`;

const link = document.getElementById('bm-link') as HTMLAnchorElement;
link.href = href;
link.addEventListener('click', (e) => {
  // Clicking it here just runs it; dragging it installs it.
  e.preventDefault();
  chessCalcLoader(embedUrl);
});
document.getElementById('bm-try')!.addEventListener('click', () => chessCalcLoader(embedUrl));

const ta = document.getElementById('bm-code') as HTMLTextAreaElement;
ta.value = href;
const copy = document.getElementById('bm-copy') as HTMLButtonElement;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(href);
    copy.textContent = 'Copied';
  } catch {
    ta.select();
    copy.textContent = 'Selected, press Ctrl+C';
  }
  setTimeout(() => (copy.textContent = 'Copy code'), 1600);
});
