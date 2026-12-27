// Lists in the AI sidebar's text boxes, kept like a note's: ⇥ and ⇧⇥ nest a list item and bring it back out, ⇧↩ starts
// the next item (on an empty one it steps out a level, or ends the list), and numbers count on by level. The boxes are
// plain text, so this works on their lines; the box (lineBox.ts) puts the result in as one step ⌘Z undoes.

/** A list item's opening: indent, bullet or number, the space after it, and a task's box. */
const ITEM = /^([ \t]*)([-*+•]|\d+[.)])([ \t]+)(\[[ xX]\] )?/;
export interface Edit { text: string; start: number; end: number }

const width = (s: string) => { let w = 0; for (const ch of s) w += ch === '\t' ? 4 - (w % 4) : 1; return w; };
const lineOf = (text: string, pos: number) => text.slice(0, pos).split('\n').length - 1;
const offsetOf = (lines: string[], line: number, col: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + col;

/** Lines whose opening (the first `from` characters) became `to` characters long, for moving the selection along. */
type Moves = Map<number, { from: number; to: number }>;
function move(moves: Moves, line: number, col: number) {
  const m = moves.get(line);
  if (!m) return col;
  return col >= m.from ? col + m.to - m.from : Math.max(0, m.to - (m.from - col));
}
function finish(lines: string[], sel: [number, number][], passes: Moves[]): Edit {
  const [a, b] = sel.map(([line, col]) => offsetOf(lines, line, passes.reduce((c, p) => move(p, line, c), col)));
  return { text: lines.join('\n'), start: a, end: b };
}

/** Numbers each level of a list on from the item above it there. A level that begins on a line in `fresh` (just moved
 *  in or out) begins at 1; otherwise a level keeps the number it starts at. A bullet ends the count at its level, and a
 *  line of other text at the left edge ends the list. */
function renumber(lines: string[], fresh: Set<number> = new Set()): Moves {
  const moves: Moves = new Map();
  let levels: { indent: number; next: number | null }[] = [];
  let fenced = false;
  lines.forEach((text, i) => {
    if (/^\s*(```|~~~)/.test(text)) fenced = !fenced;
    const m = fenced ? null : ITEM.exec(text);
    if (!m) { if (text.trim() && !/^\s/.test(text)) levels = []; return; }
    const indent = width(m[1]);
    while (levels.length && levels[levels.length - 1].indent > indent) levels.pop();
    let level = levels[levels.length - 1];
    if (!level || level.indent < indent) { level = { indent, next: null }; levels.push(level); }
    const num = /^(\d+)([.)])$/.exec(m[2]);
    if (!num) { level.next = null; return; }
    const want = level.next ?? (fresh.has(i) ? 1 : Number(num[1]));
    level.next = want + 1;
    if (String(want) === num[1]) return;
    lines[i] = m[1] + want + num[2] + text.slice(m[1].length + m[2].length);
    const end = m[1].length + m[2].length;
    moves.set(i, { from: end, to: end + String(want).length - num[1].length });
  });
  return moves;
}

/** ⇥ (1) or ⇧⇥ (-1) with the selection from `start` to `end`: the list items it touches go a level in or out. Null when
 *  the caret's line is not a list item, so the key keeps its other use. In, an item goes under the opening of the item
 *  above it; out, back to the indent of the item it was under. */
export function nest(text: string, start: number, end: number, by: 1 | -1): Edit | null {
  const lines = text.split('\n');
  const [first, last] = [lineOf(text, start), lineOf(text, end)];
  if (!ITEM.test(lines[first])) return null;
  const moves: Moves = new Map();
  const fresh = new Set<number>();
  for (let i = first; i <= last; i++) {
    const m = ITEM.exec(lines[i]);
    if (!m) continue;
    const indent = width(m[1]);
    let to = indent;
    for (let j = i - 1; j >= 0; j--) {
      const above = ITEM.exec(lines[j]);
      if (!above) { if (lines[j].trim() && !/^\s/.test(lines[j])) break; continue; }
      const w = width(above[1]);
      if (by > 0 && w <= indent) { to = w === indent ? indent + above[2].length + above[3].length : indent + 2; break; }
      if (by < 0 && w < indent) { to = w; break; }
    }
    if (to === indent) to = by > 0 ? indent + m[2].length + m[3].length : Math.max(0, indent - 2);
    if (to === indent) continue;
    lines[i] = ' '.repeat(to) + lines[i].slice(m[1].length);
    moves.set(i, { from: m[1].length, to });
    fresh.add(i);
  }
  const old = text.split('\n');
  const sel: [number, number][] = [[first, start - offsetOf(old, first, 0)], [last, end - offsetOf(old, last, 0)]];
  const numbers = renumber(lines, fresh);
  return finish(lines, sel, [moves, numbers]);
}

/** ⇧↩ with the caret at `at`, after a list item's opening: the next item starts below it (the rest of the line goes with
 *  it), numbered on from it. On an item with nothing in it, the item steps out a level, or stops being one. Null when
 *  the caret is not after an item's opening, so ⇧↩ breaks the line as usual. */
export function continueList(text: string, at: number): Edit | null {
  const lines = text.split('\n');
  const line = lineOf(text, at);
  const col = at - offsetOf(lines, line, 0);
  const m = ITEM.exec(lines[line]);
  if (!m || col < m[0].length) return null;
  const [opening, indent, mark, gap, task] = m;
  if (!lines[line].slice(opening.length).trim()) {
    if (indent) return nest(text, at, at, -1);
    lines[line] = '';
    return { text: lines.join('\n'), start: offsetOf(lines, line, 0), end: offsetOf(lines, line, 0) };
  }
  const num = /^(\d+)([.)])$/.exec(mark);
  const next = `${indent}${num ? `${Number(num[1]) + 1}${num[2]}` : mark}${gap}${task ? '[ ] ' : ''}`;
  const rest = lines[line].slice(col);
  lines.splice(line, 1, lines[line].slice(0, col).replace(/[ \t]+$/, ''), next + rest.replace(/^[ \t]+/, ''));
  const numbers = renumber(lines);
  return finish(lines, [[line + 1, next.length], [line + 1, next.length]], [numbers]);
}

/** What is sent: without an empty list item left at the end. */
export const tidy = (text: string) => text.replace(/\n[ \t]*([-*+•]|\d+[.)])[ \t]*(\[[ xX]\])?[ \t]*$/, '');

/** How a box shows each line: a list item's indent as its level (the indent's own characters are not drawn, since
 *  spaces are too narrow to show a level), and its marker hung out to the left of its words. Null for other lines. */
export function itemsOf(lines: string[]): ({ hide: number; depth: number; open: string } | null)[] {
  let stack: number[] = [];
  return lines.map((line) => {
    const m = ITEM.exec(line);
    if (!m) { if (line.trim() && !/^\s/.test(line)) stack = []; return null; }
    const indent = width(m[1]);
    while (stack.length && stack[stack.length - 1] > indent) stack.pop();
    if (!stack.length || stack[stack.length - 1] < indent) stack.push(indent);
    return { hide: m[1].length, depth: stack.length - 1, open: m[0].slice(m[1].length) };
  });
}

/** A message's lines for showing: list items with their level (counted from their indents) and marker. */
export function listLines(text: string): ({ depth: number; mark: string; text: string } | string)[] | null {
  const lines = text.split('\n');
  if (!lines.some((l) => ITEM.test(l))) return null;
  let stack: number[] = [];
  return lines.map((line) => {
    const m = ITEM.exec(line);
    if (!m) { if (line.trim() && !/^\s/.test(line)) stack = []; return line; }
    const indent = width(m[1]);
    while (stack.length && stack[stack.length - 1] > indent) stack.pop();
    if (!stack.length || stack[stack.length - 1] < indent) stack.push(indent);
    return { depth: stack.length - 1, mark: /^[-*+•]$/.test(m[2]) ? '•' : m[2], text: (m[4] ?? '') + line.slice(m[0].length) };
  });
}
