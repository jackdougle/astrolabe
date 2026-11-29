// Arrows in a rendered note are drawn, not taken from the font. Most text faces have a short, stubby → and no ⟶ at
// all, which then comes thin and low from a maths font. Here every arrow keeps its character in the text (it is still
// what is copied, searched and saved) but shows as one drawn shape: the same stroke and height for all of them, the
// line at the height of a dash, short arrows a little over a letter's width and long ones nearly twice that.
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

/** Width in tenths of an em, which way the heads point, and whether the line is doubled. */
const ARROWS: Record<string, { w: number; heads: 'r' | 'l' | 'lr'; double?: boolean }> = {
  '→': { w: 12, heads: 'r' }, '←': { w: 12, heads: 'l' }, '↔': { w: 13, heads: 'lr' },
  '⟶': { w: 19, heads: 'r' }, '⟵': { w: 19, heads: 'l' }, '⟷': { w: 20, heads: 'lr' },
  '⇒': { w: 12, heads: 'r', double: true }, '⇐': { w: 12, heads: 'l', double: true }, '⇔': { w: 13, heads: 'lr', double: true },
  '⟹': { w: 19, heads: 'r', double: true }, '⟸': { w: 19, heads: 'l', double: true }, '⟺': { w: 20, heads: 'lr', double: true },
};
const ANY = new RegExp(`[${Object.keys(ARROWS).join('')}]`, 'gu');

/** The shape, on a box 20 units tall (one em) with the line through its middle. */
function shape(w: number, heads: string, double?: boolean) {
  const W = w * 2; const m = 10; const s = 1.75; // stroke
  const reach = double ? 6.6 : 5.2;             // how far a head's arms open
  const back = double ? 6.2 : 5;
  const x0 = 1.4; const x1 = W - 1.4;
  const tipL = heads.includes('l'); const tipR = heads.includes('r');
  const lineFrom = tipL && double ? x0 + 2.4 : x0 + (tipL ? 0.4 : 0);
  const lineTo = tipR && double ? x1 - 2.4 : x1 - (tipR ? 0.4 : 0);
  const lines = double ? [m - 2.6, m + 2.6] : [m];
  let d = lines.map((y) => `M${lineFrom} ${y}H${lineTo}`).join('');
  if (tipR) d += `M${x1 - back} ${m - reach}L${x1} ${m}L${x1 - back} ${m + reach}`;
  if (tipL) d += `M${x0 + back} ${m - reach}L${x0} ${m}L${x0 + back} ${m + reach}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 20"><path d="${d}" fill="none" stroke="#000" stroke-width="${s}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// One rule per arrow, made once.
const style = document.createElement('style');
style.textContent = Object.entries(ARROWS).map(([ch, a], i) => {
  const url = `url("data:image/svg+xml,${encodeURIComponent(shape(a.w, a.heads, a.double))}")`;
  return `.rich-arrow[data-arrow="${i}"] { width: ${a.w / 10}em; -webkit-mask-image: ${url}; mask-image: ${url}; }`;
}).join('\n');
document.head.append(style);
const index = Object.fromEntries(Object.keys(ARROWS).map((ch, i) => [ch, String(i)]));

function decorate(doc: PMNode) {
  const decos: Decoration[] = [];
  doc.descendants((node, pos, parent) => {
    if (!node.isText) return !node.type.spec.code;
    if (parent?.type.spec.code || node.marks.some((m) => m.type.spec.code)) return false;
    for (const m of node.text!.matchAll(ANY)) {
      const from = pos + m.index!;
      decos.push(Decoration.inline(from, from + m[0].length, { class: 'rich-arrow', 'data-arrow': index[m[0]] }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

const key = new PluginKey<DecorationSet>('astrolabe-arrows');
export const arrows = $prose(() => new Plugin<DecorationSet>({
  key,
  state: { init: (_c, state) => decorate(state.doc), apply: (tr, set) => (tr.docChanged ? decorate(tr.doc) : set) },
  props: { decorations: (state) => key.getState(state) },
}));
