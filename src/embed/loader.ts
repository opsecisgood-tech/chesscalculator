/**
 * The bookmarklet. It must be fully self-contained: the page that builds the
 * bookmarklet link turns this function into source text with toString(), so
 * it cannot use imports or anything outside its own body.
 *
 * It opens a floating, draggable, resizable window on whatever page you are
 * on, with the compact app inside an iframe (served from the app's own site,
 * so the engine and storage work no matter which page hosts the window).
 * Clicking the bookmarklet again hides or shows the window.
 *
 * The styles avoid "%" so the bookmarklet needs no percent-encoding.
 */
export function chessCalcLoader(embedUrl: string): void {
  const ID = 'chesscalc-widget';
  const old = document.getElementById(ID);
  if (old) {
    old.style.display = old.style.display === 'none' ? '' : 'none';
    return;
  }
  let saved: { x?: number; y?: number; w?: number; min?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(ID) || '{}');
  } catch {
    /* storage blocked on this site */
  }
  const MIN_W = 240;
  const maxW = () => Math.min(960, window.innerWidth - 16);
  const st = {
    w: Math.max(MIN_W, Math.min(saved.w || 360, maxW())),
    x: 0,
    y: 0,
    h: 600,
    min: !!saved.min,
  };
  st.x = saved.x ?? window.innerWidth - st.w - 24;
  st.y = saved.y ?? 24;
  const persist = () => {
    try {
      localStorage.setItem(ID, JSON.stringify({ x: st.x, y: st.y, w: st.w, min: st.min }));
    } catch {
      /* ignore */
    }
  };

  const host = document.createElement('div');
  host.id = ID;
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:0;top:0;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>
    .win{position:fixed;display:flex;flex-direction:column;background:#23221f;border:1px solid #4e4944;border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.45),0 2px 8px rgba(0,0,0,.3);overflow:hidden;font:13px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;color:#f0ece6}
    .bar{display:flex;align-items:center;gap:4px;height:34px;padding:0 6px 0 12px;background:#2d2b28;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;flex:none}
    .bar:active{cursor:grabbing}
    .title{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:ui-rounded,system-ui,sans-serif;font-size:14px;font-weight:800}
    .bar button{all:unset;cursor:pointer;width:26px;height:26px;border-radius:6px;display:grid;place-items:center;color:#f0ece6;font-size:16px;line-height:1}
    .bar button:hover{background:#423e3a}
    .bar button:focus-visible{outline:2px solid #f0a33a}
    iframe{border:0;display:block;width:inherit;background:#23221f;flex:1}
    .grip{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;touch-action:none;background:linear-gradient(135deg,transparent 0 12.7px,#8a847b 12.7px 14.8px,transparent 14.8px 17.8px,#8a847b 17.8px 19.9px,transparent 19.9px)}
    .win.min iframe,.win.min .grip{display:none}
    .win.busy iframe{pointer-events:none}
  </style>
  <div class="win" role="dialog" aria-label="Chess Calculator">
    <div class="bar">
      <span class="title">Chess Calculator</span>
      <button data-a="smaller" title="Smaller" aria-label="Make smaller">&minus;</button>
      <button data-a="bigger" title="Bigger" aria-label="Make bigger">+</button>
      <button data-a="min" title="Minimize" aria-label="Minimize">&#9662;</button>
      <button data-a="close" title="Close" aria-label="Close">&times;</button>
    </div>
    <iframe title="Chess Calculator" allow="clipboard-write"></iframe>
    <div class="grip" title="Drag to resize"></div>
  </div>`;
  const win = shadow.querySelector('.win') as HTMLDivElement;
  const bar = shadow.querySelector('.bar') as HTMLDivElement;
  const frame = shadow.querySelector('iframe') as HTMLIFrameElement;
  const grip = shadow.querySelector('.grip') as HTMLDivElement;
  frame.src = embedUrl;
  document.documentElement.appendChild(host);

  const layout = () => {
    st.w = Math.max(MIN_W, Math.min(st.w, maxW()));
    st.x = Math.max(8 - st.w + 80, Math.min(st.x, window.innerWidth - 80));
    st.y = Math.max(0, Math.min(st.y, window.innerHeight - 34));
    // Fit the space below the title bar so the resize corner stays on screen; the app scrolls inside.
    const room = window.innerHeight - st.y - 10;
    const total = st.min ? 34 : Math.min(st.h + 34, Math.max(160, room));
    win.style.left = `${st.x}px`;
    win.style.top = `${st.y}px`;
    win.style.width = `${st.w}px`;
    win.style.height = `${total}px`;
    win.classList.toggle('min', st.min);
  };
  layout();

  const track = (el: HTMLElement, onMove: (dx: number, dy: number, start: { x: number; y: number; w: number }) => void) => {
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button') || e.button !== 0) return;
      e.preventDefault();
      const start = { x: st.x, y: st.y, w: st.w };
      const x0 = e.clientX;
      const y0 = e.clientY;
      el.setPointerCapture(e.pointerId);
      win.classList.add('busy');
      const move = (ev: PointerEvent) => onMove(ev.clientX - x0, ev.clientY - y0, start);
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        win.classList.remove('busy');
        persist();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  };
  track(bar, (dx, dy, s) => {
    st.x = s.x + dx;
    st.y = s.y + dy;
    layout();
  });
  track(grip, (dx, _dy, s) => {
    st.w = s.w + dx;
    layout();
  });

  bar.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('button')?.getAttribute('data-a');
    if (a === 'close') {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('resize', layout);
      host.remove();
      return;
    }
    if (a === 'min') st.min = !st.min;
    if (a === 'smaller') st.w = Math.round(st.w / 1.15);
    if (a === 'bigger') st.w = Math.round(st.w * 1.15);
    if (a) {
      layout();
      persist();
    }
  });

  const origin = new URL(embedUrl, location.href).origin;
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== origin || e.source !== frame.contentWindow) return;
    const d = e.data as { type?: string; height?: number };
    if (d && d.type === 'chesscalc:size' && typeof d.height === 'number') {
      st.h = d.height;
      layout();
    }
  };
  window.addEventListener('message', onMessage);
  window.addEventListener('resize', layout);
}
