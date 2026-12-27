// Switching between a dark and a light theme leaves every word of a note, and every character of code, exactly where
// it was (the light theme thickens text with an outline, not a wider weight); and the light theme still inks more.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1, previewTabs: false, theme: 'antares' };
export default async function ({ page, shot, work }) {
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || extra === '' ? '' : `  (${extra})`}`); };
  const at = (ms) => page.waitForTimeout(ms);
  const long = 'The quick brown fox jumps over the lazy dog while seventeen wizards quietly mix bold potions, ';
  fs.writeFileSync(path.join(work, 'notes', 'wrap.md'), `# A heading long enough that it should wrap onto a second line here\n\n${long.repeat(6)}\n\n- ${long.repeat(3)}**bold words** and *italic words* and \`code words\` → arrows\n  1. ${long.repeat(2)}\n\n## Second heading\n\n${long.repeat(4)}\n`);
  fs.writeFileSync(path.join(work, 'wrap.py'), `# ${long.repeat(5)}\ndef f(x):\n    return "${long.repeat(3)}"\n`);
  const open = async (p) => { await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), path.join(work, p)); await at(1500); };
  const words = () => page.evaluate(() => {
    const out = []; const root = document.querySelector('.rich');
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      for (const m of n.nodeValue.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + 1);
        const b = r.getBoundingClientRect(); if (b.width) out.push([Math.round(b.left * 4) / 4, Math.round(b.top * 4) / 4]);
      }
    }
    const last = (() => { const t = root.querySelectorAll('p'); const p = t[t.length - 1]; return p.getBoundingClientRect().bottom; })();
    return { out, last, stroke: getComputedStyle(root.querySelector('p')).webkitTextStrokeWidth, weight: getComputedStyle(root.querySelector('p')).fontWeight };
  });
  const code = () => page.evaluate(() => {
    const lines = [...document.querySelectorAll('.editor-host .view-line')].map((l) => [Math.round(l.getBoundingClientRect().top), l.textContent.length]).sort((a, b) => a[0] - b[0]);
    return { lines, char: Math.max(...[...document.querySelectorAll('.editor-host .view-line > span')].map((x) => x.getBoundingClientRect().width / Math.max(1, x.textContent.length))), weight: getComputedStyle(document.querySelector('.editor-host .view-lines')).fontWeight };
  });
  const flip = async () => { await page.keyboard.press('Meta+0'); await at(1000); };

  await open('notes/wrap.md');
  const d = await words(); await shot('lightwrap-dark');
  await flip();
  const l = await words(); await shot('lightwrap-light');
  const moved = d.out.findIndex((p, i) => !l.out[i] || p[0] !== l.out[i][0] || p[1] !== l.out[i][1]);
  check('note: every word stays exactly in place', d.out.length > 100 && d.out.length === l.out.length && moved < 0, `${d.out.length} vs ${l.out.length} words; first moved #${moved}: ${JSON.stringify(d.out[moved])} -> ${JSON.stringify(l.out[moved])}`);
  check('note: same height', d.last === l.last, `${d.last} -> ${l.last}`);
  check('note: thickened on light', parseFloat(l.stroke) > 0 && parseFloat(d.stroke || '0') === 0, JSON.stringify({ d: d.stroke, l: l.stroke, dw: d.weight, lw: l.weight }));
  await flip();
  const d2 = await words();
  check('note: back on dark as before', JSON.stringify(d2) === JSON.stringify(d));

  await page.locator('.rich p').first().click(); await page.keyboard.press('Meta+a'); await at(300);
  const sel = await page.evaluate(() => { const d = [...document.querySelectorAll('.rich-sel > div')]; return { n: d.length, round: d[0] && getComputedStyle(d[0]).borderTopLeftRadius }; });
  check('note: the drawn selection still draws', sel.n > 10 && sel.round === '3px', JSON.stringify(sel));
  await page.keyboard.press('ArrowRight');
  await open('wrap.py');
  const cd = await code(); await flip(); const cl = await code(); await flip();
  check('code: characters keep their width', cd.char && cd.char === cl.char, JSON.stringify({ d: cd.char, l: cl.char }));
  check('code: lines wrap the same', JSON.stringify(cd.lines) === JSON.stringify(cl.lines), JSON.stringify({ d: cd.lines.slice(0, 4), l: cl.lines.slice(0, 4) }));
  const passed = checks.filter(Boolean).length;
  console.log(`${passed}/${checks.length} checks passed`);
  if (passed !== checks.length) throw new Error('lightwrap failed');
}
