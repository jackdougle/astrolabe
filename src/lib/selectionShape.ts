// The shape a drawn selection takes, in notes (richSelection.ts) and in the AI sidebar's boxes (lineBox.ts): one box
// for each line of selected text, lines that nearly touch made to meet so a paragraph reads as one shape, and only the
// corners that stick out rounded (the browser's own highlight is always square, a box per piece).

export interface Box { left: number; top: number; right: number; bottom: number; above?: Box; below?: Box }
export const RADIUS = 3;

/** The pieces of a selection (rects in one coordinate space, any order) as one box per line, top to bottom. */
export function joinLines(found: Box[]): Box[] {
  // Pieces on one line (plain words, bold ones, a link) become that line's box.
  found.sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: Box[] = [];
  for (const r of found) {
    const line = lines[lines.length - 1];
    const mid = (r.top + r.bottom) / 2;
    if (line && mid > line.top && mid < line.bottom) {
      line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right);
      line.top = Math.min(line.top, r.top); line.bottom = Math.max(line.bottom, r.bottom);
    } else lines.push(r);
  }
  // A little room around the letters; then lines that nearly touch are made to meet, so a paragraph is one shape.
  for (const line of lines) { line.left -= 1.5; line.right += 1.5; line.top -= 2; line.bottom += 2; }
  for (let i = 0; i + 1 < lines.length; i++) {
    const a = lines[i];
    const b = lines[i + 1];
    const gap = b.top - a.bottom;
    if (gap > 4 || gap < -8) continue;
    a.bottom = b.top = (a.bottom + b.top) / 2;
    a.below = b; b.above = a;
  }
  return lines;
}

/** Rounded where a corner sticks out; square where the line above or below carries on past it. */
export function corners(box: Box) {
  const out = (other: Box | undefined, side: 'left' | 'right') => !other || (side === 'left' ? other.left > box.left + RADIUS : other.right < box.right - RADIUS);
  const px = (round: boolean) => (round ? `${RADIUS}px` : '0');
  return `${px(out(box.above, 'left'))} ${px(out(box.above, 'right'))} ${px(out(box.below, 'right'))} ${px(out(box.below, 'left'))}`;
}

/** Puts one div per box in `layer`, placed relative to `origin`. */
export function paint(layer: HTMLElement, boxes: Box[], origin: { left: number; top: number }) {
  while (layer.childElementCount > boxes.length) layer.lastElementChild!.remove();
  while (layer.childElementCount < boxes.length) layer.appendChild(document.createElement('div'));
  boxes.forEach((box, i) => {
    const el = layer.children[i] as HTMLElement;
    el.style.cssText = `left:${(box.left - origin.left).toFixed(1)}px;top:${(box.top - origin.top).toFixed(1)}px;width:${(box.right - box.left).toFixed(1)}px;height:${(box.bottom - box.top).toFixed(1)}px;border-radius:${corners(box)}`;
  });
}
