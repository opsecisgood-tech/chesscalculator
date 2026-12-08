import '@fontsource/nunito/latin-400.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import '@fontsource/nunito/latin-900.css';
import './styles.css';
import { App, type Mode, type Page } from './app/app';

const root = document.getElementById('app')!;
const mode: Mode = document.documentElement.dataset.mode === 'embed' ? 'embed' : 'full';
// index.html is the calculator; coach.html holds the courses and the game against the coach.
const page: Page = root.dataset.page === 'coach' ? 'coach' : 'calc';
// Engine files are copied to <base>/engine/ at build time.
const engineBase = new URL(`${import.meta.env.BASE_URL}engine/`, document.baseURI).href;
new App(root, mode, engineBase, page);
