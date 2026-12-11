/**
 * A small language model that runs on the player's own device (llama.cpp
 * compiled to WebAssembly, in a worker). The model file is downloaded once
 * from Hugging Face and kept in the browser's private storage; after that it
 * loads from disk. It runs on the CPU and lives in the device's memory, unless
 * the player allows the graphics card. Nothing typed into the chat leaves the
 * device.
 */
import type { Wllama } from '@wllama/wllama';
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url';
import compatUrl from '@wllama/wllama-compat/wasm/wllama.wasm?url';

export interface ChatModel {
  id: 'quick' | 'smart';
  name: string;
  /** What it's like, for the picker. */
  blurb: string;
  url: string;
  /** Download size. */
  mb: number;
  /** About how much memory it needs while loaded. */
  ramGb: number;
}

export const CHAT_MODELS: ChatModel[] = [
  {
    id: 'quick',
    name: 'Quick',
    blurb: 'Fast answers, works on most phones and laptops.',
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
    mb: 491,
    ramGb: 0.8,
  },
  {
    id: 'smart',
    name: 'Smarter',
    blurb: 'Better answers, about three times slower. Best on a laptop or desktop.',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    mb: 1117,
    ramGb: 1.6,
  },
];

export const modelById = (id: string): ChatModel => CHAT_MODELS.find((m) => m.id === id) ?? CHAT_MODELS[0];

export type LlmState =
  | { kind: 'off' }
  | { kind: 'downloading'; model: ChatModel; loaded: number; total: number }
  | { kind: 'loading'; model: ChatModel }
  | { kind: 'ready'; model: ChatModel; gpu: boolean }
  | { kind: 'busy'; model: ChatModel; gpu: boolean }
  | { kind: 'error'; model: ChatModel; message: string };

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

type WllamaModule = typeof import('@wllama/wllama');

let modPromise: Promise<WllamaModule> | null = null;
const loadModule = () => (modPromise ??= import('@wllama/wllama'));

/** Whether this browser can run the model at all. */
export function llmSupported(): boolean {
  return typeof WebAssembly === 'object' && typeof Worker === 'function';
}

export class LocalLlm {
  state: LlmState = { kind: 'off' };
  private wllama: Wllama | null = null;
  private listeners = new Set<(s: LlmState) => void>();
  /** Bumped by unload(), so a load that finishes afterwards is thrown away. */
  private generation = 0;

  onChange(fn: (s: LlmState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(s: LlmState) {
    this.state = s;
    for (const fn of this.listeners) fn(s);
  }

  get ready(): boolean {
    return this.state.kind === 'ready';
  }

  private async make(): Promise<Wllama> {
    const { Wllama } = await loadModule();
    const w = new Wllama({ default: wasmUrl }, { suppressNativeLog: true, allowOffline: true });
    // Safari and other browsers without the newest WebAssembly features use a slower build, served from this site.
    w.setCompat({ wasm: compatUrl });
    return w;
  }

  /** Downloads (the first time) and loads a model. */
  async load(model: ChatModel, opts: { gpu?: boolean } = {}): Promise<void> {
    if (['downloading', 'loading', 'busy'].includes(this.state.kind)) return;
    const gen = ++this.generation;
    if (this.wllama) await this.dropEngine();
    this.set({ kind: 'downloading', model, loaded: 0, total: model.mb * 1024 * 1024 });
    try {
      const w = await this.make();
      const cachedBytes = await this.cachedBytes(model, w).catch(() => 0);
      if (cachedBytes > 0) this.set({ kind: 'loading', model });
      await w.loadModelFromUrl(model.url, {
        n_ctx: 2048,
        // Small batches: reading the game can be stopped within a second when a move is played,
        // and what was read so far is kept. Reading is just as fast as with big batches.
        n_batch: 64,
        n_gpu_layers: opts.gpu ? undefined : 0,
        progressCallback: ({ loaded, total }) => {
          if (gen !== this.generation) return;
          if (total && loaded >= total) this.set({ kind: 'loading', model });
          else this.set({ kind: 'downloading', model, loaded, total: total || model.mb * 1024 * 1024 });
        },
      });
      if (gen !== this.generation) {
        await w.exit().catch(() => undefined);
        return;
      }
      this.wllama = w;
      this.set({ kind: 'ready', model, gpu: !!opts.gpu });
    } catch (err) {
      if (gen !== this.generation) return;
      this.set({ kind: 'error', model, message: explain(err) });
    }
  }

  private warmed = '';
  private warming: Promise<void> | null = null;
  private warmStop: AbortController | null = null;
  /** The newest facts that arrived while the model was still reading older ones. */
  private nextWarm: LlmMessage[] | null = null;

  /**
   * Reads the rules and the game ahead of a question, so the answer starts
   * sooner. Called after every move; only the first message is read. The model
   * keeps what it has read, so after a move it only reads what changed.
   */
  warm(messages: LlmMessage[]): Promise<void> {
    const key = messages[0]?.content ?? '';
    if (this.state.kind !== 'ready' || !this.wllama) return Promise.resolve();
    if (this.warming) {
      this.nextWarm = messages;
      return this.warming;
    }
    if (this.warmed === key) return Promise.resolve();
    const w = this.wllama;
    const stop = (this.warmStop = new AbortController());
    this.warming = (async () => {
      try {
        await w.createChatCompletion({
          messages: [messages[0], { role: 'user', content: 'Hi' }],
          max_tokens: 1,
          temperature: 0,
          abortSignal: stop.signal,
        });
        if (!stop.signal.aborted) this.warmed = key;
      } catch {
        /* only a head start: the question will read it anyway */
      } finally {
        this.warming = null;
        if (this.warmStop === stop) this.warmStop = null;
      }
      const next = this.nextWarm;
      this.nextWarm = null;
      if (next && this.wllama === w) await this.warm(next);
    })();
    return this.warming;
  }

  /** Stops reading ahead (a move was just played, and the chess engine needs the processor). Keeps what was read. */
  cancelWarm() {
    this.nextWarm = null;
    this.warmStop?.abort();
  }

  /**
   * Streams an answer. `onText` gets the whole text so far after each piece.
   * Resolves with the full answer ('' if stopped before any text).
   */
  async ask(messages: LlmMessage[], onText: (soFar: string) => void, signal?: AbortSignal): Promise<string> {
    if (this.warming) await this.warming;
    const s = this.state;
    if (s.kind !== 'ready' || !this.wllama) throw new Error('The chat model is not loaded.');
    this.warmed = messages[0]?.content ?? '';
    this.set({ kind: 'busy', model: s.model, gpu: s.gpu });
    let text = '';
    try {
      await this.wllama.createChatCompletion({
        messages,
        max_tokens: 180,
        temperature: 0.4,
        top_p: 0.9,
        stream: true,
        abortSignal: signal,
        onData: (chunk) => {
          const piece = chunk.choices?.[0]?.delta?.content ?? '';
          if (!piece) return;
          text += piece;
          onText(text);
        },
      });
    } catch (err) {
      if (!signal?.aborted && !isAbort(err)) {
        if (this.state.kind === 'busy') this.set({ kind: 'ready', model: s.model, gpu: s.gpu });
        throw err;
      }
    }
    if (this.state.kind === 'busy') this.set({ kind: 'ready', model: s.model, gpu: s.gpu });
    return text;
  }

  private async dropEngine() {
    const w = this.wllama;
    this.wllama = null;
    this.warmed = '';
    this.nextWarm = null;
    if (this.warming) await this.warming;
    if (w) await w.exit().catch(() => undefined);
  }

  /** Frees the memory. The download stays, so loading again is quick. */
  async unload(): Promise<void> {
    this.generation++;
    await this.dropEngine();
    this.set({ kind: 'off' });
  }

  /** Bytes of the model kept in the browser's storage, 0 if none. */
  async cachedBytes(model: ChatModel, w?: Wllama): Promise<number> {
    const engine = w ?? this.wllama ?? (await this.make());
    const name = await engine.cacheManager.getNameFromURL(model.url);
    const list = await engine.cacheManager.list();
    return list.filter((e) => e.name === name || e.name.startsWith(name.replace(/\.gguf$/, ''))).reduce((n, e) => n + e.size, 0);
  }

  /** Deletes a downloaded model from the browser's storage. */
  async forget(model: ChatModel): Promise<void> {
    if ((this.state.kind === 'ready' || this.state.kind === 'busy') && this.state.model.id === model.id) await this.unload();
    const engine = this.wllama ?? (await this.make());
    await engine.cacheManager.delete(model.url);
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'WllamaAbortError' || /abort/i.test(err.message));
}

/** A plain-language reason a model failed to load. */
function explain(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/quota|storage|space|NotAllowedError|SecurityError|OPFS|getDirectory|FileSystem/i.test(msg)) {
    return "This browser couldn't save the model: there isn't enough storage space, or it's a private window. Free up some disk space, try a normal window, or pick the Quick model.";
  }
  if (/fetch|network|Failed to load|NetworkError|CORS|status/i.test(msg)) {
    return "Couldn't download the model. Check your internet connection and try again. Some networks block huggingface.co, where the model comes from.";
  }
  if (/memory|alloc|OOM|RangeError/i.test(msg)) {
    return 'Your device ran out of memory loading the model. Try the Quick model, or close some other tabs.';
  }
  if (/version|mismatch/i.test(msg)) return "The chat engine didn't match its files. Reload the page and try again.";
  return `The model didn't load: ${msg.slice(0, 160)}`;
}
