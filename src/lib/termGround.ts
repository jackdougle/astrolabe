import { useEffect } from 'react';

/* The window's ground, in two shades. The terminals and the tab row are the terminals' shade (`--bg`, with the stars);
   the editors, the navigator and the AI sidebar a step off it (`--side-bg`), as they were when they were solid. Both
   are the same tint at the same opacity (`--alpha`), so every part of the window is exactly as see-through as every
   other at any Transparency and focus: nothing is painted twice anywhere.
   Two full-window layers (`.ground-term`, `.ground-side`) each paint one shade, cut by clip paths measured here that
   are each other's exact complement. The terminals' layer is added to the other (`mix-blend-mode: plus-lighter`
   inside an isolated group), so where an edge cuts through a pixel the two shares add up to one whole coat.
   The terminals' shape: the tab row, plus every terminal area on screen, minus each folder tab over an editor (a file
   tab that opens into its editor keeps the editors' shade, the curves at its foot included). It is redrawn every
   frame for a little while after anything in the row or the stack changes, so it follows panes and tabs as they
   glide. */

const FILE_FOLDERS = '.toptab.filetab:is(.is-active, .is-shown):not(.is-dragging)';
// The folder's outline runs down the middle of its 1px side and its foot curves are rings of radius 6.8–7.8px round
// a point 7px out and 8px up from the foot (styles.css), so the shade changes under the middle of each line.
const SIDE = 0.5, RING = 7.3, OUT = 7, UP = 8, TOP_R = 6.5;

const f = (n: number) => n.toFixed(2);

/** A file folder's outline as a closed path: rounded top, straight sides, curves flaring out at the foot. */
function folder(l: number, t: number, r: number, b: number) {
  const L = l + SIDE, R = r - SIDE, T = t + SIDE;
  return `M${f(l - OUT)} ${f(b)} L${f(l - OUT)} ${f(b - UP + RING)} A${RING} ${RING} 0 0 0 ${f(l - OUT + RING)} ${f(b - UP)} `
    + `L${f(L)} ${f(T + TOP_R)} A${TOP_R} ${TOP_R} 0 0 1 ${f(L + TOP_R)} ${f(T)} L${f(R - TOP_R)} ${f(T)} A${TOP_R} ${TOP_R} 0 0 1 ${f(R)} ${f(T + TOP_R)} `
    + `L${f(r + OUT - RING)} ${f(b - UP)} A${RING} ${RING} 0 0 0 ${f(r + OUT)} ${f(b - UP + RING)} L${f(r + OUT)} ${f(b)} Z`;
}
const rect = (l: number, t: number, r: number, b: number) => `M${f(l)} ${f(t)} H${f(r)} V${f(b)} H${f(l)} Z`;

function draw(app: HTMLElement, layers: { term: HTMLElement; side: HTMLElement }) {
  const box = app.getBoundingClientRect();
  if (!box.width) return;
  const x = (v: number) => v - box.left, y = (v: number) => v - box.top;
  const parts: string[] = [];
  const bar = app.querySelector<HTMLElement>('.topbar');
  const barBox = bar?.getBoundingClientRect();
  const barBottom = barBox && barBox.height > 0 && !app.classList.contains('no-topbar') ? y(barBox.bottom) : 0;
  if (barBottom > 0) parts.push(rect(0, 0, box.width, barBottom));
  app.querySelectorAll<HTMLElement>('.stack > .area.is-terminals:not(.is-hidden)').forEach((a) => {
    const r = a.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    // Up to the row's foot, so no hairline of the editors' shade runs between the two.
    parts.push(rect(x(r.left), Math.max(barBottom, y(r.top)), x(r.right), y(r.bottom)));
  });
  if (barBottom > 0) app.querySelectorAll<HTMLElement>(FILE_FOLDERS).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0) parts.push(folder(x(r.left), y(r.top), x(r.right), y(r.bottom)));
  });
  const terms = parts.join(' ');
  const term = parts.length ? `path(evenodd, "${terms}")` : 'inset(50%)';
  const side = `path(evenodd, "${rect(0, 0, box.width, box.height)}${parts.length ? ` ${terms}` : ''}")`;
  if (layers.term.style.clipPath !== term) layers.term.style.clipPath = term;
  if (layers.side.style.clipPath !== side) layers.side.style.clipPath = side;
}

export function useTermGround() {
  useEffect(() => {
    let until = 0, frame = 0;
    const tick = () => {
      const app = document.querySelector<HTMLElement>('.app');
      const term = document.querySelector<HTMLElement>('.ground-term'), side = document.querySelector<HTMLElement>('.ground-side');
      if (app && term && side) draw(app, { term, side });
      frame = performance.now() < until ? requestAnimationFrame(tick) : 0;
    };
    const poke = () => { until = performance.now() + 450; if (!frame) frame = requestAnimationFrame(tick); };
    const mo = new MutationObserver(poke);
    const ro = new ResizeObserver(poke);
    const watch = () => {
      mo.disconnect(); ro.disconnect();
      const app = document.querySelector('.app');
      if (!app) return;
      mo.observe(app, { attributes: true, attributeFilter: ['class'] });
      app.querySelectorAll('.topbar').forEach((bar) => mo.observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] }));
      app.querySelectorAll('.stack').forEach((s) => { mo.observe(s, { childList: true, attributes: true, subtree: false }); ro.observe(s); });
      app.querySelectorAll('.stack > .area').forEach((a) => mo.observe(a, { attributes: true, attributeFilter: ['class', 'style'] }));
      ro.observe(app);
    };
    watch();
    // The stack's areas come and go: look again whenever its children change.
    const rewatch = new MutationObserver(() => { watch(); poke(); });
    const late = setTimeout(() => { watch(); document.querySelectorAll('.stack').forEach((s) => rewatch.observe(s, { childList: true })); poke(); }, 300);
    const moved = (e: Event) => { const t = e.target as Element; if (t.closest?.('.topbar, .stack > .area, .sidebar-slot, .agent-slot')) poke(); };
    window.addEventListener('resize', poke);
    document.addEventListener('transitionrun', moved, true);
    poke();
    return () => {
      clearTimeout(late); mo.disconnect(); ro.disconnect(); rewatch.disconnect(); cancelAnimationFrame(frame);
      window.removeEventListener('resize', poke); document.removeEventListener('transitionrun', moved, true);
    };
  }, []);
}
