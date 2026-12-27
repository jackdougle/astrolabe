// Line breaks inside a table cell. A row is one line of the file, so a cell holding several lines (a short list, say)
// writes each break as <br>, which other Markdown readers show as a new line too. Remark reads <br> as a bit of inline
// HTML; `remarkCellBreaks` makes it a real break, and the serializer writes a break in a cell back as <br>. (Its own
// way is a space there, which ran the lines together.) Outside tables nothing changes.
import { $remark } from '@milkdown/kit/utils';

interface Md { type: string; value?: string; children?: Md[] }

function cellBreaks(node: Md, inCell: boolean) {
  if (!node.children) return;
  const cell = inCell || node.type === 'tableCell';
  if (cell) node.children = node.children.map((k) => (k.type === 'html' && /^<br\s*\/?>$/i.test(k.value ?? '') ? { type: 'break' } : k));
  node.children.forEach((k) => cellBreaks(k, cell));
}
export const tableBreaks = $remark('remarkCellBreaks', () => () => (tree: unknown) => { cellBreaks(tree as Md, false); });

/** For remark-stringify's handlers: wraps the usual one for a break. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const breakHandler = (usual: any) => (node: any, parent: any, state: any, info: any) => (state.stack.includes('tableCell') ? '<br>' : usual ? usual(node, parent, state, info) : '\\\n');
