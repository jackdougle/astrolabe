// A gliding caret for the AI sidebar's boxes (lineBox.ts), the same one rendered notes draw (`.rich-caret` in
// richEditing.ts): the browser's own caret is hidden and a bar is drawn where it would be, moving in 80ms and
// blinking softly half a second after it last moved.

import type { LineBox } from './lineBox';
import { useStore } from './store';

const BLINK_AFTER = 500;
/** Draws the caret for `area` inside `host` (positioned, holding the textarea). Returns the undo. */
export function glideCaret(box: LineBox, host: HTMLElement): () => void {
  const area = box.el;
  const el = document.createElement('div');
  el.className = 'rich-caret';
  host.appendChild(el);
  let shown = false;
  let last = '';
  let blink = 0;
  let frame = 0;
  const hide = () => {
    shown = false; last = '';
    el.classList.remove('is-on', 'is-blinking');
    host.classList.remove('has-caret');
    clearTimeout(blink);
  };
  const place = () => {
    const r = document.activeElement === area ? box.caretRect() : null;
    if (!r) { hide(); return; }
    const a = area.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    const x = Math.round(r.left - h.left - host.clientLeft) - 1;
    const y = r.top - h.top - host.clientTop;
    const height = r.height;
    if (!(height > 0) || y + height < a.top - h.top - 1 || y > a.bottom - h.top + 1) { hide(); return; }
    const next = `${x},${y.toFixed(1)},${height.toFixed(1)}`;
    if (next === last && shown) return;
    last = next;
    el.classList.toggle('is-smooth', shown && useStore.getState().settings.smoothCaret); // appears in place, then glides
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.height = `${height}px`;
    el.classList.remove('is-blinking');
    el.classList.add('is-on');
    host.classList.add('has-caret');
    shown = true;
    clearTimeout(blink);
    blink = window.setTimeout(() => el.classList.add('is-blinking'), BLINK_AFTER);
  };
  // Now, and again once layout settles (the box grows to fit what was typed in the same frame).
  const sync = () => { place(); cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
  const onSelection = () => { if (document.activeElement === area) sync(); };
  const events = ['focus', 'blur', 'scroll', 'keyup', 'mouseup'] as const;
  for (const e of events) area.addEventListener(e, sync);
  document.addEventListener('selectionchange', onSelection);
  document.fonts.addEventListener('loadingdone', sync);
  const sizes = new ResizeObserver(sync);
  sizes.observe(area);
  sizes.observe(host);
  sync();
  return () => {
    for (const e of events) area.removeEventListener(e, sync);
    document.removeEventListener('selectionchange', onSelection);
    document.fonts.removeEventListener('loadingdone', sync);
    sizes.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(blink);
    host.classList.remove('has-caret');
    el.remove();
  };
}
