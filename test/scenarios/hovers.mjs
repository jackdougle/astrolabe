// Every button on screen (with the navigator, a note, changes waiting, the palette) fades its hover colour.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const f = path.join(work, 'notes', 'plan.md');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('# Plan', '# Plan changed')); await at(1200);
  await page.keyboard.press('Meta+l'); await at(500);
  const sweep = () => page.evaluate(() => {
    const bad = new Set();
    for (const el of document.querySelectorAll('button, [role="button"], .toptab, .treerow, .palette-row')) {
      if (!el.getClientRects().length) continue;
      const t = getComputedStyle(el).transition;
      if (!/background-color 0\.2s|all 0\.2s/.test(t) || !/(^|, )color 0\.2s/.test(t)) bad.add(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')} → ${t.slice(0, 90)}`);
    }
    return [...bad];
  });
  console.log('screen:', JSON.stringify(await sweep(), null, 1));
  await page.keyboard.press('Meta+Shift+p'); await at(500);
  console.log('palette:', JSON.stringify(await sweep(), null, 1));
}
