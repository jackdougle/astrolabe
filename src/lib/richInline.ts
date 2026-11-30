// Markdown's own marks typed in the rendered view, however they are typed. The preset's rules only see a mark
// closed by the last character typed (`code` typed left to right); here a pair is made whole by any edit: `` typed
// first and the words put between, * typed before words that already end in one, ~~ around words. Words between a
// pair get what it stands for: `code`, **bold** or __bold__, *italic* or _italic_, ~~struck through~~.
// When the pair is finished from inside (the caret just before its closer) the caret stays in what it makes, so
// the words carry on in code, bold, and so on, until the closer is typed again or → steps out.
// ``` then Enter makes a code block, and ``` on its own last line, then Enter, ends one.
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { Mark, MarkType, Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import type { Command, EditorState, Transaction } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

// In the order they are tried: code first, since nothing inside code is anything else; then the doubled marks
// before the single ones they contain. An underscore inside a word (snake_case) is only an underscore.
const RULES: { re: RegExp; mark: string; size: number }[] = [
  { re: /(?<![`\\])`([^`\n￼]+)`(?!`)/g, mark: 'inlineCode', size: 1 },
  { re: /(?<![*\\])\*\*(?![\s*])([^*\n￼]*?[^\s*\\￼])\*\*(?!\*)/g, mark: 'strong', size: 2 },
  { re: /(?<![_\\\p{L}\p{N}])__(?![\s_])([^_\n￼]*?[^\s_\\￼])__(?![_\p{L}\p{N}])/gu, mark: 'strong', size: 2 },
  { re: /(?<![~\\])~~(?![\s~])([^~\n￼]*?[^\s~\\￼])~~(?!~)/g, mark: 'strike_through', size: 2 },
  { re: /(?<![*\\])\*(?![\s*])([^*\n￼]*?[^\s*\\￼])\*(?!\*)/g, mark: 'emphasis', size: 1 },
  { re: /(?<![_\\\p{L}\p{N}])_(?![\s_])([^_\n￼]*?[^\s_\\￼])_(?![_\p{L}\p{N}])/gu, mark: 'emphasis', size: 1 },
];

/** Where the caret carries on in a mark just made: up to `end`, and with the closer that ends it. */
interface Live { mark: string; end: number; closer: string }
interface InlineState { live: Live | null; out: { char: string; at: number } | null }
const key = new PluginKey<InlineState>('astrolabe-inline-marks');

interface Hit { from: number; to: number; size: number; type: MarkType; closer: string }

/** The pairs in `block` (starting at `start`) that reach the edited stretch from..to. */
function pairsIn(state: EditorState, block: PMNode, start: number, from: number, to: number) {
  const hits: Hit[] = [];
  if (block.type.spec.code) return hits;
  let text = '';
  block.forEach((kid) => { text += kid.isText ? kid.text! : '￼'.repeat(kid.nodeSize); });
  for (const rule of RULES) {
    const type = state.schema.marks[rule.mark];
    if (!type) continue;
    for (const m of text.matchAll(rule.re)) {
      const a = start + m.index!;
      const b = a + m[0].length;
      if (b < from || a > to) continue;
      if (hits.some((h) => a < h.to && b > h.from)) continue;
      // Already code (or the pair's own characters are): left as it is.
      let code = false;
      block.nodesBetween(m.index!, m.index! + m[0].length, (node) => { if (node.marks.some((mk) => mk.type.spec.code)) code = true; });
      if (code) continue;
      hits.push({ from: a, to: b, size: rule.size, type, closer: m[0].slice(-rule.size) });
    }
  }
  return hits;
}

function without(marks: readonly Mark[], type: MarkType) { return marks.filter((mk) => mk.type !== type); }

export const inlineMarks = $prose(() => new Plugin<InlineState>({
  key,
  state: {
    init: () => ({ live: null, out: null }),
    apply(tr, value, _old, state) {
      const meta = tr.getMeta(key) as Partial<InlineState> | undefined;
      if (meta) return { live: meta.live ?? null, out: meta.out ?? null };
      const head = state.selection.empty ? state.selection.head : -1;
      let live = value.live;
      if (live) {
        const end = tr.mapping.map(live.end, 1);
        live = head === end ? { ...live, end } : null;
      }
      const out = value.out && !tr.docChanged && head === value.out.at ? value.out : null;
      return live === value.live && out === value.out ? value : { live, out };
    },
  },
  appendTransaction(trs, old, state) {
    if (!trs.some((tr) => tr.docChanged)) return null;
    if (trs.some((tr) => isHistoryTransaction(tr) || tr.getMeta('addToHistory') === false || tr.getMeta(key) || ['paste', 'drop'].includes(tr.getMeta('uiEvent')))) return null;
    const { doc, selection } = state;
    const from = old.doc.content.findDiffStart(doc.content);
    if (from == null) return null;
    const to = Math.max(from, old.doc.content.findDiffEnd(doc.content)?.b ?? from);
    const hits: Hit[] = [];
    doc.nodesBetween(Math.max(0, from - 1), Math.min(to + 1, doc.content.size), (node, pos) => {
      if (!node.isTextblock) return true;
      hits.push(...pairsIn(state, node, pos + 1, from, to));
      return false;
    });
    const head = selection.empty ? selection.head : -1;
    if (!hits.length) {
      // Words typed on in a mark that does not run on by itself (code) are kept in it.
      const live = key.getState(state)?.live;
      const type = live && state.schema.marks[live.mark];
      if (!live || !type || head !== live.end || type.isInSet(state.storedMarks ?? [])) return null;
      return state.tr.setStoredMarks(type.create().addToSet(selection.$head.marks()));
    }
    hits.sort((x, y) => y.from - x.from);
    const tr = state.tr;
    let live: Live | null = null;
    let after: MarkType | null = null;
    for (const h of hits) {
      const inner = h.to - h.size;
      if (head === inner) live = { mark: h.type.name, end: 0, closer: h.closer };
      else if (head === h.to) after = h.type;
      tr.delete(inner, h.to);
      tr.addMark(h.from + h.size, inner, h.type.create());
      tr.delete(h.from, h.from + h.size);
    }
    const $head = tr.selection.$head;
    if (live) live.end = $head.pos;
    if (live) tr.setStoredMarks(state.schema.marks[live.mark].create().addToSet($head.marks()));
    else if (after) tr.setStoredMarks(without($head.marks(), after));
    return tr.setMeta(key, { live, out: null });
  },
  props: {
    handleTextInput(view, from, to, text) {
      const st = key.getState(view.state);
      if (!st || from !== to) return false;
      const { live, out } = st;
      // The closer typed at the end of the words steps out of the mark.
      if (live && from === live.end && text === live.closer[0]) {
        const type = view.state.schema.marks[live.mark];
        const tr = view.state.tr.setStoredMarks(without(view.state.selection.$head.marks(), type));
        view.dispatch(tr.setMeta(key, { live: null, out: live.closer.length > 1 ? { char: live.closer[1], at: from } : null }));
        return true;
      }
      if (out && from === out.at && text === out.char) {
        view.dispatch(view.state.tr.setStoredMarks(view.state.storedMarks ?? view.state.selection.$head.marks()).setMeta(key, { live: null, out: null }));
        return true;
      }
      return false;
    },
    handleKeyDown(view, event) {
      if (event.key !== 'ArrowRight' || event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return false;
      const live = key.getState(view.state)?.live;
      if (!live || view.state.selection.head !== live.end) return false;
      const type = view.state.schema.marks[live.mark];
      view.dispatch(view.state.tr.setStoredMarks(without(view.state.selection.$head.marks(), type)).setMeta(key, { live: null, out: null }));
      return true;
    },
  },
}));

/** ``` (and a language, if any) on a line of its own, then Enter: the line becomes a code block. */
export const fenceEnter: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  const code = state.schema.nodes.code_block;
  if (!empty || !code || $head.parent.type.name !== 'paragraph' || $head.parentOffset !== $head.parent.content.size) return false;
  const m = /^```([\w+#.-]*)$/.exec($head.parent.textContent);
  if (!m || !$head.node($head.depth - 1).canReplaceWith($head.index($head.depth - 1), $head.index($head.depth - 1) + 1, code)) return false;
  if (dispatch) {
    const tr: Transaction = state.tr.delete($head.start(), $head.end()).setBlockType($head.start(), $head.start(), code, { language: m[1] });
    dispatch(tr.setSelection(TextSelection.create(tr.doc, $head.start())).scrollIntoView());
  }
  return true;
};

/** In a code block, ``` alone on its last line, then Enter: the line goes and the caret steps out below. */
export const fenceExit: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  const para = state.schema.nodes.paragraph;
  if (!empty || !$head.parent.type.spec.code || $head.parentOffset !== $head.parent.content.size) return false;
  const text = $head.parent.textContent;
  const m = /(^|\n)```[ \t]*$/.exec(text);
  if (!m) return false;
  if (dispatch) {
    const cut = $head.start() + m.index;
    const tr = state.tr.delete(cut, $head.end());
    const below = tr.mapping.map($head.after());
    tr.insert(below, para.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, below + 1)).scrollIntoView());
  }
  return true;
};
