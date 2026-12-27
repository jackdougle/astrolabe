// A text box that is an editable <div> holding one <div> per line, so the wrapped rows of a list item can hang under its
// words: a <textarea> starts every wrapped row at its left edge. The text is kept here as a string. Every edit the
// browser would make (typing, deleting, pasting, dropping, line breaks, undo) is made to the string instead and the
// lines are drawn again, so the box behaves like a textarea, ⌘Z and ⇧⌘Z included. Only an input method's composing is
// left to the browser, and read back when it ends. A list item's indent is drawn as space for its level rather than
// as its characters (copying and cutting take the text itself, indent included). The element also answers to `value`, `selectionStart`,
// `selectionEnd` and `setSelectionRange()` as a textarea does.

import { itemsOf } from './boxLists';
import { joinLines, paint, type Box } from './selectionShape';

export interface LineBox {
  el: HTMLDivElement;
  readonly value: string;
  selection(): [number, number];
  select(start: number, end?: number): void;
  /** New text from outside (the caret goes to its end); ⌘Z can bring the old text back. */
  set(text: string, undoable?: boolean): void;
  /** A change made for the user (a list key), undone as one step. */
  edit(text: string, start: number, end: number): void;
  /** Where the caret is on screen, when the selection is a caret in the box. */
  caretRect(): DOMRect | null;
  /** Whether the caret is on the box's first (-1) or last (1) row, wrapped rows counted. */
  onEdgeRow(edge: -1 | 1): boolean;
  destroy(): void;
}
interface Snap { text: string; sel: [number, number] }

export function mountLineBox(el: HTMLDivElement, onInput: (text: string) => void): LineBox {
  let text = '';
  let undo: Snap[] = [];
  let redo: Snap[] = [];
  let typed = 0; // when a typed character last went in: a word and the spaces after it are one undo step
  let lastTyped = '';
  let typedEnd = -1; // where it went in, so typing somewhere else starts a new step
  let hidden: number[] = []; // per line, how many of its first characters (a list item's indent) are not drawn
  let kept: [number, number] | null = null; // the selection, as last seen while the box had it
  let pointer = false;
  const ctx = document.createElement('canvas').getContext('2d')!;
  const starts = () => { const out = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1); return out; };

  function draw() {
    const lines = text.split('\n');
    const cs = getComputedStyle(el);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    for (const n of [...el.childNodes]) if (!(n instanceof HTMLDivElement)) n.remove();
    const items = itemsOf(lines);
    const step = parseFloat(cs.fontSize) * 1.3; // a level, as in a sent message (.agent-li)
    hidden = items.map((it) => it?.hide ?? 0);
    lines.forEach((full, i) => {
      const line = full.slice(hidden[i]);
      let div = el.children[i] as HTMLDivElement | undefined;
      if (!div) { div = document.createElement('div'); el.appendChild(div); }
      const only = div.childNodes.length === 1 ? div.firstChild! : null;
      if (line) { if (!only || only.nodeType !== Node.TEXT_NODE || only.nodeValue !== line) div.textContent = line; }
      else if (!only || only.nodeName !== 'BR') div.replaceChildren(document.createElement('br'));
      // A list item sits in by its level, and its later rows start where its words do: in by the width of its
      // marker too, its first row pulled back by that much.
      const it = items[i];
      const mark = it ? ctx.measureText(it.open).width : 0;
      div.style.paddingLeft = it ? `${it.depth * step + mark}px` : '';
      div.style.textIndent = it ? `${-mark}px` : '';
    });
    while (el.children.length > lines.length) el.lastElementChild!.remove();
    el.classList.toggle('is-empty', !text);
  }

  /** A place in the DOM as an offset in the text. */
  function offsetOf(node: Node, off: number): number {
    const s = starts();
    const lengthOf = (i: number) => (i + 1 < s.length ? s[i + 1] - 1 : text.length) - s[i];
    if (node === el) return off >= s.length ? text.length : s[off];
    let line: Node | null = node;
    while (line && line.parentNode !== el) line = line.parentNode;
    const i = line ? Array.prototype.indexOf.call(el.childNodes, line) : -1;
    if (i < 0 || i >= s.length) return text.length;
    const col = node.nodeType === Node.TEXT_NODE ? off : node === line && off > 0 ? lengthOf(i) : 0;
    return s[i] + Math.min((hidden[i] ?? 0) + col, lengthOf(i));
  }
  /** An offset in the text as a place in the DOM. */
  function pointAt(o: number): [Node, number] {
    const s = starts();
    let i = s.length - 1;
    while (i > 0 && s[i] > o) i--;
    const div = el.children[i];
    const t = div?.firstChild;
    return t && t.nodeType === Node.TEXT_NODE ? [t, Math.max(0, Math.min(o - s[i] - (hidden[i] ?? 0), t.nodeValue!.length))] : [div ?? el, 0];
  }
  function selection(): [number, number] {
    const sel = getSelection();
    if (!sel?.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return kept ?? [text.length, text.length];
    const a = offsetOf(sel.anchorNode!, sel.anchorOffset);
    const b = offsetOf(sel.focusNode!, sel.focusOffset);
    return a <= b ? [a, b] : [b, a];
  }
  function select(start: number, end = start) {
    kept = [start, end];
    if (document.activeElement !== el) return;
    const [an, ao] = pointAt(start);
    const [fn, fo] = pointAt(end);
    getSelection()?.setBaseAndExtent(an, ao, fn, fo);
    reveal();
  }
  function caretRect(): DOMRect | null {
    const sel = getSelection();
    if (!sel?.rangeCount || !sel.isCollapsed || !el.contains(sel.focusNode)) return null;
    const [node, off] = pointAt(selection()[0]);
    if (node.nodeType === Node.TEXT_NODE) {
      const r = document.createRange();
      r.setStart(node, off); r.collapse(true);
      const rects = r.getClientRects();
      if (rects.length) return rects[rects.length - 1];
    }
    // An empty line: where its text would start.
    const div = (node.nodeType === Node.TEXT_NODE ? node.parentNode : node) as HTMLElement;
    const b = div.getBoundingClientRect();
    const cs = getComputedStyle(div);
    return new DOMRect(b.left + parseFloat(cs.paddingLeft) + (parseFloat(cs.textIndent) || 0), b.top + parseFloat(cs.paddingTop), 0, parseFloat(cs.lineHeight) || b.height);
  }
  /** Draws the selection behind the words as notes do (selectionShape.ts), in a layer just before the box. */
  const layer = document.createElement('div');
  layer.className = 'line-sel';
  function drawSelection() {
    const host = el.parentElement;
    const [s, e] = selection();
    if (!host || s === e || document.activeElement !== el) { layer.replaceChildren(); el.classList.remove('has-sel'); return; }
    if (layer.nextSibling !== el) host.insertBefore(layer, el);
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const r = document.createRange();
    const [an, ao] = pointAt(s); const [bn, bo] = pointAt(e);
    r.setStart(an, ao); r.setEnd(bn, bo);
    const found: Box[] = [];
    for (const x of r.getClientRects()) if (x.width > 0.5 && x.height > 0) found.push({ left: x.left, top: x.top, right: x.right, bottom: x.bottom });
    // An empty line inside the selection shows as a short mark, as in a note.
    const st = starts();
    st.forEach((at, i) => {
      const end = i + 1 < st.length ? st[i + 1] - 1 : text.length;
      if (at === end && at >= s && at < e) { const b = (el.children[i] as HTMLElement).getBoundingClientRect(); const pad = parseFloat((el.children[i] as HTMLElement).style.paddingLeft) || 0; found.push({ left: b.left + pad, top: b.top, right: b.left + pad + 7, bottom: b.bottom }); }
    });
    // Seen through the box: the layer covers just the box, and clips what is scrolled out of it.
    const box = el.getBoundingClientRect(); const h = host.getBoundingClientRect();
    layer.style.cssText = `left:${(box.left - h.left - host.clientLeft).toFixed(1)}px;top:${(box.top - h.top - host.clientTop).toFixed(1)}px;width:${box.width.toFixed(1)}px;height:${box.height.toFixed(1)}px`;
    paint(layer, joinLines(found), box);
    el.classList.add('has-sel');
  }
  let selFrame = 0;
  const redraw = () => { cancelAnimationFrame(selFrame); selFrame = requestAnimationFrame(drawSelection); };

  function onEdgeRow(edge: -1 | 1) {
    const c = caretRect();
    const div = (edge < 0 ? el.firstElementChild : el.lastElementChild) as HTMLElement | null;
    if (!c || !div) return true;
    const r = document.createRange();
    r.selectNodeContents(div);
    const rows = [...r.getClientRects()].filter((x) => x.height > 0);
    const row = rows.length ? rows[edge < 0 ? 0 : rows.length - 1] : div.getBoundingClientRect();
    return Math.abs(c.top + c.height / 2 - (row.top + row.height / 2)) < Math.max(c.height, row.height) / 2;
  }
  /** Scrolls the box, when it is full, so the caret shows. */
  function reveal() {
    const c = caretRect();
    if (!c) return;
    const b = el.getBoundingClientRect();
    if (c.top < b.top) el.scrollTop -= b.top - c.top;
    else if (c.bottom > b.bottom) el.scrollTop += c.bottom - b.bottom;
  }

  function change(next: string, start: number, end: number, typing?: string) {
    if (next === text) { select(start, end); return; }
    const now = Date.now();
    // Typing goes on in one step until a word starts after a space (or it pauses).
    const joined = typing != null && typed && now - typed < 1500 && start - typing.length === typedEnd && !(/\s/.test(lastTyped) && /\S/.test(typing));
    lastTyped = typing ?? '';
    typedEnd = start;
    if (!joined) { undo.push({ text, sel: selection() }); if (undo.length > 300) undo.shift(); }
    redo = [];
    typed = typing != null ? now : 0;
    text = next;
    draw();
    select(start, end);
    onInput(text);
    redraw();
  }
  function back(from: Snap[], to: Snap[]) {
    const s = from.pop();
    if (!s) return;
    to.push({ text, sel: selection() });
    text = s.text;
    typed = 0;
    draw();
    select(...s.sel);
    onInput(text);
  }

  const onBefore = (e: InputEvent) => {
    const t = e.inputType;
    if (t === 'insertCompositionText' || e.isComposing) return;
    e.preventDefault();
    if (t === 'historyUndo') return back(undo, redo);
    if (t === 'historyRedo') return back(redo, undo);
    let [s, en] = selection();
    // A drop says where it lands; everything else acts on the selection.
    const r = t === 'insertFromDrop' ? e.getTargetRanges()[0] : undefined;
    if (r) s = en = offsetOf(r.startContainer, r.startOffset);
    let put = '';
    if (t === 'insertLineBreak' || t === 'insertParagraph') put = '\n';
    else if (t.startsWith('insert')) put = (e.data ?? e.dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
    else if (t.startsWith('delete')) { if (s === en) [s, en] = reach(t, s); }
    else return; // formatting and the like: nothing, in plain text
    change(text.slice(0, s) + put + text.slice(en), s + put.length, s + put.length, t === 'insertText' ? put : undefined);
  };
  /** What a delete key takes from the caret at `at`: a character, a word (⌥), or to the line's start or end (⌘). */
  function reach(kind: string, at: number): [number, number] {
    const back = /Backward/.test(kind);
    const lineStart = text.lastIndexOf('\n', at - 1) + 1;
    let lineEnd = text.indexOf('\n', at);
    if (lineEnd < 0) lineEnd = text.length;
    if (/Line/.test(kind)) return back ? [at === lineStart ? Math.max(0, at - 1) : lineStart, at] : [at, at === lineEnd ? Math.min(text.length, at + 1) : lineEnd];
    if (/Word/.test(kind)) {
      let i = at;
      if (back) { while (i > 0 && /\s/.test(text[i - 1]) && text[i - 1] !== '\n') i--; if (i === at && i > 0 && text[i - 1] === '\n') i--; else while (i > 0 && /[\p{L}\p{N}_']/u.test(text[i - 1])) i--; if (i === at) i = Math.max(0, at - 1); return [i, at]; }
      while (i < text.length && /\s/.test(text[i]) && text[i] !== '\n') i++;
      if (i === at && text[i] === '\n') i++; else while (i < text.length && /[\p{L}\p{N}_']/u.test(text[i])) i++;
      if (i === at) i = Math.min(text.length, at + 1);
      return [at, i];
    }
    if (back) return [Math.max(0, at - (/[\udc00-\udfff]/.test(text[at - 1] ?? '') ? 2 : 1)), at];
    return [at, Math.min(text.length, at + (/[\ud800-\udbff]/.test(text[at] ?? '') ? 2 : 1))];
  }
  /** Copying and cutting take the text itself (a list item's indent is not drawn as characters). */
  const onCopy = (e: ClipboardEvent) => {
    const [s, en] = selection();
    if (s === en || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text.slice(s, en));
    if (e.type === 'cut') change(text.slice(0, s) + text.slice(en), s, s);
  };
  /** What an input method (or anything else the box could not stop) left in the lines, read back into the text. */
  const resync = () => {
    const shown = [...el.childNodes].map((n) => (n.nodeName === 'BR' ? '' : n.textContent ?? ''));
    const old = text.split('\n');
    const next = shown.map((l, i) => (shown.length === old.length ? old[i].slice(0, hidden[i] ?? 0) : '') + l).join('\n');
    if (next === text) return;
    const was: Snap = { text, sel: kept ?? [text.length, text.length] };
    text = next;
    const at = selection();
    undo.push(was);
    redo = [];
    typed = 0;
    draw();
    select(...at);
    onInput(text);
  };
  const onInputEvent = (e: Event) => { if (!(e as InputEvent).isComposing) resync(); };
  const onKey = (e: KeyboardEvent) => {
    if (!e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'z') return;
    e.preventDefault();
    if (e.shiftKey) back(redo, undo); else back(undo, redo);
  };
  const onDown = () => { pointer = true; };
  const onUp = () => { pointer = false; };
  // Focused from the keyboard or by code, the caret goes back where it was (at first, the end), as a textarea's does.
  const onFocus = () => { if (!pointer) select(...(kept ?? [text.length, text.length])); pointer = false; };
  const onSel = () => { if (document.activeElement === el) { const sel = getSelection(); if (sel?.rangeCount && el.contains(sel.anchorNode)) kept = selection(); } drawSelection(); };
  el.addEventListener('beforeinput', onBefore);
  el.addEventListener('input', onInputEvent);
  el.addEventListener('compositionend', resync);
  el.addEventListener('keydown', onKey);
  el.addEventListener('copy', onCopy);
  el.addEventListener('cut', onCopy);
  el.addEventListener('mousedown', onDown);
  el.addEventListener('mouseup', onUp);
  el.addEventListener('focus', onFocus);
  document.addEventListener('selectionchange', onSel);
  el.addEventListener('scroll', redraw);
  el.addEventListener('blur', redraw);
  const sizes = new ResizeObserver(redraw);
  sizes.observe(el);
  Object.defineProperties(el, {
    value: { configurable: true, get: () => text },
    selectionStart: { configurable: true, get: () => selection()[0] },
    selectionEnd: { configurable: true, get: () => selection()[1] },
    setSelectionRange: { configurable: true, value: (a: number, b = a) => select(a, b) },
  });
  draw();

  return {
    el,
    get value() { return text; },
    selection, select, caretRect, onEdgeRow,
    set(next, undoable = true) {
      if (next === text) return;
      if (undoable) undo.push({ text, sel: selection() });
      redo = [];
      typed = 0;
      text = next;
      draw();
      select(text.length);
    },
    edit(next, start, end) { change(next, start, end); },
    destroy() {
      el.removeEventListener('beforeinput', onBefore);
      el.removeEventListener('input', onInputEvent);
      el.removeEventListener('compositionend', resync);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('copy', onCopy);
      el.removeEventListener('cut', onCopy);
      el.removeEventListener('mousedown', onDown);
      el.removeEventListener('mouseup', onUp);
      el.removeEventListener('focus', onFocus);
      document.removeEventListener('selectionchange', onSel);
      el.removeEventListener('scroll', redraw);
      el.removeEventListener('blur', redraw);
      sizes.disconnect();
      cancelAnimationFrame(selFrame);
      layer.remove();
    },
  };
}
