import '@fontsource/spectral/latin-600.css';
import '@fontsource/spectral/latin-700.css';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import './styles.css';
import { App, type Mode } from './app/app';

const root = document.getElementById('app')!;
const mode: Mode = document.documentElement.dataset.mode === 'embed' ? 'embed' : 'full';
// Engine files are copied to <base>/engine/ at build time.
const engineBase = new URL(`${import.meta.env.BASE_URL}engine/`, document.baseURI).href;
new App(root, mode, engineBase);
