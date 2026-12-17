export type LayoutNode =
  | { type: 'leaf'; pane: string }
  | { type: 'split'; id: string; dir: 'row' | 'col'; ratio: number; a: LayoutNode; b: LayoutNode };

export interface Rect { x: number; y: number; w: number; h: number }
export interface PaneRect { pane: string; rect: Rect }
export interface DividerRect { id: string; dir: 'row' | 'col'; rect: Rect; region: Rect }

// Rects are percentages of the tab area, so panes keep stable DOM positions
// (and their terminals keep running) however the tree is rearranged.
export function computeLayout(node: LayoutNode, rect: Rect = { x: 0, y: 0, w: 100, h: 100 }, panes: PaneRect[] = [], dividers: DividerRect[] = []) {
  if (node.type === 'leaf') { panes.push({ pane: node.pane, rect }); return { panes, dividers }; }
  if (node.dir === 'row') {
    const wa = rect.w * node.ratio;
    computeLayout(node.a, { ...rect, w: wa }, panes, dividers);
    computeLayout(node.b, { ...rect, x: rect.x + wa, w: rect.w - wa }, panes, dividers);
    dividers.push({ id: node.id, dir: 'row', rect: { x: rect.x + wa, y: rect.y, w: 0, h: rect.h }, region: rect });
  } else {
    const ha = rect.h * node.ratio;
    computeLayout(node.a, { ...rect, h: ha }, panes, dividers);
    computeLayout(node.b, { ...rect, y: rect.y + ha, h: rect.h - ha }, panes, dividers);
    dividers.push({ id: node.id, dir: 'col', rect: { x: rect.x, y: rect.y + ha, w: rect.w, h: 0 }, region: rect });
  }
  return { panes, dividers };
}

/** Each topmost editor starts a stretch of the header. Tabs below it follow in top-to-bottom order. */
export function editorHeaderColumns(root: LayoutNode) {
  const { panes } = computeLayout(root);
  const columns = panes.filter(({ rect }) => rect.y === 0).sort((a, b) => a.rect.x - b.rect.x)
    .map(({ pane, rect }) => ({ pane, x: rect.x, w: rect.w, editors: [pane] }));
  const below = panes.filter(({ rect }) => rect.y > 0).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  for (const { pane, rect } of below) {
    const mid = rect.x + rect.w / 2;
    (columns.find((col) => mid >= col.x && mid < col.x + col.w) ?? columns.at(-1))?.editors.push(pane);
  }
  return columns;
}

export function leaves(node: LayoutNode, out: string[] = []): string[] {
  if (node.type === 'leaf') out.push(node.pane); else { leaves(node.a, out); leaves(node.b, out); }
  return out;
}

/** Every pane shown the same size: each split's line goes where its two sides' share of panes along it puts it
 *  (three terminals side by side get a third each). Panes `shown` leaves out take no room; a split with nothing
 *  shown on one side keeps its line. */
export function evenOut(node: LayoutNode, shown: (pane: string) => boolean = () => true): LayoutNode {
  const span = (n: LayoutNode, dir: 'row' | 'col'): number => {
    if (n.type === 'leaf') return shown(n.pane) ? 1 : 0;
    const a = span(n.a, dir), b = span(n.b, dir);
    return n.dir === dir ? a + b : Math.max(a, b);
  };
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === 'leaf') return n;
    const a = span(n.a, n.dir), b = span(n.b, n.dir);
    return { ...n, ratio: a && b ? a / (a + b) : n.ratio, a: walk(n.a), b: walk(n.b) };
  };
  return walk(node);
}

export function replaceLeaf(node: LayoutNode, pane: string, make: (leaf: LayoutNode) => LayoutNode): LayoutNode {
  if (node.type === 'leaf') return node.pane === pane ? make(node) : node;
  return { ...node, a: replaceLeaf(node.a, pane, make), b: replaceLeaf(node.b, pane, make) };
}

export function removeLeaf(node: LayoutNode, pane: string): LayoutNode | null {
  if (node.type === 'leaf') return node.pane === pane ? null : node;
  const a = removeLeaf(node.a, pane);
  const b = removeLeaf(node.b, pane);
  if (!a) return b;
  if (!b) return a;
  return { ...node, a, b };
}

/** The tree with only the panes that pass `keep` (the rest give their space to their neighbours), or null when none do. */
export function keepLeaves(node: LayoutNode, keep: (pane: string) => boolean): LayoutNode | null {
  if (node.type === 'leaf') return keep(node.pane) ? node : null;
  const a = keepLeaves(node.a, keep);
  const b = keepLeaves(node.b, keep);
  if (!a) return b;
  if (!b) return a;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export function setRatio(node: LayoutNode, id: string, ratio: number): LayoutNode {
  if (node.type === 'leaf') return node;
  if (node.id === id) return { ...node, ratio };
  return { ...node, a: setRatio(node.a, id, ratio), b: setRatio(node.b, id, ratio) };
}

export function findSplit(node: LayoutNode, id: string): Extract<LayoutNode, { type: 'split' }> | null {
  if (node.type === 'leaf') return null;
  if (node.id === id) return node;
  return findSplit(node.a, id) ?? findSplit(node.b, id);
}

/** Each pane under a node, with the share of the node's width and height it takes. */
export function leafShares(node: LayoutNode, fw = 1, fh = 1, out: { pane: string; fw: number; fh: number }[] = []) {
  if (node.type === 'leaf') { out.push({ pane: node.pane, fw, fh }); return out; }
  if (node.dir === 'row') { leafShares(node.a, fw * node.ratio, fh, out); leafShares(node.b, fw * (1 - node.ratio), fh, out); }
  else { leafShares(node.a, fw, fh * node.ratio, out); leafShares(node.b, fw, fh * (1 - node.ratio), out); }
  return out;
}

const holds = (node: LayoutNode, pane: string) => leaves(node).includes(pane);

export type Edge = 'left' | 'right' | 'top' | 'bottom';

/** True when two trees arrange the same panes the same way, whatever their sizes. */
function sameShape(a: LayoutNode, b: LayoutNode): boolean {
  if (a.type === 'leaf' || b.type === 'leaf') return a.type === 'leaf' && b.type === 'leaf' && a.pane === b.pane;
  return a.dir === b.dir && sameShape(a.a, b.a) && sameShape(a.b, b.b);
}

/** Puts an arrangement that is not in the tree yet against one edge of `target`, sharing its space half and half
 *  (against that edge of the whole tree when `target` is null). */
export function addNode(root: LayoutNode, added: LayoutNode, target: string | null, edge: Edge, id: string): LayoutNode {
  const first = edge === 'left' || edge === 'top';
  const beside = (n: LayoutNode): LayoutNode => ({ type: 'split', id, dir: edge === 'left' || edge === 'right' ? 'row' : 'col', ratio: 0.5, a: first ? added : n, b: first ? n : added });
  return target ? replaceLeaf(root, target, beside) : beside(root);
}

/** Puts a pane that is not in the tree yet against one edge of `target` (see `addNode`). */
export function addLeaf(root: LayoutNode, pane: string, target: string | null, edge: Edge, id: string): LayoutNode {
  return addNode(root, { type: 'leaf', pane }, target, edge, id);
}

/** Takes `pane` out of the tree and puts it against one edge of `target` (see `addLeaf`).
 *  Returns the tree it was given when nothing would move. */
export function moveLeaf(root: LayoutNode, pane: string, target: string | null, edge: Edge, id: string): LayoutNode {
  if (pane === target || !holds(root, pane)) return root;
  const rest = removeLeaf(root, pane);
  if (!rest || (target && !holds(rest, target))) return root;
  const next = addLeaf(rest, pane, target, edge, id);
  return sameShape(next, root) ? root : next;
}

/** Where a pane sits: the panes it shares a split with, the side of them it is on, and its share of the split.
 *  Null when it is the whole tree. */
export interface Spot { sib: string[]; edge: Edge; ratio: number }
export function spotOf(node: LayoutNode, pane: string): Spot | null {
  if (node.type === 'leaf') return null;
  const row = node.dir === 'row';
  if (node.a.type === 'leaf' && node.a.pane === pane) return { sib: leaves(node.b), edge: row ? 'left' : 'top', ratio: node.ratio };
  if (node.b.type === 'leaf' && node.b.pane === pane) return { sib: leaves(node.a), edge: row ? 'right' : 'bottom', ratio: node.ratio };
  return spotOf(node.a, pane) ?? spotOf(node.b, pane);
}

/** Puts `added` back where a pane was (`spotOf`): against the same panes, on the same side, at the same share.
 *  When those panes have since been rearranged, against the first of them still there; when none are, against that edge of the whole tree. */
export function putBack(root: LayoutNode, added: LayoutNode, spot: Spot | null, id: string): LayoutNode {
  if (!spot) return addNode(root, added, null, 'right', id);
  const first = spot.edge === 'left' || spot.edge === 'top';
  const want = [...spot.sib].sort().join(' ');
  let done = false;
  const walk = (n: LayoutNode): LayoutNode => {
    if (done) return n;
    if (leaves(n).sort().join(' ') === want) {
      done = true;
      return { type: 'split', id, dir: across(spot.edge) ? 'row' : 'col', ratio: spot.ratio, a: first ? added : n, b: first ? n : added };
    }
    return n.type === 'split' ? { ...n, a: walk(n.a), b: walk(n.b) } : n;
  };
  const next = walk(root);
  if (done) return next;
  const here = leaves(root).filter((p) => spot.sib.includes(p));
  return addNode(root, added, here.length ? (first ? here[0] : here[here.length - 1]) : null, spot.edge, id);
}

export const opposite = (e: Edge): Edge => (e === 'left' ? 'right' : e === 'right' ? 'left' : e === 'top' ? 'bottom' : 'top');
export const across = (e: Edge) => e === 'left' || e === 'right';

/** The side of a box a point is nearest, going by its diagonals: they cut the box into four triangles, one per side. */
export function sideAt(r: Rect, x: number, y: number): Edge {
  const dx = (x - r.x) / (r.w || 1) - 0.5;
  const dy = (y - r.y) / (r.h || 1) - 0.5;
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'top' : 'bottom';
}

/** Where the terminals' area and the editors' area sit in the window, in percent of it, when both are open: the
 *  editors are on `side` and the terminals take `ratio` of the way across (or down). `cut` is the line between them. */
export function areaRects(both: boolean, ratio: number, side: Edge): { term: Rect; editor: Rect; cut: { dir: 'row' | 'col'; at: number } | null } {
  const all = { x: 0, y: 0, w: 100, h: 100 };
  if (!both) return { term: all, editor: all, cut: null };
  const t = ratio * 100;
  if (side === 'left') return { editor: { ...all, w: 100 - t }, term: { ...all, x: 100 - t, w: t }, cut: { dir: 'row', at: 100 - t } };
  if (side === 'right') return { term: { ...all, w: t }, editor: { ...all, x: t, w: 100 - t }, cut: { dir: 'row', at: t } };
  if (side === 'top') return { editor: { ...all, h: 100 - t }, term: { ...all, y: 100 - t, h: t }, cut: { dir: 'col', at: 100 - t } };
  return { term: { ...all, h: t }, editor: { ...all, y: t, h: 100 - t }, cut: { dir: 'col', at: t } };
}
