import { formatScore, winPercent, type Score } from '../core/evaluation';
import type { Orientation } from './board';

/** Vertical (or horizontal, via CSS) evaluation bar. Scores are from White's point of view. */
export class EvalBar {
  readonly el: HTMLDivElement;
  private fill: HTMLDivElement;
  private label: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'evalbar';
    this.el.setAttribute('role', 'img');
    this.el.innerHTML = '<div class="evalbar-fill"></div><span class="evalbar-label"></span>';
    this.fill = this.el.querySelector('.evalbar-fill')!;
    this.label = this.el.querySelector('.evalbar-label')!;
    parent.appendChild(this.el);
    this.set(null, 'w');
  }

  set(white: Score | null, orientation: Orientation) {
    this.el.classList.toggle('flipped', orientation === 'b');
    if (!white) {
      this.fill.style.setProperty('--white', '50%');
      this.label.textContent = '';
      this.el.setAttribute('aria-label', 'No evaluation yet');
      return;
    }
    const pct = winPercent(white);
    // Keep a sliver of each colour visible unless the game is decided.
    const shown = white.mate !== undefined ? pct : Math.max(4, Math.min(96, pct));
    this.fill.style.setProperty('--white', `${shown}%`);
    const text =
      white.mate !== undefined
        ? formatScore(white, false).replace('−', '')
        : Math.abs((white.cp ?? 0) / 100) >= 10
          ? String(Math.round(Math.abs((white.cp ?? 0) / 100)))
          : Math.abs((white.cp ?? 0) / 100).toFixed(1);
    this.label.textContent = text;
    const whiteAhead = white.mate !== undefined ? white.mate > 0 : (white.cp ?? 0) >= 0;
    this.el.classList.toggle('white-ahead', whiteAhead);
    this.el.setAttribute('aria-label', `Evaluation ${formatScore(white)} for White`);
  }
}
