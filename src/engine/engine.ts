/**
 * Small UCI client for Stockfish running in a Web Worker.
 *
 * One search runs at a time. Starting a new search stops the current one and
 * waits for its `bestmove` before sending the next `position`/`go`, so output
 * from an old search never leaks into a new one.
 */

export interface EngineLine {
  multipv: number;
  depth: number;
  seldepth: number;
  /** Centipawns from the side to move's point of view (absent when `mate` is set). */
  cp?: number;
  /** Moves to mate; negative when the side to move is being mated. */
  mate?: number;
  pv: string[];
}

export interface SearchRequest {
  fen: string;
  /** Number of lines; must not exceed the number of legal moves. */
  multipv: number;
  depth?: number;
  movetime?: number;
  /** Restrict the search to these UCI moves. */
  searchmoves?: string[];
}

export interface SearchProgress {
  fen: string;
  depth: number;
  nodes: number;
  nps: number;
  /** Lines from the latest completed iteration merged with partial deeper ones, sorted by rank. */
  lines: EngineLine[];
  /** Complete MultiPV snapshots per finished depth. */
  byDepth: Map<number, EngineLine[]>;
  done: boolean;
  bestmove?: string;
}

type Listener = (p: SearchProgress) => void;

interface Job {
  req: SearchRequest;
  onUpdate: Listener;
  resolve: (p: SearchProgress | null) => void;
  progress: SearchProgress;
  current: Map<number, EngineLine>;
  cancelled: boolean;
}

export type EngineStatus = 'loading' | 'ready' | 'error';

export class Engine {
  private worker: Worker | null = null;
  private job: Job | null = null;
  private pending: Job | null = null;
  private ready: Promise<void>;
  private multipv = 1;
  private lastEmit = 0;
  private emitTimer: number | null = null;
  status: EngineStatus = 'loading';
  name = 'Stockfish';
  threads = 1;
  onStatus: (s: EngineStatus, detail?: string) => void = () => {};

  constructor(baseUrl: string) {
    this.ready = this.boot(baseUrl);
  }

  private boot(baseUrl: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
      const cores = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
      const file = isolated && cores > 1 ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js';
      this.threads = isolated && cores > 1 ? cores : 1;
      let worker: Worker;
      try {
        worker = new Worker(new URL(file, baseUrl).href);
      } catch (e) {
        this.fail(String(e));
        reject(e);
        return;
      }
      this.worker = worker;
      const timeout = window.setTimeout(() => {
        this.fail('The engine took too long to start.');
        reject(new Error('engine timeout'));
      }, 20000);
      let stage: 'uci' | 'ready' = 'uci';
      worker.onerror = (e) => {
        window.clearTimeout(timeout);
        this.fail(e.message || 'The engine failed to load.');
        reject(e);
      };
      worker.onmessage = (ev: MessageEvent) => {
        const line = String(ev.data);
        if (stage === 'uci') {
          if (line.startsWith('id name ')) this.name = line.slice(8).trim();
          if (line === 'uciok') {
            stage = 'ready';
            this.send(`setoption name Threads value ${this.threads}`);
            this.send('setoption name Hash value 32');
            this.send('setoption name MultiPV value 1');
            this.send('isready');
          }
          return;
        }
        if (line === 'readyok' && this.status !== 'ready') {
          window.clearTimeout(timeout);
          this.status = 'ready';
          this.onStatus('ready');
          worker.onmessage = (e: MessageEvent) => this.onLine(String(e.data));
          resolve();
          if (this.pending) this.startPending();
        }
      };
      this.send('uci');
    });
  }

  private fail(detail: string) {
    this.status = 'error';
    this.onStatus('error', detail);
  }

  private send(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  /**
   * Starts a search, replacing any search in progress. Resolves with the final
   * result, or null when the search was replaced or stopped before finishing.
   */
  search(req: SearchRequest, onUpdate: Listener = () => {}): Promise<SearchProgress | null> {
    return new Promise((resolve) => {
      const job: Job = {
        req,
        onUpdate,
        resolve,
        cancelled: false,
        current: new Map(),
        progress: {
          fen: req.fen,
          depth: 0,
          nodes: 0,
          nps: 0,
          lines: [],
          byDepth: new Map(),
          done: false,
        },
      };
      if (this.pending) {
        this.pending.cancelled = true;
        this.pending.resolve(null);
      }
      this.pending = job;
      if (this.status !== 'ready') return;
      if (this.job) {
        if (!this.job.cancelled) {
          this.job.cancelled = true;
          this.send('stop');
        }
      } else {
        this.startPending();
      }
    });
  }

  /** Stops the current search; its promise resolves with what it found so far. */
  stop() {
    if (this.pending) {
      this.pending.cancelled = true;
      this.pending.resolve(null);
      this.pending = null;
    }
    if (this.job) this.send('stop');
  }

  get busy(): boolean {
    return !!this.job || !!this.pending;
  }

  private startPending() {
    const job = this.pending;
    if (!job) return;
    this.pending = null;
    this.job = job;
    const { req } = job;
    if (req.multipv !== this.multipv) {
      this.send(`setoption name MultiPV value ${req.multipv}`);
      this.multipv = req.multipv;
    }
    this.send(`position fen ${req.fen}`);
    let go = 'go';
    if (req.depth) go += ` depth ${req.depth}`;
    if (req.movetime) go += ` movetime ${req.movetime}`;
    if (!req.depth && !req.movetime) go += ' infinite';
    if (req.searchmoves?.length) go += ` searchmoves ${req.searchmoves.join(' ')}`;
    this.send(go);
  }

  private onLine(line: string) {
    const job = this.job;
    if (!job) return;
    if (line.startsWith('info ')) {
      if (!job.cancelled) this.onInfo(job, line);
      return;
    }
    if (line.startsWith('bestmove')) {
      const best = line.split(/\s+/)[1];
      this.job = null;
      if (this.emitTimer) {
        window.clearTimeout(this.emitTimer);
        this.emitTimer = null;
      }
      const p = job.progress;
      p.done = true;
      p.bestmove = best && best !== '(none)' ? best : undefined;
      p.lines = mergeLines(job);
      if (job.cancelled) {
        job.resolve(null);
      } else {
        job.onUpdate(p);
        job.resolve(p);
      }
      if (this.pending) this.startPending();
    }
  }

  private onInfo(job: Job, line: string) {
    const t = line.split(' ');
    let depth = 0;
    let seldepth = 0;
    let multipv = 1;
    let cp: number | undefined;
    let mate: number | undefined;
    let bound = false;
    let pv: string[] | null = null;
    for (let i = 1; i < t.length; i++) {
      switch (t[i]) {
        case 'depth':
          depth = +t[++i];
          break;
        case 'seldepth':
          seldepth = +t[++i];
          break;
        case 'multipv':
          multipv = +t[++i];
          break;
        case 'score':
          if (t[i + 1] === 'cp') cp = +t[i + 2];
          else if (t[i + 1] === 'mate') mate = +t[i + 2];
          i += 2;
          if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') {
            bound = true;
            i++;
          }
          break;
        case 'nodes':
          job.progress.nodes = +t[++i];
          break;
        case 'nps':
          job.progress.nps = +t[++i];
          break;
        case 'string':
          return;
        case 'pv':
          pv = t.slice(i + 1);
          i = t.length;
          break;
      }
    }
    if (!pv || !pv.length || (cp === undefined && mate === undefined)) return;
    // Bound scores come from aspiration re-searches; the exact score follows.
    if (bound && job.current.has(multipv)) return;
    const entry: EngineLine = { multipv, depth, seldepth, pv };
    if (mate !== undefined) entry.mate = mate;
    else entry.cp = cp;
    job.current.set(multipv, entry);
    const p = job.progress;
    // A depth is complete once every requested line reports it.
    const want = Math.max(1, job.req.multipv);
    const atDepth = [...job.current.values()].filter((l) => l.depth === depth);
    if (atDepth.length >= want) {
      p.byDepth.set(depth, [...atDepth].sort((a, b) => a.multipv - b.multipv));
    }
    p.depth = Math.max(p.depth, depth);
    this.scheduleEmit(job);
  }

  private scheduleEmit(job: Job) {
    const now = performance.now();
    const emit = () => {
      this.emitTimer = null;
      this.lastEmit = performance.now();
      if (this.job !== job || job.cancelled) return;
      job.progress.lines = mergeLines(job);
      job.onUpdate(job.progress);
    };
    if (now - this.lastEmit > 90) emit();
    else if (!this.emitTimer) this.emitTimer = window.setTimeout(emit, 90);
  }

  newGame() {
    if (this.status === 'ready' && !this.job) this.send('ucinewgame');
  }

  destroy() {
    this.worker?.terminate();
    this.worker = null;
  }
}

/**
 * Lines for display. While a new depth is being searched, the lines already
 * updated to that depth come first, and the previous depth fills in the rest
 * without repeating a first move.
 */
function mergeLines(job: Job): EngineLine[] {
  const all = [...job.current.values()];
  if (!all.length) return [];
  const maxDepth = Math.max(...all.map((l) => l.depth));
  const fresh = all.filter((l) => l.depth === maxDepth).sort((a, b) => a.multipv - b.multipv);
  const seen = new Set(fresh.map((l) => l.pv[0]));
  let prevDepth = 0;
  for (const d of job.progress.byDepth.keys()) if (d < maxDepth && d > prevDepth) prevDepth = d;
  const older = job.progress.byDepth.get(prevDepth) ?? all.filter((l) => l.depth < maxDepth).sort((a, b) => a.multipv - b.multipv);
  const rest = older.filter((l) => !seen.has(l.pv[0]) && (seen.add(l.pv[0]), true));
  return [...fresh, ...rest].slice(0, Math.max(1, job.req.multipv)).map((l, i) => ({ ...l, multipv: i + 1 }));
}
