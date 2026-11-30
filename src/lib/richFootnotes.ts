// Footnotes in a rendered note: [^1] in the text is a small raised number, and "[^1]: words" is the footnote itself,
// set a point smaller than the text under a dividing line. A click on a number goes to its footnote; resting the
// pointer on it shows the footnote in a box beside it. Numbers count the order the footnotes are first referred to.
import { footnoteDefinitionSchema, footnoteReferenceSchema } from '@milkdown/kit/preset/gfm';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import { DOMSerializer } from '@milkdown/kit/prose/model';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose, $view } from '@milkdown/kit/utils';
import { appInfo, dirname } from './api';
import { openLink } from './links';

const REF = 'footnote_reference';
const DEF = 'footnote_definition';
const same = (label: string) => label.toLowerCase();

/** The labels a text writes footnotes for. */
export function definedLabels(md: string) {
  return new Set([...md.matchAll(/^ {0,3}\[\^([^\]\s]+)\]:/gm)].map((m) => same(m[1])));
}
/** A block read on its own does not know the footnotes written elsewhere, and Markdown reads "[^1]" with no footnote
 *  as plain characters. These are the labels to stand in for while `md` is read: the ones it refers to that are
 *  numbers or are written somewhere in the note (`known`), and are not written in `md` itself. */
export function missingLabels(md: string, known: Set<string>) {
  const own = definedLabels(md);
  const out = new Set<string>();
  for (const m of md.matchAll(/(?<!\\)\[\^([^\]\s]+)\]/g)) if (!own.has(same(m[1])) && (/^\d+$/.test(m[1]) || known.has(same(m[1])))) out.add(m[1]);
  return [...out];
}
/** The blocks of `md`, read with footnotes standing in for the `missing` ones (which are then left out again). */
export function readBlocks(md: string, missing: string[], parse: (md: string) => PMNode) {
  const doc = parse(missing.length ? `${md.replace(/\s*$/, '')}\n\n${missing.map((label) => `[^${label}]: x`).join('\n\n')}\n` : md);
  const out: PMNode[] = [];
  doc.forEach((node) => { out.push(node); });
  if (missing.length) out.splice(out.length - missing.length, missing.length);
  return out;
}

/** The number a new footnote takes: one past the highest number used as a label in `text`. */
export function nextLabel(text: string) {
  let n = 0;
  for (const m of text.matchAll(/\[\^(\d+)\]/g)) n = Math.max(n, Number(m[1]));
  return String(n + 1);
}

/** ⌥⌘F in a rendered note: the next number goes in after the caret (or the selection), its footnote goes at the end
 *  of the note, and the caret goes into it. */
export function insertFootnote(view: EditorView) {
  const { state } = view;
  const ref = state.schema.nodes[REF];
  const def = state.schema.nodes[DEF];
  if (!ref || !def || state.selection.$to.parent.type.spec.code) return false;
  let used = '';
  state.doc.descendants((node) => { if (node.type === ref || node.type === def) used += `[^${node.attrs.label}]`; return true; });
  const label = nextLabel(used + state.doc.textContent);
  const tr = state.tr.insert(state.selection.to, ref.create({ label }));
  // After the last block that holds anything (the empty lines at the very end stay below it).
  let end = tr.doc.content.size;
  for (let i = tr.doc.childCount - 1; i >= 0; i--) {
    const node = tr.doc.child(i);
    if (!(node.type.name === 'paragraph' && !node.content.size)) break;
    end -= node.nodeSize;
  }
  tr.insert(end, def.create({ label }, state.schema.nodes.paragraph.create()));
  tr.setSelection(TextSelection.create(tr.doc, end + 2));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

export function footnoteNumbers(doc: PMNode) {
  const numbers = new Map<string, number>();
  const add = (label: string) => { if (!numbers.has(same(label))) numbers.set(same(label), numbers.size + 1); };
  // References first, in reading order (those inside footnotes after those in the text), then footnotes nothing refers to.
  doc.descendants((node) => { if (node.type.name === DEF) return false; if (node.type.name === REF) add(node.attrs.label); return true; });
  doc.descendants((node) => { if (node.type.name === REF) add(node.attrs.label); return true; });
  doc.descendants((node) => { if (node.type.name === DEF) add(node.attrs.label); return true; });
  return numbers;
}

/** The footnotes in the order of their numbers, as a Google Doc keeps them: the note's own footnote blocks change
 *  places among themselves (each place stays where it is), and a caret in one goes with it. Null when in order. */
export function sortFootnotes(state: EditorState) {
  const slots: { pos: number; node: PMNode }[] = [];
  state.doc.forEach((node, pos) => { if (node.type.name === DEF) slots.push({ pos, node }); });
  if (slots.length < 2) return null;
  const numbers = footnoteNumbers(state.doc);
  const num = (n: PMNode) => numbers.get(same(n.attrs.label)) ?? Infinity;
  const wanted = [...slots].sort((a, b) => num(a.node) - num(b.node));
  if (wanted.every((w, i) => w === slots[i])) return null;
  const tr = state.tr;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (wanted[i] !== slots[i]) tr.replaceWith(slots[i].pos, slots[i].pos + slots[i].node.nodeSize, wanted[i].node);
  }
  const starts: number[] = [];
  tr.doc.forEach((node, pos) => { if (node.type.name === DEF) starts.push(pos); });
  const follow = (pos: number) => {
    const k = slots.findIndex((s) => pos > s.pos && pos < s.pos + s.node.nodeSize);
    return k < 0 ? null : starts[wanted.indexOf(slots[k])] + (pos - slots[k].pos);
  };
  const { head, anchor } = state.selection;
  const to = follow(head);
  if (to !== null && starts.length === slots.length) {
    const from = follow(anchor);
    try { tr.setSelection(TextSelection.create(tr.doc, from ?? to, to)); } catch { /* left where the steps put it */ }
  }
  return tr;
}

function findDefinition(doc: PMNode, label: string) {
  let found: { pos: number; node: PMNode } | null = null;
  doc.descendants((node, pos) => { if (!found && node.type.name === DEF && same(node.attrs.label) === same(label)) found = { pos, node }; return !found; });
  return found as { pos: number; node: PMNode } | null;
}

function decorate(doc: PMNode) {
  const numbers = footnoteNumbers(doc);
  const decos: Decoration[] = [];
  let first = true;
  doc.descendants((node, pos, parent, index) => {
    if (node.type.name !== REF && node.type.name !== DEF) return true;
    const n = numbers.get(same(node.attrs.label))!;
    let cls = '';
    if (node.type.name === DEF && first) {
      first = false;
      // The line goes over the first footnote, unless a rule written in the file is already there.
      let i = index - 1;
      while (parent && i >= 0 && parent.child(i).type.name === 'paragraph' && !parent.child(i).content.size) i -= 1;
      if (!(parent && i >= 0 && parent.child(i).type.name === 'hr')) cls = 'fn-first';
    }
    decos.push(Decoration.node(pos, pos + node.nodeSize, cls ? { class: cls } : {}, { footnote: n }));
    return true;
  });
  return DecorationSet.create(doc, decos);
}

const numberIn = (decorations: readonly Decoration[]) => decorations.find((d) => d.spec.footnote)?.spec.footnote as number | undefined;

const referenceView = $view(footnoteReferenceSchema.node, () => (node, _view, _getPos, decorations) => {
  const dom = document.createElement('sup');
  dom.className = 'fn-ref';
  const show = (decos: readonly Decoration[]) => {
    dom.dataset.label = node.attrs.label;
    const text = String(numberIn(decos) ?? node.attrs.label);
    if (dom.textContent !== text) dom.textContent = text;
  };
  show(decorations);
  return {
    dom,
    update(next, decos) { if (next.type !== node.type) return false; node = next; show(decos); return true; },
    ignoreMutation: () => true,
  };
});

const definitionView = $view(footnoteDefinitionSchema.node, () => (node, _view, _getPos, decorations) => {
  const dom = document.createElement('div');
  dom.className = 'fn-def';
  const num = document.createElement('span');
  num.className = 'fn-num';
  num.contentEditable = 'false';
  const body = document.createElement('div');
  body.className = 'fn-body';
  dom.append(num, body);
  const show = (decos: readonly Decoration[]) => {
    dom.dataset.label = node.attrs.label;
    const text = `${numberIn(decos) ?? node.attrs.label}.`;
    if (num.textContent !== text) num.textContent = text;
  };
  show(decorations);
  return {
    dom, contentDOM: body,
    update(next, decos) { if (next.type !== node.type) return false; node = next; show(decos); return true; },
    ignoreMutation: (m) => m.target === num || num.contains(m.target) || (m.type === 'attributes' && m.target === dom),
  };
});

// The box a number shows while the pointer is on it (or on the box).
function popup(view: EditorView) {
  let box: HTMLElement | null = null;
  let anchor: HTMLElement | null = null;
  let timer = 0;
  const shut = () => {
    window.clearTimeout(timer);
    window.removeEventListener('scroll', onScroll, true);
    box?.remove(); box = null; anchor = null;
  };
  const onScroll = (e: Event) => { if (!box?.contains(e.target as Node)) shut(); };
  const later = () => { window.clearTimeout(timer); timer = window.setTimeout(shut, 160); };
  const stay = () => window.clearTimeout(timer);
  const show = (ref: HTMLElement) => {
    stay();
    if (anchor === ref) return;
    shut();
    const found = findDefinition(view.state.doc, ref.dataset.label ?? '');
    anchor = ref;
    box = document.createElement('div');
    box.className = 'fn-pop';
    const inner = document.createElement('div');
    inner.className = 'rich';
    if (found && found.node.textContent.trim()) {
      inner.append(DOMSerializer.fromSchema(view.state.schema).serializeFragment(found.node.content));
      const numbers = footnoteNumbers(view.state.doc);
      inner.querySelectorAll<HTMLElement>('sup[data-label]').forEach((sup) => { sup.textContent = String(numbers.get(same(sup.dataset.label!)) ?? sup.dataset.label); });
    } else inner.textContent = found ? 'This footnote is empty.' : `No footnote is written for [^${ref.dataset.label}].`;
    box.append(inner);
    box.addEventListener('mouseenter', stay);
    box.addEventListener('mouseleave', later);
    box.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a');
      if (!a) return;
      e.preventDefault();
      const file = view.dom.closest<HTMLElement>('[data-file]')?.dataset.file;
      void openLink(a.getAttribute('href') ?? '', file ? dirname(file) : appInfo.home);
    });
    document.body.append(box);
    // Above the number, or below it when there is no room above.
    const r = ref.getBoundingClientRect();
    const w = box.offsetWidth; const h = box.offsetHeight;
    box.style.left = `${Math.round(Math.max(8, Math.min(r.left - 14, window.innerWidth - w - 8)))}px`;
    box.style.top = `${Math.round(r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6)}px`;
    window.addEventListener('scroll', onScroll, true);
  };
  return { show, later, shut };
}

/** Backspace at the start of a footnote: the first press picks the whole footnote, the next deletes it (and with it its
 *  number in the text). An empty one goes at once. */
export function footnoteBackspace(state: EditorState, dispatch?: (tr: Transaction) => void) {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset > 0 || $from.depth < 2) return false;
  const def = $from.node($from.depth - 1);
  if (def.type.name !== DEF || $from.index($from.depth - 1) > 0) return false;
  const pos = $from.before($from.depth - 1);
  if (dispatch) {
    if (!def.textContent.trim() && def.childCount === 1) dispatch(state.tr.delete(pos, pos + def.nodeSize).scrollIntoView());
    else dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
  }
  return true;
}

function labelsIn(doc: PMNode) {
  const refs = new Map<string, number>();
  const defs = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === REF) refs.set(same(node.attrs.label), (refs.get(same(node.attrs.label)) ?? 0) + 1);
    else if (node.type.name === DEF) defs.add(same(node.attrs.label));
    return true;
  });
  return { refs, defs };
}
/** A footnote and its number go together: deleting the last number of a footnote deletes the footnote, and deleting a
 *  footnote deletes its numbers. The second deletion is part of the first edit, so one undo brings both back. */
function linkedDeletes(trs: readonly Transaction[], old: EditorState, state: EditorState) {
  if (!trs.some((tr) => tr.docChanged)) return null;
  const was = labelsIn(old.doc);
  if (!was.refs.size && !was.defs.size) return null;
  const now = labelsIn(state.doc);
  const lostRefs = [...was.refs.keys()].filter((l) => !now.refs.has(l) && now.defs.has(l));
  const lostDefs = [...was.defs].filter((l) => !now.defs.has(l) && now.refs.has(l));
  if (!lostRefs.length && !lostDefs.length) return null;
  const gone: { from: number; to: number }[] = [];
  state.doc.descendants((node, pos) => {
    const l = node.type.name === REF || node.type.name === DEF ? same(node.attrs.label) : null;
    if (l && ((node.type.name === DEF && lostRefs.includes(l)) || (node.type.name === REF && lostDefs.includes(l)))) { gone.push({ from: pos, to: pos + node.nodeSize }); return false; }
    return true;
  });
  if (!gone.length) return null;
  const tr = state.tr;
  for (const g of gone.reverse()) tr.delete(g.from, g.to);
  return tr;
}

const key = new PluginKey<DecorationSet>('astrolabe-footnotes');
const footnotePlugin = $prose(() => {
  let pop: ReturnType<typeof popup> | null = null;
  const refAt = (event: Event) => (event.target as HTMLElement).closest?.<HTMLElement>('sup.fn-ref') ?? null;
  const numAt = (event: Event) => (event.target as HTMLElement).closest?.<HTMLElement>('.fn-num') ?? null;
  const flash = (dom: HTMLElement) => {
    dom.scrollIntoView({ block: 'center', behavior: 'smooth' });
    dom.animate([{ background: 'color-mix(in srgb, var(--accent) 22%, transparent)' }, { background: 'transparent' }], { duration: 1400, easing: 'ease-in' });
  };
  let back = { label: '', next: 0 }; // a footnote referred to more than once: each press on its number goes to the next place
  return new Plugin<DecorationSet>({
    key,
    state: { init: (_c, state) => decorate(state.doc), apply: (tr, set) => (tr.docChanged ? decorate(tr.doc) : set) },
    view: (view) => { pop = popup(view); return { update: (v, prev) => { if (v.state.doc !== prev.doc) pop?.shut(); }, destroy: () => pop?.shut() }; },
    props: {
      decorations: (state) => key.getState(state),
      handleDOMEvents: {
        mouseover: (_view, event) => { const ref = refAt(event); if (ref) pop?.show(ref); return false; },
        mouseout: (_view, event) => { if (refAt(event)) pop?.later(); return false; },
        // A press on a number goes to its footnote, and leaves the caret where it was.
        mousedown: (view, event) => {
          // A press on a footnote's own number goes back up to where the text refers to it.
          const num = numAt(event);
          if (num && event.button === 0 && !event.shiftKey) {
            const label = same(num.closest<HTMLElement>('.fn-def')?.dataset.label ?? '');
            const places: number[] = [];
            view.state.doc.descendants((node, pos) => { if (node.type.name === DEF) return false; if (node.type.name === REF && same(node.attrs.label) === label) places.push(pos); return true; });
            view.state.doc.descendants((node, pos) => { if (node.type.name === REF && same(node.attrs.label) === label && !places.includes(pos)) places.push(pos); return true; });
            if (!places.length) return false;
            event.preventDefault();
            if (back.label !== label) back = { label, next: 0 };
            const dom = view.nodeDOM(places[back.next % places.length]) as HTMLElement | null;
            back.next += 1;
            if (dom) flash(dom);
            return true;
          }
          const ref = refAt(event);
          if (!ref || event.button !== 0 || event.shiftKey) return false;
          event.preventDefault();
          pop?.shut();
          const found = findDefinition(view.state.doc, ref.dataset.label ?? '');
          const dom = found ? (view.nodeDOM(found.pos) as HTMLElement | null) : null;
          if (dom) flash(dom);
          return true;
        },
      },
    },
    // Footnotes typed here: "[^1]" becomes a number once the caret is past it, and one opening a line with ": "
    // after it becomes the footnote itself.
    appendTransaction(trs, old, state) {
      if (trs.some((tr) => isHistoryTransaction(tr) || tr.getMeta('addToHistory') === false)) return null;
      const linked = linkedDeletes(trs, old, state);
      if (linked) return linked;
      const sorted = trs.some((tr) => tr.docChanged) ? sortFootnotes(state) : null;
      if (sorted) return sorted;
      const refType = state.schema.nodes[REF];
      const defType = state.schema.nodes[DEF];
      const moved = !state.selection.eq(old.selection);
      if (!trs.some((tr) => tr.docChanged) && !moved) return null;
      const { $head } = state.selection;
      const block = $head.parent;
      if (!block.isTextblock || block.type.spec.code) return null;
      const start = $head.start();
      const first = block.firstChild;
      // The footnote itself: a paragraph of the note's own (not one in a list or a footnote).
      if ($head.depth === 1 && block.type.name === 'paragraph' && first) {
        let label: string | null = null;
        let cut = 0;
        if (first.type === refType && block.childCount > 1) {
          const m = /^:[ \u00a0]/.exec(block.child(1).text ?? '');
          if (m) { label = first.attrs.label; cut = first.nodeSize + m[0].length; }
        } else {
          const m = /^\[\^([^\]\s]+)\]:[ \u00a0]/.exec(first.text ?? '');
          if (m) { label = m[1]; cut = m[0].length; }
        }
        if (label !== null && $head.parentOffset >= cut) {
          const from = $head.before();
          const para = block.type.create(null, block.content.cut(cut));
          const tr = state.tr.replaceWith(from, $head.after(), defType.create({ label }, para));
          return tr.setSelection(TextSelection.create(tr.doc, from + 2 + $head.parentOffset - cut));
        }
      }
      let text = '';
      block.forEach((kid) => { text += kid.isText ? kid.text : '\0'.repeat(kid.nodeSize); });
      const hits: { from: number; to: number; label: string }[] = [];
      for (const m of text.matchAll(/(?<!\\)\[\^([^\]\s\0]+)\](?![:(])/g)) {
        const from = start + m.index!;
        const to = from + m[0].length;
        if ($head.pos < to && $head.pos > from) continue; // still being written
        if (!/^\d+$/.test(m[1]) && !findDefinition(state.doc, m[1])) continue;
        if (state.doc.rangeHasMark(from, to, state.schema.marks.inlineCode)) continue;
        hits.push({ from, to, label: m[1] });
      }
      if (!hits.length) return null;
      const tr = state.tr;
      for (const hit of hits.reverse()) tr.replaceWith(hit.from, hit.to, refType.create({ label: hit.label }));
      return tr;
    },
  });
});

export const footnotes = [referenceView, definitionView, footnotePlugin];
