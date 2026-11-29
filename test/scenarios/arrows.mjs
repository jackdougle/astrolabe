// Arrows in a rendered note are drawn: every kind the same height and stroke, long ones longer; the file keeps the characters.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'arrows.md');
  const START = '# Arrows → here\n\nshort a → b, long a ⟶ b, back a ← b, both a ↔ b\n\nlong back a ⟵ b, long both a ⟷ b\n\ndouble a ⇒ b, long a ⟹ b, a ⟸ b, a ⇔ b, a ⟺ b\n\n**bold → arrow** and `code → stays`\n';
  fs.writeFileSync(f, START);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  await page.click('.rich p >> nth=0'); await page.keyboard.press('Meta+ArrowRight'); await at(200);
  await page.keyboard.type(' typed -> x --> y => z'); await at(600);
  const r = await page.evaluate(() => [...document.querySelectorAll('.rich p .rich-arrow')].map((e) => { const b = e.getBoundingClientRect(); const t = e.parentElement.getBoundingClientRect(); return { ch: e.textContent, w: Math.round(b.width), h: Math.round(b.height), mid: Math.round((b.top + b.bottom) / 2 - (e.closest('p').getBoundingClientRect().top)) }; }));
  console.log(JSON.stringify(r));
  const text = await page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f).getValue(), f);
  ok('the file keeps the characters', text.includes('typed → x ⟶ y ⇒ z') && text.startsWith('# Arrows → here'), JSON.stringify(text.slice(0, 120)));
  ok('code is left as it is', await page.$$eval('.rich code .rich-arrow', (e) => e.length) === 0);
  const hs = new Set(r.map((x) => x.h));
  ok('every arrow is one em tall', hs.size === 1, [...hs].join(','));
  const short = r.find((x) => x.ch === '→').w; const long = r.find((x) => x.ch === '⟶').w;
  ok('long ones are longer', long > short * 1.4, `${short} vs ${long}`);
  await page.evaluate(() => { document.querySelector('.markdown').style.zoom = 1.6; });
  await at(300);
  await shot('arrows');
}
