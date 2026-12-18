import { useEffect } from 'react';

/* The tab row's bottom line, with a gap under every folder tab (the front terminal tab, and each editor's shown file).
   A folder opens into the pane below it, so the line must not run under it; covering the line with the folder's own
   ground would add opacity there and leave a darker band whenever the window is see-through. So the line is drawn
   as a gradient with see-through stretches where the folders stand, measured here and handed to the CSS as
   `--row-line` on the `.topbar` (styles.css uses it as the border image).
   The gap takes in the curves beside a folder's foot (8px each side), except their last pixel, where the curve meets
   the line (the line runs half a pixel into it, so no hairline gap shows there). The line fades in over its first and last 36px, except full screen. */

const FOLDERS = '.tab-group.is-front:not(.is-dragging), .toptab.filetab:is(.is-active, .is-shown):not(.is-dragging)';
const FADE = 36, CURVE = 6.5;

function draw(bar: HTMLElement) {
  const box = bar.getBoundingClientRect();
  const w = box.width;
  if (!w) return;
  const full = !!bar.closest('.app.is-fullscreen');
  const gaps = [...bar.querySelectorAll<HTMLElement>(FOLDERS)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0)
    .map((r) => [Math.max(0, r.left - box.left - CURVE), Math.min(w, r.right - box.left + CURVE)] as const)
    .sort((a, b) => a[0] - b[0]);
  const on = 'var(--soft-line)', off = 'transparent';
  const stops: string[] = full ? [`${on} 0px`] : [`${off} 0px`, `${on} ${FADE}px`];
  for (const [a, b] of gaps) stops.push(`${on} ${a.toFixed(1)}px`, `${off} ${a.toFixed(1)}px`, `${off} ${b.toFixed(1)}px`, `${on} ${b.toFixed(1)}px`);
  stops.push(full ? `${on} 100%` : `${on} calc(100% - ${FADE}px)`, ...(full ? [] : [`${off} 100%`]));
  const value = `linear-gradient(to right, ${stops.join(', ')})`;
  if (bar.style.getPropertyValue('--row-line') !== value) bar.style.setProperty('--row-line', value);
}

/** Keeps every `.topbar`'s line in step with its folders: on any change of class, style or size in the row, it
 *  redraws every frame for a little while, so tabs that glide or fold carry their gap with them. */
export function useRowLine() {
  useEffect(() => {
    let until = 0, frame = 0;
    const tick = () => {
      document.querySelectorAll<HTMLElement>('.topbar').forEach(draw);
      frame = performance.now() < until ? requestAnimationFrame(tick) : 0;
    };
    const poke = () => { until = performance.now() + 450; if (!frame) frame = requestAnimationFrame(tick); };
    const mo = new MutationObserver(poke);
    const ro = new ResizeObserver(poke);
    const watch = () => {
      const app = document.querySelector('.app');
      if (app) mo.observe(app, { attributes: true, attributeFilter: ['class'] });
      document.querySelectorAll('.topbar').forEach((bar) => {
        mo.observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
        ro.observe(bar);
      });
    };
    watch();
    const late = setTimeout(() => { watch(); poke(); }, 300);
    const moved = (e: Event) => { if ((e.target as Element).closest?.('.topbar')) poke(); };
    window.addEventListener('resize', poke);
    document.addEventListener('transitionrun', moved, true);
    poke();
    return () => { clearTimeout(late); mo.disconnect(); ro.disconnect(); window.removeEventListener('resize', poke); document.removeEventListener('transitionrun', moved, true); cancelAnimationFrame(frame); };
  }, []);
}
