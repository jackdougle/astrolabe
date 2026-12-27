// Bullets inside a table's cells. A row of a Markdown table is one line of the file, so a cell cannot hold a list as
// such: its lines are parted by <br> (richBreaks.ts) and a bullet is a line that starts with "• ", which any other
// Markdown reader shows as just that. Here those lines are a real list, with the indents, nesting and keys every
// other list has. A bullet under another is set in by two no-break spaces for each step, and a further line of the
// same bullet (⇧Enter) by no-break spaces and no "•".
//
// "- " (or "* ") at the start of any line of a cell makes a bullet. Enter goes on to the next one, and on an empty one
// back to a plain line; ⌘Enter starts a new line below, bullet or plain. Tab with the caret where a bullet's words
// begin moves it in (⇧Tab out), and anywhere else in the cell goes on to the next cell.
import { InputRule, inputRules } from '@milkdown/kit/prose/inputrules';
import { Fragment } from '@milkdown/kit/prose/model';
import type { Node as PMNode, NodeType, ResolvedPos } from '@milkdown/kit/prose/model';
import { liftListItem, splitListItem } from '@milkdown/kit/prose/schema-list';
import { Selection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorState } from '@milkdown/kit/prose/state';
import { goToNextCell } from '@milkdown/kit/prose/tables';
import { tableCellSchema, tableHeaderSchema } from '@milkdown/kit/preset/gfm';
import type { MarkdownNode, SerializerState } from '@milkdown/kit/transformer';
import { $prose, $remark } from '@milkdown/kit/utils';
import type { Cmd } from './richEditing';
import { dropBlank, indentNotes, outdentNotes } from './richIndent';

// ---------------------------------------------------------------------------------------------------------
// In the file.

interface Md { type: string; value?: string; ordered?: boolean; spread?: boolean; children?: Md[] }
const NBSP = '\u00a0';
const BULLET = /^([\s\u00a0]*)•(?:[\s\u00a0]+|$)/;
const deep = (space: string) => Math.floor([...space].filter((ch) => ch === NBSP).length / 2);

/** A cell's words as blocks, when some of its lines are bullets: lists, and paragraphs for the lines between them. */
function blocksOf(inline: Md[]): Md[] | null {
  const lines: Md[][] = [[]];
  for (const node of inline) { if (node.type === 'break') lines.push([]); else lines[lines.length - 1].push(node); }
  const first = (line: Md[]) => (line[0]?.type === 'text' ? line[0].value ?? '' : '');
  if (!lines.some((line) => BULLET.test(first(line)))) return null;
  const out: Md[] = [];
  let open: Md[] = []; // the lists the last bullet is in, outermost first
  let words: Md[] | null = null; // of the last bullet, or of the paragraph being read
  const without = (line: Md[], n: number) => { const rest = first(line).slice(n); return rest ? [{ ...line[0], value: rest }, ...line.slice(1)] : line.slice(1); };
  for (const line of lines) {
    const m = BULLET.exec(first(line));
    if (m) {
      const depth = Math.min(deep(m[1]), open.length); // no more than one step under the bullet above
      open = open.slice(0, depth + 1);
      words = without(line, m[0].length);
      const item: Md = { type: 'listItem', spread: false, children: [{ type: 'paragraph', children: words }] };
      if (open[depth]) { open[depth].children!.push(item); continue; }
      const list: Md = { type: 'list', ordered: false, spread: false, children: [item] };
      if (depth) open[depth - 1].children!.at(-1)!.children!.push(list); else out.push(list);
      open.push(list);
      continue;
    }
    const more = open.length ? /^\u00a0+/.exec(first(line)) : null;
    if (more && words) { words.push({ type: 'break' }, ...without(line, more[0].length)); continue; }
    if (words && !open.length) { words.push({ type: 'break' }, ...line); continue; }
    open = [];
    words = [...line];
    out.push({ type: 'paragraph', children: words });
  }
  return out;
}
function readCells(node: Md) {
  if (node.type === 'tableCell') { const blocks = node.children && blocksOf(node.children); if (blocks) node.children = blocks; return; }
  node.children?.forEach(readCells);
}
/** Goes after `tableBreaks`, which makes breaks of the <br>s. */
const cellBullets = $remark('remarkCellBullets', () => () => (tree: unknown) => { readCells(tree as Md); });

/** Writes a cell as lines parted by breaks. Whatever else a bullet may have come to hold (by pasting) is written line
 *  by line too, so no words are lost. */
function writeCell(state: SerializerState, cell: PMNode) {
  let any = false;
  const line = (mark: string, words: Fragment) => {
    if (any) state.addNode('break');
    any = true;
    if (mark) state.addNode('text', undefined, mark);
    state.next(words);
  };
  const block = (node: PMNode, mark: string, rest: string, depth: number) => {
    if (node.type.spec.code) { node.textContent.split('\n').forEach((text, i) => line(i ? rest : mark, text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty)); return; }
    if (node.isTextblock) {
      let from = 0;
      let n = 0;
      node.forEach((child, at) => { if (child.type.name === 'hardbreak') { line(n++ ? rest : mark, node.content.cut(from, at)); from = at + child.nodeSize; } });
      line(n ? rest : mark, node.content.cut(from));
      return;
    }
    const list = node.type.name === 'bullet_list' || node.type.name === 'ordered_list';
    node.forEach((child, _at, i) => {
      if (list) {
        const pad = NBSP.repeat(depth * 2);
        const own = node.type.name === 'ordered_list' ? `${((node.attrs.order as number) ?? 1) + i}. ` : '• ';
        child.forEach((held, _p, k) => { block(held, k ? pad + NBSP + NBSP : pad + own, pad + NBSP + NBSP, depth + 1); });
      } else block(child, i ? rest : mark, rest, depth);
    });
  };
  cell.forEach((child) => { block(child, '', '', 0); });
}

const holding = <T extends { parseMarkdown: { match: (node: MarkdownNode) => boolean }; toMarkdown: { match: (node: PMNode) => boolean; runner: (state: SerializerState, node: PMNode) => void } }>(was: T): T => ({
  ...was,
  content: '(paragraph | bullet_list)+',
  parseMarkdown: {
    match: was.parseMarkdown.match,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runner: (state: any, node: MarkdownNode, type: NodeType) => {
      state.openNode(type, { alignment: node.align as string });
      if (node.children?.some((k) => k.type === 'list')) state.next(node.children);
      else state.openNode(type.schema.nodes.paragraph).next(node.children ?? []).closeNode();
      state.closeNode();
    },
  },
  toMarkdown: {
    match: was.toMarkdown.match,
    runner: (state: SerializerState, node: PMNode) => {
      if (node.childCount === 1 && node.firstChild!.type.name === 'paragraph') { was.toMarkdown.runner(state, node); return; }
      state.openNode('tableCell');
      writeCell(state, node);
      state.closeNode();
    },
  },
});

// ---------------------------------------------------------------------------------------------------------
// Typing.

/** How deep the cell around `$pos` is; 0 outside a table. */
export function cellDepth($pos: ResolvedPos) {
  for (let d = $pos.depth; d > 0; d--) if (/^table_(cell|header)$/.test($pos.node(d).type.name)) return d;
  return 0;
}
/** The bullet of a cell whose first line the caret is in. */
function bulletAt(state: EditorState) {
  const { $from } = state.selection;
  const d = $from.depth - 1;
  if (!cellDepth($from) || d < 1 || $from.node(d).type.name !== 'list_item' || $from.index(d) !== 0) return null;
  return { item: $from.node(d), depth: d };
}

const bulletRule = $prose(() => inputRules({ rules: [
  new InputRule(/(^|\ufffc)[-+*•]\s$/, (state, match, start, end) => {
    const $end = state.doc.resolve(end);
    const line = $end.parent;
    const { bullet_list: list, list_item: item, paragraph } = state.schema.nodes;
    // Only a line straight in the cell: one in a bullet already is one.
    if (line.type !== paragraph || !list || !item || cellDepth($end) !== $end.depth - 1) return null;
    const at = $end.start();
    if (match[1] && state.doc.nodeAt(start)?.type.name !== 'hardbreak') return null; // a picture, say
    let next = -1; // where the line after it starts, if there is one
    line.forEach((child, offset) => { if (next < 0 && offset >= end - at && child.type.name === 'hardbreak') next = offset; });
    const above = match[1] ? [paragraph.create(null, line.content.cut(0, start - at))] : [];
    const below = next >= 0 ? [paragraph.create(null, line.content.cut(next + 1))] : [];
    const bullet = list.create(null, item.create({ label: '•', listType: 'bullet', spread: false }, paragraph.create(null, line.content.cut(end - at, next >= 0 ? next : undefined))));
    const tr = state.tr.replaceWith($end.before(), $end.after(), [...above, bullet, ...below]);
    return tr.setSelection(TextSelection.create(tr.doc, $end.before() + (above[0]?.nodeSize ?? 0) + 3));
  }),
] }));

/** Enter in a cell's bullet: the next bullet, or out of the list from an empty one. (On a plain line Enter leaves the table.) */
export const cellEnter: Cmd = (state, dispatch) => {
  const here = bulletAt(state);
  if (!here) return false;
  const { $from, empty } = state.selection;
  if (empty && !$from.parent.content.size && here.item.childCount === 1) return liftListItem(here.item.type)(state, dispatch);
  return splitListItem(here.item.type)(state, dispatch);
};

/** ⌘Enter on a plain line of a cell: a new line below it. (In a bullet, `lineBelow` makes the next bullet.) */
export const cellLineBelow: Cmd = (state, dispatch) => {
  const { $head } = state.selection;
  const br = state.schema.nodes.hardbreak;
  if (!(state.selection instanceof TextSelection) || !br || !$head.parent.isTextblock || cellDepth($head) !== $head.depth - 1 || $head.depth < 2) return false;
  let end = $head.parent.content.size;
  $head.parent.forEach((child, offset) => { if (child.type === br && offset >= $head.parentOffset && offset < end) end = offset; });
  if (dispatch) {
    const at = $head.start() + end;
    const tr = state.tr.insert(at, br.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  }
  return true;
};

/** Backspace where a line of a cell begins: a bullet goes back to a plain line (or a step out), and a plain line under
 *  a list joins the end of the bullet above. */
export const cellBackspace: Cmd = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const cell = cellDepth($from);
  if (!cell || !empty || $from.parentOffset > 0) return false;
  const here = bulletAt(state);
  if (here) {
    const blank = !$from.parent.content.size && here.item.childCount === 1;
    const top = $from.pos - $from.start(cell) === $from.depth - cell; // the first line of the cell
    if (blank && !top) return dropBlank(state, dispatch);
    return liftListItem(here.item.type)(state, dispatch);
  }
  if ($from.depth !== cell + 1 || $from.index(cell) === 0 || !$from.parent.content.size) return false;
  const above = Selection.findFrom(state.doc.resolve($from.before()), -1, true);
  if (!above) return false;
  if (dispatch) {
    const tr = state.tr.delete($from.before(), $from.after()).insert(above.head, $from.parent.content);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, above.head)).scrollIntoView());
  }
  return true;
};

/** Tab and ⇧Tab in a cell that has bullets. Null where the key is not a cell's to take (no bullets around the caret). */
export const cellTab = (dir: 1 | -1): Cmd => (state, dispatch, ) => {
  const { $from, empty } = state.selection;
  const cell = cellDepth($from);
  if (!cell || $from.depth <= cell + 1) return false;
  if (!empty || $from.parentOffset === 0) {
    let moved = false;
    (dir > 0 ? indentNotes : outdentNotes)(state, (tr) => { moved = true; dispatch?.(tr); });
    if (moved) return true;
  }
  goToNextCell(dir)(state, dispatch);
  return true;
};

export const cellLists = [
  tableCellSchema.extendSchema((was) => (ctx) => holding(was(ctx))),
  tableHeaderSchema.extendSchema((was) => (ctx) => holding(was(ctx))),
  cellBullets,
  bulletRule,
].flat();
