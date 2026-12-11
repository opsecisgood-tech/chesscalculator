/**
 * The chat card on the coach page. Questions about the game get an instant,
 * exact answer from the built-in coach (src/core/chat.ts). Anything else goes
 * to "smart chat": a small language model that runs on the player's device
 * (src/app/local-llm.ts), once they turn it on.
 */
import { answer, buildMessages, detectIntent, tidyReply, type ChatArrow, type ChatContext, type ChatTurn } from '../core/chat';
import { CHAT_MODELS, LocalLlm, llmSupported, modelById, type ChatModel, type LlmState } from './local-llm';
import { turnOf } from '../core/chessutil';

export interface ChatHost {
  /** What the chat knows about the board right now, or null when it can't help (editing the board). */
  context(): ChatContext | null;
  /** Draws (or clears, with []) the chat's arrows on the board for the current position. */
  showArrows(arrows: ChatArrow[]): void;
  /** The chess engine is working (the coach's move, a hint, grading): smart chat waits for it. */
  engineBusy?(): boolean;
}

interface Prefs {
  model: ChatModel['id'];
  gpu: boolean;
  /** Smart chat was on last time: load it again on the next visit. */
  on: boolean;
}

const PREFS_KEY = 'chess-calc-chat';

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return { model: p.model === 'smart' ? 'smart' : 'quick', gpu: p.gpu === true, on: p.on === true };
  } catch {
    return { model: 'quick', gpu: false, on: false };
  }
}

const CHIPS: Record<'play' | 'learn', string[]> = {
  play: ['What should I play?', 'Was my move good?', 'Am I in danger?', "Who's winning?", 'How do I checkmate?'],
  learn: ["I'm stuck", 'Am I in danger?', "What's a back-rank mate?", 'How does the knight move?'],
};

const MB = 1024 * 1024;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class ChatPanel {
  readonly llm = new LocalLlm();
  private prefs = loadPrefs();
  private history: ChatTurn[] = [];
  private reveal: { fen: string; text: string; arrow: ChatArrow } | null = null;
  /** The move already suggested in this position: later hints keep to it while the engine keeps thinking. */
  private suggested: { fen: string; uci: string } | null = null;
  private abort: AbortController | null = null;
  /** A question waiting for smart chat to finish loading. */
  private queued: { q: string; bubble: HTMLElement } | null = null;
  private cached: Partial<Record<ChatModel['id'], number>> = {};
  private view: 'play' | 'learn' = 'play';
  private followTimer = 0;
  /** Smart chat is reading the latest move. */
  private following = false;
  private lastKind: LlmState['kind'] = 'off';

  private logEl!: HTMLOListElement;
  private chipsEl!: HTMLElement;
  private form!: HTMLFormElement;
  private input!: HTMLInputElement;
  private sendBtn!: HTMLButtonElement;
  private pill!: HTMLButtonElement;
  private setup!: HTMLElement;

  constructor(
    readonly root: HTMLElement,
    private host: ChatHost,
  ) {
    this.build();
    this.llm.onChange((s) => this.onLlm(s));
    this.onLlm(this.llm.state);
    if (this.prefs.on && llmSupported()) {
      // Smart chat was on last time: load the saved model again once the page has settled.
      const go = () => {
        void this.llm.cachedBytes(modelById(this.prefs.model)).then((n) => {
          if (n > 0 && this.llm.state.kind === 'off') void this.turnOn();
        });
      };
      if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 });
      else setTimeout(go, 1500);
    }
  }

  /* ================= building ================= */

  private build() {
    const r = this.root;
    r.classList.add('chat');
    r.setAttribute('aria-label', 'Chat with the coach');
    r.innerHTML = `
      <div class="chat-head">
        <h2>Ask the coach</h2>
        <button type="button" class="chat-pill" data-chat="setup" aria-expanded="false" aria-controls="chat-setup">
          <span class="chat-pill-dot" aria-hidden="true"></span><span class="chat-pill-text">Smart chat off</span>
        </button>
      </div>
      <div class="chat-setup" id="chat-setup" hidden></div>
      <ol class="chat-log" role="log" aria-live="polite" aria-label="Conversation"></ol>
      <div class="chat-chips" role="group" aria-label="Quick questions"></div>
      <form class="chat-form" autocomplete="off">
        <label class="sr-only" for="chat-input">Ask the coach a question</label>
        <input id="chat-input" class="chat-input" type="text" maxlength="300" placeholder="Ask the coach anything" enterkeyhint="send">
        <button type="submit" class="primary chat-send">Ask</button>
      </form>`;
    this.logEl = r.querySelector('.chat-log')!;
    this.chipsEl = r.querySelector('.chat-chips')!;
    this.form = r.querySelector('.chat-form')!;
    this.input = r.querySelector('.chat-input')!;
    this.sendBtn = r.querySelector('.chat-send')!;
    this.pill = r.querySelector('.chat-pill')!;
    this.setup = r.querySelector('.chat-setup')!;
    this.renderChips();
    // A mouse wheel scrolls the one-row chip strip sideways.
    this.chipsEl.addEventListener(
      'wheel',
      (e) => {
        const c = this.chipsEl;
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || c.scrollWidth <= c.clientWidth) return;
        const before = c.scrollLeft;
        c.scrollLeft += e.deltaY;
        if (c.scrollLeft !== before) e.preventDefault();
      },
      { passive: false },
    );

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.abort) {
        this.abort.abort();
        return;
      }
      const q = this.input.value.trim();
      if (!q) return;
      this.input.value = '';
      void this.ask(q);
    });
    // Keys typed here are for the chat, not the board's shortcuts.
    this.input.addEventListener('keydown', (e) => e.stopPropagation());
    // Give smart chat a head start on the position while the question is typed.
    this.input.addEventListener('focus', () => this.follow(true));
    r.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-chat]');
      if (!b || (b as HTMLButtonElement).disabled) return;
      e.stopPropagation();
      switch (b.dataset.chat) {
        case 'chip':
          if (!this.abort) void this.ask(b.textContent ?? '');
          break;
        case 'setup':
          this.toggleSetup();
          break;
        case 'on':
          void this.turnOn();
          break;
        case 'off':
          this.prefs.on = false;
          this.savePrefs();
          void this.llm.unload();
          break;
        case 'forget':
          void this.forget();
          break;
        case 'model':
          this.prefs.model = b.dataset.id === 'smart' ? 'smart' : 'quick';
          this.savePrefs();
          this.renderSetup();
          break;
      }
    });
    r.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.name === 'chat-gpu') {
        this.prefs.gpu = t.checked;
        this.savePrefs();
        this.renderSetup();
      }
    });
  }

  private savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* private mode: preferences just aren't kept */
    }
  }

  /** The coach page switched between playing and the Courses. */
  setView(view: 'play' | 'learn') {
    if (view === this.view) return;
    this.view = view;
    this.reveal = null;
    this.renderChips();
  }

  private renderChips() {
    this.chipsEl.replaceChildren(
      ...CHIPS[this.view].map((t) => {
        const b = el('button', 'chip', t);
        b.type = 'button';
        b.dataset.chat = 'chip';
        return b;
      }),
    );
  }

  /* ================= the conversation ================= */

  private bubble(role: 'user' | 'coach', text = ''): HTMLElement {
    const li = el('li', `chat-msg ${role}`);
    const p = el('p', 'chat-text', text);
    li.append(p);
    this.logEl.append(li);
    // Keep the conversation short enough to read.
    while (this.logEl.children.length > 40) this.logEl.firstElementChild!.remove();
    this.logEl.scrollTop = this.logEl.scrollHeight;
    return li;
  }

  private setText(li: HTMLElement, text: string) {
    li.querySelector('.chat-text')!.textContent = text;
    li.classList.remove('typing');
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  private addButton(li: HTMLElement, label: string, act: string) {
    const b = el('button', 'link chat-act', label);
    b.type = 'button';
    b.dataset.chat = act;
    li.append(b);
  }

  /** Keeps the conversation for smart chat. Long built-in answers are cut short: the facts already hold them. */
  private remember(q: string, a: string) {
    this.history.push({ role: 'user', content: q }, { role: 'assistant', content: a.length > 220 ? `${a.slice(0, 200)}…` : a });
    if (this.history.length > 12) this.history = this.history.slice(-12);
  }

  /** Asks a question: answered at once when the built-in coach knows, otherwise by smart chat. */
  async ask(q: string) {
    this.bubble('user', q);
    const ctx = this.host.context();
    const reply = this.bubble('coach');
    if (!ctx) {
      this.setText(reply, 'Finish editing the board first, then ask me about the position.');
      return;
    }
    if (detectIntent(q, ctx.view) === 'reveal') {
      const r = this.reveal;
      if (r && r.fen === ctx.fen) {
        this.setText(reply, r.text);
        this.host.showArrows([r.arrow]);
        this.reveal = null;
        this.remember(q, r.text);
      } else this.setText(reply, ctx.over ? 'The game is over, so there is no move to show. Start a new game and ask me for a hint.' : 'Nothing to show yet. Ask me for a hint first.');
      return;
    }
    if (this.suggested?.fen === ctx.fen && ctx.best) ctx.best = this.suggested.uci;
    const a = answer(q, ctx);
    if ((a.intent === 'best' || a.intent === 'hint') && ctx.best) this.suggested = { fen: ctx.fen, uci: ctx.best };
    if (a.sure || (a.text && !this.llm.ready)) {
      this.setText(reply, a.text);
      this.host.showArrows(a.arrows ?? []);
      this.reveal = a.reveal ? { fen: ctx.fen, ...a.reveal } : null;
      this.remember(q, a.text);
      return;
    }
    // A question the built-in coach can't answer: smart chat's turn.
    const s = this.llm.state;
    if (s.kind === 'ready') {
      await this.think(q, ctx, reply);
      return;
    }
    if (s.kind === 'downloading' || s.kind === 'loading' || s.kind === 'busy') {
      this.setText(reply, "Smart chat is still getting ready. I'll answer as soon as it's loaded.");
      reply.classList.add('typing');
      this.queued?.bubble.classList.remove('typing');
      this.queued = { q, bubble: reply };
      return;
    }
    this.setText(
      reply,
      llmSupported()
        ? "I can answer questions about this game, like the ones below. To ask me anything else, turn on smart chat: a small AI that runs on your own device."
        : "I can answer questions about this game, like the ones below. This browser can't run smart chat for other questions.",
    );
    if (llmSupported()) this.addButton(reply, 'Turn on smart chat', 'setup');
  }

  /** Streams a smart-chat answer into `reply`. */
  private async think(q: string, ctx: ChatContext, reply: HTMLElement) {
    reply.classList.add('typing');
    this.abort = new AbortController();
    this.syncSend();
    let pending = '';
    let frame = 0;
    const paint = () => {
      frame = 0;
      reply.querySelector('.chat-text')!.textContent = tidyReply(pending, 6);
      this.logEl.scrollTop = this.logEl.scrollHeight;
    };
    try {
      const text = await this.llm.ask(
        buildMessages(this.history, q, ctx),
        (soFar) => {
          pending = soFar;
          if (!frame) frame = requestAnimationFrame(paint);
        },
        this.abort.signal,
      );
      cancelAnimationFrame(frame);
      const clean = tidyReply(text);
      if (clean) {
        this.setText(reply, clean);
        // The model's own words, unchanged, so the next question can reuse what it has already read.
        this.history.push({ role: 'user', content: q }, { role: 'assistant', content: text });
        if (this.history.length > 12) this.history = this.history.slice(-12);
      } else this.setText(reply, this.abort.signal.aborted ? 'Stopped.' : "I'm not sure how to answer that. Try asking another way.");
    } catch (err) {
      cancelAnimationFrame(frame);
      this.setText(reply, `Smart chat hit a problem: ${err instanceof Error ? err.message.slice(0, 120) : 'unknown error'}.`);
    } finally {
      this.abort = null;
      this.syncSend();
    }
  }

  /**
   * The board changed (a move, a new game, a new exercise). Smart chat reads the
   * game again, so it already knows every move when you ask.
   */
  positionChanged() {
    clearTimeout(this.followTimer);
    // Stop reading the old position at once: the engine is about to work out the coach's reply.
    this.llm.cancelWarm();
    if (!this.llm.ready) return;
    this.followTimer = window.setTimeout(() => this.follow(), 900);
  }

  /**
   * Feeds the game to smart chat. It waits until the chess engine is done and the page is idle, so
   * reading never slows the coach or the board down. `now`: right away, even on the coach's turn
   * (the player is about to ask).
   */
  private follow(now = false, waited = 0) {
    clearTimeout(this.followTimer);
    if (!this.llm.ready || this.abort) return;
    if (!now && this.host.engineBusy?.() && waited < 12000) {
      this.followTimer = window.setTimeout(() => this.follow(false, waited + 500), 500);
      return;
    }
    const run = () => {
      if (!this.llm.ready || this.abort) return;
      const ctx = this.host.context();
      if (!ctx) return;
      // The coach is about to reply, which would change the facts straight away: wait for its move.
      if (!now && ctx.view === 'play' && !ctx.over && turnOf(ctx.fen) !== ctx.side) return;
      this.following = true;
      this.paintPill();
      // The engine's view goes at the very end. Once the engine is done it's final, so it's read now
      // too; if the engine is still thinking it's left out, and read when a question comes.
      const facts = this.host.engineBusy?.() ? { ...ctx, best: null, score: null } : ctx;
      void this.llm.warm(buildMessages([], '', facts)).finally(() => {
        this.following = false;
        this.paintPill();
      });
    };
    if (now || typeof window.requestIdleCallback !== 'function') run();
    else window.requestIdleCallback(run, { timeout: 2000 });
  }

  private syncSend() {
    const busy = !!this.abort;
    this.sendBtn.textContent = busy ? 'Stop' : 'Ask';
    this.sendBtn.classList.toggle('primary', !busy);
    this.chipsEl.querySelectorAll('button').forEach((b) => (b.disabled = busy));
  }

  /* ================= smart chat ================= */

  private toggleSetup(open = this.setup.hidden) {
    this.setup.hidden = !open;
    this.pill.setAttribute('aria-expanded', String(open));
    if (open) {
      this.renderSetup();
      void this.refreshCached();
    }
  }

  private async refreshCached() {
    for (const m of CHAT_MODELS) {
      this.cached[m.id] = await this.llm.cachedBytes(m).catch(() => 0);
    }
    if (!this.setup.hidden) this.renderSetup();
  }

  private async turnOn() {
    const model = modelById(this.prefs.model);
    this.prefs.on = true;
    this.savePrefs();
    // Ask the browser to keep the download, so it isn't cleared to save space.
    void navigator.storage?.persist?.().catch(() => false);
    await this.llm.load(model, { gpu: this.prefs.gpu });
  }

  private async forget() {
    const model = modelById(this.prefs.model);
    if (this.llm.state.kind !== 'off' && this.llm.state.kind !== 'error' && 'model' in this.llm.state && this.llm.state.model.id === model.id) {
      this.prefs.on = false;
      this.savePrefs();
    }
    await this.llm.forget(model).catch(() => undefined);
    await this.refreshCached();
  }

  private paintPill() {
    const s = this.llm.state;
    const text = this.pill.querySelector('.chat-pill-text')!;
    const following = this.following && s.kind === 'ready';
    this.pill.dataset.state = following ? 'busy' : s.kind;
    this.pill.title = following ? 'Smart chat is reading the latest move, so it knows the whole game when you ask' : '';
    switch (s.kind) {
      case 'off':
        text.textContent = 'Smart chat off';
        break;
      case 'downloading':
        text.textContent = `Downloading ${Math.floor((s.loaded / Math.max(1, s.total)) * 100)}%`;
        break;
      case 'loading':
        text.textContent = 'Loading…';
        break;
      case 'ready':
        text.textContent = following ? 'Reading the game…' : 'Smart chat on';
        break;
      case 'busy':
        text.textContent = 'Thinking…';
        break;
      case 'error':
        text.textContent = "Smart chat didn't load";
        break;
    }
  }

  private onLlm(s: LlmState) {
    const was = this.lastKind;
    this.lastKind = s.kind;
    this.paintPill();
    if (s.kind === 'ready' && this.queued) {
      const { q, bubble } = this.queued;
      this.queued = null;
      const ctx = this.host.context();
      if (ctx) void this.think(q, ctx, bubble);
      else this.setText(bubble, 'Finish editing the board first, then ask me again.');
    }
    if ((s.kind === 'error' || s.kind === 'off') && this.queued) {
      this.setText(this.queued.bubble, s.kind === 'error' ? s.message : 'Smart chat is off, so I can only answer questions about the game.');
      this.queued = null;
    }
    // Just loaded: read the game so far straight away.
    if (s.kind === 'ready' && was !== 'ready' && was !== 'busy') {
      void this.refreshCached();
      this.follow(document.activeElement === this.input);
    }
    if (!this.setup.hidden) this.renderSetup();
  }

  private renderSetup() {
    const s = this.llm.state;
    const chosen = modelById(this.prefs.model);
    const loadedId = s.kind === 'ready' || s.kind === 'busy' ? s.model.id : null;
    const working = s.kind === 'downloading' || s.kind === 'loading';
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const box = this.setup;
    box.replaceChildren();

    box.append(
      el(
        'p',
        'chat-setup-lead',
        "Smart chat runs a small AI model in this device's memory. It downloads once and stays in this browser. Nothing you type leaves your device.",
      ),
    );

    const list = el('div', 'chat-models');
    list.setAttribute('role', 'radiogroup');
    list.setAttribute('aria-label', 'Model');
    for (const m of CHAT_MODELS) {
      const b = el('button', 'chat-model');
      b.type = 'button';
      b.dataset.chat = 'model';
      b.dataset.id = m.id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(m.id === chosen.id));
      b.disabled = working;
      const head = el('span', 'cm-head');
      head.append(el('strong', '', m.name));
      const tag = loadedId === m.id ? 'In use' : (this.cached[m.id] ?? 0) > 0 ? 'Downloaded' : `${m.mb} MB download`;
      head.append(el('span', 'cm-tag', tag));
      b.append(head);
      const tooBig = mem !== undefined && mem < m.ramGb * 3;
      b.append(el('span', 'cm-blurb', `${m.blurb} Uses about ${m.ramGb} GB of memory.${tooBig ? ' May be too big for this device.' : ''}`));
      list.append(b);
    }
    box.append(list);

    const gpu = el('label', 'chat-gpu');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.name = 'chat-gpu';
    cb.checked = this.prefs.gpu;
    cb.disabled = working;
    gpu.append(cb, el('span', '', 'Use the graphics card if it can. Faster, but it uses video memory instead of your RAM.'));
    box.append(gpu);

    if (s.kind === 'downloading') {
      const pct = Math.floor((s.loaded / Math.max(1, s.total)) * 100);
      const bar = el('div', 'chat-progress');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(pct));
      bar.setAttribute('aria-label', 'Download');
      const fill = el('span');
      fill.style.width = `${pct}%`;
      bar.append(fill);
      box.append(bar, el('p', 'chat-note', `Downloading the ${s.model.name} model: ${pct}% (${Math.round(s.loaded / MB)} of ${Math.round(s.total / MB)} MB). You can keep playing.`));
    } else if (s.kind === 'loading') {
      box.append(el('p', 'chat-note', `Loading the ${s.model.name} model into memory…`));
    } else if (s.kind === 'error') {
      box.append(el('p', 'chat-note bad', s.message));
    } else if (s.kind === 'ready' || s.kind === 'busy') {
      box.append(el('p', 'chat-note good', `Smart chat is on, using the ${s.model.name} model${s.gpu ? ' and the graphics card' : ''}. Ask me anything about chess.`));
    }

    const row = el('div', 'chat-setup-actions');
    const btn = (label: string, act: string, cls = '') => {
      const b = el('button', cls, label);
      b.type = 'button';
      b.dataset.chat = act;
      row.append(b);
      return b;
    };
    const cachedHere = (this.cached[chosen.id] ?? 0) > 0;
    if (loadedId) {
      if (loadedId !== chosen.id || s.kind === 'ready') {
        if (loadedId !== chosen.id) btn(cachedHere ? `Switch to ${chosen.name}` : `Download ${chosen.name}`, 'on', 'primary');
      }
      btn('Turn off and free memory', 'off', 'ghost');
    } else if (!working) {
      btn(cachedHere ? 'Turn on smart chat' : `Download and turn on (${chosen.mb} MB)`, 'on', 'primary');
    }
    if (cachedHere && !working) btn(`Delete the ${chosen.name} download`, 'forget', 'ghost');
    box.append(row);
  }
}
