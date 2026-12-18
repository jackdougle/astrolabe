// A gliding caret for a plain <textarea> (the AI sidebar's box), the same one rendered notes draw (`.rich-caret`
// in richEditing.ts): the browser's own caret is hidden and a bar is drawn where it would be, moving in 80ms and
// blinking softly half a second after it last moved. A textarea can't say where its caret is on screen, so a hidden
// copy of it with the same text and styles is laid out, and the place of a marker at the caret is read from that.

import { useStore } from './store';

const BLINK_AFTER = 500;
const COPIED = ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
  'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
  'fontFeatureSettings', 'fontVariationSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize'] as const;

/** Draws the caret for `area` inside `host` (positioned, holding the textarea). Returns the undo. */
export function glideCaret(area: HTMLTextAreaElement, host: HTMLElement): () => void {
  const el = document.createElement('div');
  el.className = 'rich-caret';
  host.appendChild(el);
  const copy = document.createElement('div');
  copy.setAttribute('aria-hidden', 'true');
  copy.style.cssText = 'position:absolute;visibility:hidden;top:0;left:-9999px;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;';
  const mark = document.createElement('span');
  document.body.appendChild(copy);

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
    if (document.activeElement !== area || area.selectionStart !== area.selectionEnd) { hide(); return; }
    const cs = getComputedStyle(area);
    for (const k of COPIED) (copy.style as any)[k] = cs[k];
    copy.style.width = `${area.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    const at = area.selectionEnd;
    copy.textContent = area.value.slice(0, at);
    mark.textContent = area.value.slice(at) || '\u200b'; // the rest, so a line wraps here as it does in the box
    copy.appendChild(mark);
    // The marker's first line box: its top and its height are the caret's.
    const lines = mark.getClientRects();
    const base = copy.getBoundingClientRect();
    const first = lines[0] ?? mark.getBoundingClientRect();
    const a = area.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    const x = Math.round(a.left - h.left - host.clientLeft + first.left - base.left - area.scrollLeft) - 1;
    const y = a.top - h.top - host.clientTop + first.top - base.top - area.scrollTop;
    const height = first.height;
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
  const events = ['input', 'focus', 'blur', 'scroll', 'keyup', 'mouseup'] as const;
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
    copy.remove();
  };
}
