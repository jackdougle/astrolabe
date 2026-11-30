// A bullet can hold numbered sub-points (and a numbered item bullets).
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  let f;
  const open = async (name, body) => {
    f = path.join(work, 'notes', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body);
    await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  };
  await open('nest1.md', '# Plan\n\n- Main point\n- Other point\n');
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f && !m.uri.query).getValue(), f);
  const shape = () => page.evaluate(() => { const w = (el) => [...el.children].filter((c) => /^(UL|OL|LI)$/.test(c.tagName)).map((c) => c.tagName === 'LI' ? `li(${[...c.children].filter((x) => /^(UL|OL)$/.test(x.tagName)).map((x) => `${x.tagName}[${w(x)}]`).join('')})` : `${c.tagName}[${w(c)}]`).join(','); return w(document.querySelector('.rich')); });
  // Tab first, then 1.
  await page.click('.rich li >> nth=0'); await at(200); await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); await at(200);
  await page.keyboard.type('1. Sub one'); await at(300); await page.keyboard.press('Enter'); await page.keyboard.type('Sub two'); await at(700);
  ok('Tab then "1. ": numbered sub-points under the bullet', await text() === '# Plan\n\n- Main point\n  1. Sub one\n  2. Sub two\n- Other point\n', JSON.stringify(await text()) + ' ' + await shape());
  await shot('nestnum-1');
  // 1. first, then Tab.
  await open('nest2.md', '# Plan\n\n- Main point\n- Other point\n');
  await page.click('.rich li >> nth=0'); await at(200); await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.press('Enter'); await page.keyboard.type('1. Sub one'); await at(300); await page.keyboard.press('Tab'); await at(300);
  await page.keyboard.press('Enter'); await page.keyboard.type('Sub two'); await at(700);
  ok('"1. " then Tab: same', await text() === '# Plan\n\n- Main point\n  1. Sub one\n  2. Sub two\n- Other point\n', JSON.stringify(await text()) + ' ' + await shape());
  // And bullets under a number.
  await open('nest3.md', '# Plan\n\n1. Step\n2. Next\n');
  await page.click('.rich li >> nth=0'); await at(200); await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); await at(200); await page.keyboard.type('- Detail'); await at(700);
  ok('bullets under a numbered item', await text() === '# Plan\n\n1. Step\n   - Detail\n2. Next\n', JSON.stringify(await text()) + ' ' + await shape());
}
