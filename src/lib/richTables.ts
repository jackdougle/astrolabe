// Tables in a rendered note. Hovering a table shows a grip beside the row and above the column under the pointer:
// a click on one picks that whole row or column, ⇧-click or a drag along the grips takes in more, and ⌫ or Delete
// then removes what is picked. Right-clicking a cell offers inserting and deleting rows and columns.
//
// /table then Enter makes a table (/table 4x3 for 4 columns and 3 rows, the header row counted).
//
// Dragging the line on a column's right makes the column wider or narrower. The table grows with it as far as the
// note's right edge, and from there the columns after it make room, so a drag never makes a table that has to be
// scrolled. Double-clicking the line (or the menu's Reset Column Widths) lets the words set the widths again. The
// widths are not in the file, which has no place for them, but kept by the app (tableWidths.ts).
//
// A table takes no more than the text's width by itself, however much is in it: its columns share the width, each
// getting at least room for a few letters (`--cap` in styles.css). Only when there are too many columns for even that
// is it wider than the page, and then the table scrolls sideways in a box of its own and the note stays put.
//
// Cells are never merged: a GFM table in the file has one cell per column in every row and no way to write a
// cell spanning two, so a merge could not be saved without losing the Markdown.
import { $prose } from '@milkdown/kit/utils';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import type { EditorView, NodeView, ViewMutationRecord } from '@milkdown/kit/prose/view';
import { Fragment } from '@milkdown/kit/prose/model';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { CellSelection, TableMap } from '@milkdown/kit/prose/tables';
import { api } from './api';
import { cellDepth } from './richCells';
import { keepWidths, keptWidths, onWidths, tellWidths } from './tableWidths';

interface Found { pos: number; node: PMNode; map: TableMap }

/** The table holding `pos`, if any. */
function tableAt(state: EditorState, pos: number): Found | null {
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name === 'table') return { pos: $pos.before(d), node, map: TableMap.get(node) };
  }
  return null;
}

/** The rows and columns the selection covers in its table (a caret counts as its one cell). */
function picked(state: EditorState) {
  const sel = state.selection;
  const t = tableAt(state, sel.from);
  if (!t) return null;
  const start = t.pos + 1;
  let rect: { left: number; right: number; top: number; bottom: number };
  if (sel instanceof CellSelection) rect = t.map.rectBetween(sel.$anchorCell.pos - start, sel.$headCell.pos - start);
  else {
    const $from = sel.$from;
    let cellPos = -1;
    for (let d = $from.depth; d > 0; d--) if (/^table_(cell|header)$/.test($from.node(d).type.name)) { cellPos = $from.before(d); break; }
    if (cellPos < 0) return null;
    rect = t.map.findCell(cellPos - start);
  }
  const wholeRows = sel instanceof CellSelection && rect.left === 0 && rect.right === t.map.width;
  const wholeCols = sel instanceof CellSelection && rect.top === 0 && rect.bottom === t.map.height;
  return { t, rect, wholeRows, wholeCols };
}

const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

// ---------------------------------------------------------------------------------------------------------
// How wide the columns are.

const pathOf = (view: EditorView) => (view.dom.closest('[data-file]') as HTMLElement | null)?.dataset.file ?? '';
const columns = (table: PMNode) => table.firstChild?.childCount ?? 0;
const headerOf = (table: PMNode) => { const words: string[] = []; table.firstChild?.forEach((cell) => { words.push(cell.textContent.trim()); }); return words; };
/** What each of the note's tables, in order, is kept under. */
function namesOf(tables: PMNode[]) {
  const seen = new Map<string, number>();
  return tables.map((table) => { const words = headerOf(table).join(' | '); const n = seen.get(words) ?? 0; seen.set(words, n + 1); return `${n} ${words}`; });
}
/** Whether `now` is `was` after an edit, rather than another table put in its place: at most one header cell differs, or no other row does. */
function sameTable(was: PMNode, now: PMNode) {
  if (columns(was) !== columns(now)) return false;
  const a = headerOf(was), b = headerOf(now);
  if (a.filter((words, i) => words !== b[i]).length <= 1) return true;
  const rows = (table: PMNode) => { let text = ''; table.forEach((row, _at, i) => { if (i) text += `${row.textContent}\n`; }); return text; };
  return rows(was) === rows(now);
}

/** The widths a table had when it was last shown, or is to have once it is: how they get through a change of its
 *  columns, and through undoing one. */
const carried = new WeakMap<PMNode, number[]>();
const boxes = new WeakMap<Element, TableBox>();
const boxOf = (table: Element) => (table.parentElement ? boxes.get(table.parentElement) : undefined);
const boxesIn = (view: EditorView) => [...view.dom.querySelectorAll('.table-box')].map((dom) => boxes.get(dom)).filter((box) => !!box);

/** A table in the note, in a box, which is what scrolls when the table is too wide for the page. */
class TableBox implements NodeView {
  dom = document.createElement('div');
  contentDOM = document.createElement('tbody');
  table = document.createElement('table');
  /** Each column's, in ems of the table's text. Null while the words set them. */
  widths: number[] | null = null;
  private cols = document.createElement('colgroup');
  constructor(public node: PMNode, private view: EditorView, getPos: () => number | undefined) {
    this.dom.className = 'table-box';
    this.table.append(this.cols, this.contentDOM);
    this.dom.append(this.table);
    boxes.set(this.dom, this);
    this.show(carried.get(node) ?? this.kept(getPos()));
  }
  /** The widths the app has kept for this table, which starts at `at` (without it, wherever the table now is). */
  kept(at?: number) {
    const all = keptWidths(pathOf(this.view));
    if (!Object.keys(all).length) return null;
    const found: PMNode[] = [];
    let i = -1;
    this.view.state.doc.descendants((node, pos) => {
      if (node.type !== this.node.type) return !node.isTextblock;
      if (at == null ? i < 0 && node === this.node : pos === at) i = found.length;
      found.push(node);
      return false;
    });
    const own = i < 0 ? undefined : all[namesOf(found)[i]];
    return own?.length === columns(this.node) ? own : null;
  }
  show(widths: number[] | null) {
    this.widths = widths;
    if (widths) carried.set(this.node, widths); else carried.delete(this.node);
    this.dom.style.setProperty('--cols', String(columns(this.node)));
    this.dom.classList.toggle('is-many', columns(this.node) > MANY);
    this.dom.classList.toggle('is-set', !!widths);
    const total = widths?.reduce((a, b) => a + b, 0) ?? 0;
    this.table.style.width = widths ? `${total.toFixed(3)}em` : '';
    // Shares of the whole, so that a page too narrow for the table narrows every column alike.
    this.cols.replaceChildren(...(widths ?? []).map((w) => { const col = document.createElement('col'); col.style.width = `${((w / total) * 100).toFixed(3)}%`; return col; }));
    this.dom.dispatchEvent(new Event('scroll')); // the drawn caret and selection follow, as when the box scrolls
  }
  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    const was = this.node;
    this.node = node;
    const widths = node === was || sameTable(was, node) ? this.widths : carried.get(node) ?? this.kept();
    if (widths !== this.widths || columns(node) !== columns(was)) this.show(widths);
    else if (widths) carried.set(node, widths);
    return true;
  }
  // The box, the columns and their widths are drawn here, not typed: the editor is not to read them back as an edit.
  ignoreMutation(mutation: ViewMutationRecord) { return mutation.type !== 'selection' && !this.contentDOM.contains(mutation.target); }
}

/** Keeps the widths of every table in the note as they now are. */
function keepAll(view: EditorView) {
  const path = pathOf(view);
  const all = boxesIn(view);
  const names = namesOf(all.map((box) => box.node));
  if (path) keepWidths(path, Object.fromEntries(all.flatMap((box, i) => (box.widths ? [[names[i], box.widths]] : []))));
}

/** Widths given by hand (or taken away again), here and wherever else the note is shown. */
function setWidths(view: EditorView, box: TableBox, widths: number[] | null) { box.show(widths); keepAll(view); tellWidths(pathOf(view)); }

/** Column `c` of columns `w` px wide, its right edge moved by `by`. The rest keep their widths while the table has
 *  room to grow, up to `room`; then the columns after it narrow, as far as `least`. (One already too wide for the
 *  page scrolls as it is, and may grow.) */
export function resized(w: number[], c: number, by: number, room: number, least: number) {
  const out = [...w];
  const total = w.reduce((a, b) => a + b, 0);
  let want = Math.max(Math.min(w[c], least), w[c] + by);
  let short = total > room + 1 ? 0 : want - (room - (total - w[c]));
  for (let i = c + 1; i < w.length && short > 0; i++) { const give = Math.min(short, w[i] - Math.min(w[i], least)); out[i] -= give; short -= give; }
  if (short > 0) want = Math.max(w[c], want - short);
  out[c] = want;
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Rows and columns.

/** Writes the table back from a grid of cells: the first row is the header row, the rest body rows. A table
 *  needs a body row, so one of empty cells is added when none is left. Returns false when the grid is empty. */
function rebuild(state: EditorState, t: Found, grid: PMNode[][], caret: { row: number; col: number }, widths = carried.get(t.node)): Transaction | null {
  const s = state.schema.nodes;
  const tr = state.tr;
  if (!grid.length || !grid[0].length) {
    tr.delete(t.pos, t.pos + t.node.nodeSize);
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(t.pos, tr.doc.content.size))));
    return tr.scrollIntoView();
  }
  const as = (cell: PMNode, type: typeof s.table_cell) => (cell.type === type ? cell : type.create(cell.attrs, cell.content, cell.marks));
  if (grid.length === 1) grid.push(grid[0].map((c) => s.table_cell.createAndFill({ alignment: c.attrs.alignment })!));
  const rows = grid.map((cells, i) => (i === 0
    ? s.table_header_row.create(null, cells.map((c) => as(c, s.table_header)))
    : s.table_row.create(null, cells.map((c) => as(c, s.table_cell)))));
  const table = t.node.type.create(t.node.attrs, rows);
  if (widths) carried.set(table, widths);
  tr.replaceWith(t.pos, t.pos + t.node.nodeSize, table);
  const row = Math.min(caret.row, rows.length - 1);
  const col = Math.min(caret.col, rows[0].childCount - 1);
  let at = t.pos + 1;
  for (let r = 0; r < row; r++) at += rows[r].nodeSize;
  at += 1;
  for (let c = 0; c < col; c++) at += rows[row].child(c).nodeSize;
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
  return tr.scrollIntoView();
}

const gridOf = (table: PMNode) => { const g: PMNode[][] = []; table.forEach((row) => { const r: PMNode[] = []; row.forEach((c) => r.push(c)); g.push(r); }); return g; };
const blank = (state: EditorState, like: PMNode) => state.schema.nodes.table_cell.createAndFill({ alignment: like.attrs.alignment })!;

type Cmd = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;

/** Deletes the picked rows (`'rows'`), columns (`'cols'`), or whichever the selection covers whole. */
export const deletePicked = (what?: 'rows' | 'cols' | 'table'): Cmd => (state, dispatch) => {
  const p = picked(state);
  if (!p) return false;
  const kind = what ?? (p.wholeRows && p.wholeCols ? 'table' : p.wholeRows ? 'rows' : p.wholeCols ? 'cols' : null);
  if (!kind) return false;
  const { t, rect } = p;
  let grid = gridOf(t.node);
  if (kind === 'table') grid = [];
  else if (kind === 'rows') grid = grid.filter((_, r) => r < rect.top || r >= rect.bottom);
  else grid = grid.map((row) => row.filter((_, c) => c < rect.left || c >= rect.right));
  const caret = kind === 'rows' ? { row: Math.max(0, rect.top - (rect.top >= grid.length ? 1 : 0)), col: rect.left } : { row: rect.top, col: Math.max(0, Math.min(rect.left, (grid[0]?.length ?? 1) - 1)) };
  const widths = carried.get(t.node);
  const tr = rebuild(state, t, grid, caret, kind === 'cols' ? widths?.filter((_, c) => c < rect.left || c >= rect.right) : widths);
  if (!tr) return false;
  dispatch?.(tr);
  return true;
};

/** Inserts a row above or below, or a column left or right, of the picked cells. */
export const insertAt = (where: 'above' | 'below' | 'left' | 'right'): Cmd => (state, dispatch) => {
  const p = picked(state);
  if (!p) return false;
  const { t, rect } = p;
  const grid = gridOf(t.node);
  let caret: { row: number; col: number };
  let widths = carried.get(t.node);
  if (where === 'above' || where === 'below') {
    const at = where === 'above' ? rect.top : rect.bottom;
    grid.splice(at, 0, grid[0].map((c) => blank(state, c)));
    caret = { row: at, col: rect.left };
  } else {
    const at = where === 'left' ? rect.left : rect.right;
    for (const row of grid) row.splice(at, 0, state.schema.nodes.table_cell.createAndFill({ alignment: null })!); // no alignment of its own, like a column typed in the file
    caret = { row: rect.top, col: at };
    if (widths) widths = [...widths.slice(0, at), widths[where === 'left' ? at : at - 1], ...widths.slice(at)]; // as wide as the one it is put beside
  }
  const tr = rebuild(state, t, grid, caret, widths);
  if (!tr) return false;
  dispatch?.(tr);
  return true;
};

/** "/table" on a line of its own, then Enter: an empty table in its place, the caret in its first cell. */
export const tableEnter: Cmd = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const { table, table_header_row: headRow, table_row: row, table_header: head, table_cell: cell, paragraph } = state.schema.nodes;
  const m = /^\/table(?:\s+(\d{1,2})\s*[x×*]\s*(\d{1,3}))?$/i.exec($from.parent.textContent.trim());
  if (!m || !empty || !table || $from.parent.type !== paragraph || cellDepth($from)) return false;
  const cols = Math.max(1, Number(m[1] ?? 3));
  const rows = Math.max(2, Number(m[2] ?? 3)); // the header row and at least one more
  const of = (type: typeof cell) => Array.from({ length: cols }, () => type.createAndFill({ alignment: null })!);
  const made = table.create(null, [headRow.create(null, of(head)), ...Array.from({ length: rows - 1 }, () => row.create(null, of(cell)))]);
  let d = $from.depth; // of the block the table takes the place of
  let blocks: PMNode[] = [made];
  let before = 0;
  if ($from.node(d - 1).type.name === 'list_item' && $from.index(d - 1) === 0) {
    // A list item starts with words, not a table: the table goes between the items before it and those after.
    const item = $from.node(d - 1), list = $from.node(d - 2), i = $from.index(d - 2);
    d -= 2;
    const part = (a: number, b: number) => { const items: PMNode[] = []; for (let k = a; k < b; k++) items.push(list.child(k)); return items.length ? [list.type.create(typeof list.attrs.order === 'number' ? { ...list.attrs, order: list.attrs.order + (a ? a - 1 : 0) } : list.attrs, items)] : []; };
    const held: PMNode[] = [];
    item.forEach((child, _at, k) => { if (k) held.push(child); });
    const first = part(0, i);
    before = first[0]?.nodeSize ?? 0;
    blocks = [...first, made, ...held, ...part(i + 1, list.childCount)];
  }
  const holder = $from.node(d - 1), index = $from.index(d - 1);
  // With a line under it to go on from, when it would be the last thing in the note.
  if (holder.type === state.schema.topNodeType && index === holder.childCount - 1 && blocks.at(-1) === made) blocks.push(paragraph.create());
  if (!holder.canReplace(index, index + 1, Fragment.from(blocks))) return false;
  if (dispatch) {
    const tr = state.tr.replaceWith($from.before(d), $from.after(d), blocks);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve($from.before(d) + before + 1))).scrollIntoView());
  }
  return true;
};

/** Picks whole rows `a`..`b` or whole columns `a`..`b` of the table at `tablePos`. */
function pick(view: EditorView, tablePos: number, axis: 'row' | 'col', a: number, b: number) {
  const table = view.state.doc.nodeAt(tablePos);
  if (!table) return;
  const map = TableMap.get(table);
  const start = tablePos + 1;
  // The first cell of each row, or the top cell of each column; the selection widens them to whole rows or columns.
  const cell = (i: number) => start + (axis === 'row' ? map.map[i * map.width] : map.map[i]);
  const $a = view.state.doc.resolve(cell(a));
  const $b = view.state.doc.resolve(cell(b));
  const sel = axis === 'row' ? CellSelection.rowSelection($a, $b) : CellSelection.colSelection($a, $b);
  view.dispatch(view.state.tr.setSelection(sel));
  view.focus();
}

const GRIP = 'table-grip';
const MANY = 14; // columns: with more, no page is wide enough for them all
const NEAR = 5; // px either side of a column's edge that count as on it

export const tables = $prose(() => new Plugin({
  props: {
    nodeViews: { table: (node, view, getPos) => new TableBox(node, view, getPos) },
    handleKeyDown(view, event) {
      if ((event.key !== 'Backspace' && event.key !== 'Delete') || event.metaKey || event.altKey || event.ctrlKey) return false;
      if (!(view.state.selection instanceof CellSelection)) return false;
      return deletePicked()(view.state, view.dispatch);
    },
    handleDOMEvents: {
      contextmenu(view, event) {
        const cell = (event.target as HTMLElement).closest?.('td, th');
        if (!cell || !view.dom.contains(cell) || !api.app.menu) return false;
        event.preventDefault();
        let pos: number;
        try { pos = view.posAtDOM(cell, 0); } catch { return true; }
        const sel = view.state.selection;
        const inside = sel instanceof CellSelection && sel.ranges.some((r) => pos >= r.$from.pos && pos <= r.$to.pos);
        if (!inside) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))));
        const p = picked(view.state);
        if (!p) return true;
        const rows = p.rect.bottom - p.rect.top, cols = p.rect.right - p.rect.left;
        const box = boxOf(cell.closest('table')!);
        const n = (k: number, one: string) => (k > 1 ? `${k} ${one}s` : one);
        void api.app.menu([
          { id: 'above', label: 'Insert Row Above' }, { id: 'below', label: 'Insert Row Below' },
          { id: 'left', label: 'Insert Column Left' }, { id: 'right', label: 'Insert Column Right' },
          null,
          { id: 'rows', label: `Delete ${n(rows, 'Row')}` }, { id: 'cols', label: `Delete ${n(cols, 'Column')}` },
          { id: 'table', label: 'Delete Table' },
          ...(box?.widths ? [null, { id: 'fit', label: 'Reset Column Widths' }] : []),
        ]).then((choice) => {
          if (!choice) return;
          if (choice === 'fit') { if (box) setWidths(view, box, null); return; }
          const run = choice === 'rows' || choice === 'cols' || choice === 'table' ? deletePicked(choice) : insertAt(choice as 'above');
          run(view.state, view.dispatch);
          view.focus();
        });
        return true;
      },
    },
  },
  view(view) {
    // Two grips, fixed to the window, follow the pointer over a table: one left of the row, one above the column.
    const row = document.createElement('div');
    const col = document.createElement('div');
    row.className = `${GRIP} is-row`; col.className = `${GRIP} is-col`;
    row.title = 'Select row (⇧-click or drag for more), then ⌫ to delete';
    col.title = 'Select column (⇧-click or drag for more), then ⌫ to delete';
    // And a line on the edge of a column, there while the pointer is on it, to drag the column by.
    const edge = document.createElement('div');
    edge.className = 'table-edge';
    document.body.append(row, col, edge);
    let over: { table: HTMLTableElement; tablePos: number; r: number; c: number } | null = null;
    let drag: { axis: 'row' | 'col'; from: number; tablePos: number } | null = null;
    let at: { box: TableBox; c: number } | null = null; // the column whose edge the line is on
    let sizing: { x: number; scrolled: number; from: number[]; room: number; least: number; em: number; now: number[] | null } | null = null;
    const hideEdge = () => { if (!sizing) { edge.classList.remove('is-on'); at = null; } };
    const hide = () => { hideEdge(); row.classList.remove('is-on'); col.classList.remove('is-on'); over = null; };

    const locate = (cell: Element) => {
      const table = cell.closest('table') as HTMLTableElement | null;
      if (!table || !view.dom.contains(table)) return null;
      const tr = cell.parentElement as HTMLTableRowElement;
      const r = [...table.querySelectorAll('tr')].indexOf(tr);
      const c = [...tr.children].indexOf(cell);
      let tablePos: number;
      try {
        const t = tableAt(view.state, view.posAtDOM(cell, 0));
        if (!t) return null;
        tablePos = t.pos;
      } catch { return null; }
      return { table, tablePos, r, c, cell: cell as HTMLElement, tr };
    };

    const marked = () => {
      const sel = view.state.selection;
      const p = sel instanceof CellSelection ? picked(view.state) : null;
      row.classList.toggle('is-picked', !!p?.wholeRows && !!over && over.r >= p.rect.top && over.r < p.rect.bottom);
      col.classList.toggle('is-picked', !!p?.wholeCols && !!over && over.c >= p.rect.left && over.c < p.rect.right);
    };

    const scroller = view.dom.closest('.markdown');
    /** Where the table shows: its own place, less what its box or the note has scrolled out of sight. */
    const seen = (table: HTMLElement) => {
      const t = table.getBoundingClientRect(), b = table.parentElement!.getBoundingClientRect(), page = scroller?.getBoundingClientRect() ?? b;
      return { left: Math.max(t.left, b.left), right: Math.min(t.right, b.right), top: Math.max(t.top, page.top), bottom: Math.min(t.bottom, page.bottom) };
    };
    const edges = (table: HTMLTableElement) => {
      const cells = [...(table.querySelector('tr')?.children ?? [])].map((c) => c.getBoundingClientRect().right);
      if (cells.length) cells[cells.length - 1] = table.getBoundingClientRect().right;
      return cells;
    };
    const putEdge = () => {
      if (!at) return;
      const s = seen(at.box.table);
      const x = edges(at.box.table)[at.c];
      edge.style.cssText = `left:${x - 1.5}px;top:${s.top}px;height:${Math.max(0, s.bottom - s.top)}px`;
      edge.classList.toggle('is-on', x >= s.left - 1 && x <= s.right + 1);
    };
    /** Puts the line on the column edge the pointer is on, if it is on one. */
    const findEdge = (e: MouseEvent, table: HTMLTableElement | null | undefined) => {
      const box = table && view.dom.contains(table) ? boxOf(table) : undefined;
      if (!table || !box || !view.editable || e.buttons) { hideEdge(); return; }
      const s = seen(table);
      const c = e.clientY >= s.top && e.clientY <= s.bottom && e.clientX <= s.right + NEAR ? edges(table).findIndex((x) => Math.abs(e.clientX - x) <= NEAR) : -1;
      if (c < 0) { hideEdge(); return; }
      at = { box, c };
      putEdge();
    };
    const startSizing = (e: MouseEvent) => {
      if (!at || e.button !== 0) return;
      e.preventDefault();
      const { dom, table } = at.box;
      const left = table.getBoundingClientRect().left;
      const xs = edges(table);
      const em = parseFloat(getComputedStyle(table).fontSize);
      dom.style.width = '100vw'; // as wide as it may be (its max-width in styles.css)
      const room = dom.clientWidth;
      dom.style.width = '';
      sizing = { x: e.clientX, scrolled: dom.scrollLeft, from: xs.map((x, i) => x - (i ? xs[i - 1] : left)), room, least: em * 2.5 + 24, em, now: null };
      row.classList.remove('is-on'); col.classList.remove('is-on');
      edge.classList.add('is-held');
      document.body.classList.add('is-resizing');
    };
    const size = (e: MouseEvent) => {
      if (!at || !sizing) return;
      const by = e.clientX - sizing.x + at.box.dom.scrollLeft - sizing.scrolled;
      if (!sizing.now && Math.abs(by) < 2) return; // a click, so far
      sizing.now = resized(sizing.from, at.c, by, sizing.room, sizing.least).map((w) => Math.round((w / sizing!.em) * 1000) / 1000);
      at.box.show(sizing.now);
      putEdge();
    };
    const endSizing = () => {
      if (!sizing) return;
      const { now } = sizing;
      sizing = null;
      edge.classList.remove('is-held');
      document.body.classList.remove('is-resizing');
      if (at && now) setWidths(view, at.box, now);
    };
    const fit = (e: MouseEvent) => {
      e.preventDefault();
      if (!at) return;
      setWidths(view, at.box, null);
      hideEdge();
    };
    edge.addEventListener('mousedown', startSizing);
    edge.addEventListener('dblclick', fit);
    // Dragged in another view of this note: the same here.
    const offWidths = onWidths((path, here) => {
      if (path !== pathOf(view)) return;
      for (const box of boxesIn(view)) { const kept = box.kept(); if ((kept || here) && String(kept) !== String(box.widths)) box.show(kept); }
    });

    const move = (e: MouseEvent) => {
      if (sizing) { if (e.buttons & 1) size(e); else endSizing(); return; }
      const target = e.target as HTMLElement;
      if (target === row || target === col) return;
      if (!drag) findEdge(e, target === edge ? at?.box.table : (target.closest?.('table') as HTMLTableElement | null) ?? over?.table);
      if (target === edge) return;
      const cell = target.closest?.('td, th');
      if (drag) {
        const to = cell && locate(cell);
        if (to && to.tablePos === drag.tablePos) pick(view, drag.tablePos, drag.axis, drag.from, drag.axis === 'row' ? to.r : to.c);
        return;
      }
      if (!cell || !view.editable) {
        // Keep the grips while the pointer crosses the gap between the table and them.
        if (over) {
          const b = over.table.getBoundingClientRect();
          if (e.clientX < b.left - 26 || e.clientX > b.right + 4 || e.clientY < b.top - 24 || e.clientY > b.bottom + 4) hide();
        }
        return;
      }
      const here = locate(cell);
      if (!here) { hide(); return; }
      over = { table: here.table, tablePos: here.tablePos, r: here.r, c: here.c };
      const tb = here.table.getBoundingClientRect();
      const s = seen(here.table);
      const rb = here.tr.getBoundingClientRect();
      const cb = here.cell.getBoundingClientRect();
      const left = Math.max(cb.left, s.left), right = Math.min(cb.right, s.right);
      row.style.cssText = `left:${s.left - 14}px;top:${rb.top + 3}px;height:${Math.max(8, rb.height - 6)}px`;
      col.style.cssText = `top:${tb.top - 13}px;left:${left + 3}px;width:${Math.max(8, right - left - 6)}px`;
      row.classList.add('is-on'); col.classList.add('is-on');
      marked();
    };

    const down = (axis: 'row' | 'col') => (e: MouseEvent) => {
      if (!over || e.button !== 0) return;
      e.preventDefault();
      const i = axis === 'row' ? over.r : over.c;
      const sel = view.state.selection;
      let from = i;
      if (e.shiftKey && sel instanceof CellSelection) {
        const p = picked(view.state);
        if (p && p.t.pos === over.tablePos) from = axis === 'row' ? (i >= p.rect.top ? p.rect.top : p.rect.bottom - 1) : (i >= p.rect.left ? p.rect.left : p.rect.right - 1);
      }
      pick(view, over.tablePos, axis, from, i);
      drag = { axis, from, tablePos: over.tablePos };
      marked();
    };
    const up = () => { drag = null; endSizing(); };
    const onRow = down('row'), onCol = down('col');
    row.addEventListener('mousedown', onRow);
    col.addEventListener('mousedown', onCol);
    // A right-click on a grip opens the same menu as a cell, for the picked rows or columns.
    const menu = (e: MouseEvent) => {
      if (!over) return;
      e.preventDefault();
      const cell = over.table.querySelectorAll('tr')[over.r]?.children[over.c];
      cell?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
    };
    row.addEventListener('contextmenu', menu);
    col.addEventListener('contextmenu', menu);
    document.addEventListener('mousemove', move, true);
    document.addEventListener('mouseup', up, true);
    let had = false; // whether any table had widths, at the last edit
    const scrolled = () => { if (!sizing) hide(); };
    scroller?.addEventListener('scroll', scrolled, { passive: true, capture: true }); // the note, or a table's own box
    return {
      update: (_view, prev) => {
        if (over && !view.dom.contains(over.table)) hide(); else marked();
        if (at && !view.dom.contains(at.box.dom)) { endSizing(); hideEdge(); }
        // An edit can change what a table with widths is kept under (its header's words), or take it away.
        if (prev.doc === view.state.doc) return;
        const some = boxesIn(view).some((box) => box.widths);
        if (some || had) keepAll(view);
        had = some;
      },
      destroy: () => {
        endSizing();
        row.remove(); col.remove(); edge.remove();
        offWidths();
        document.removeEventListener('mousemove', move, true);
        document.removeEventListener('mouseup', up, true);
        scroller?.removeEventListener('scroll', scrolled, { capture: true });
      },
    };
  },
}));
