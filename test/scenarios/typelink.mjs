// A link typed as [words](address) becomes a link only once the caret leaves it, so the address is never linked
// half-typed (google.co on the way to google.com).
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'typelink.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '# Links\n\nStart\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f && !m.uri.query).getValue(), f);
  const links = () => page.$$eval('.rich a', (as) => as.map((a) => `${a.textContent}→${a.getAttribute('href')}`));
  const t = (s) => page.keyboard.type(s, { delay: 30 });
  const line = async () => { await page.click('.rich > p >> nth=-1'); await at(200); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.press('Enter'); await at(100); };

  // Brackets auto-closed: [ and ( bring their closers.
  await line(); await t('see [Google'); await page.keyboard.press('ArrowRight'); await t('(google.co'); await at(500);
  ok('half-typed address is not linked', (await links()).length === 0, JSON.stringify(await links()));
  await t('m'); await at(300);
  ok('still not while the caret is inside', (await links()).length === 0, JSON.stringify(await links()));
  await page.keyboard.press('ArrowRight'); await at(500);
  ok('stepping out past ) links it, to the whole address', JSON.stringify(await links()) === JSON.stringify(['Google→https://google.com']), JSON.stringify(await links()));
  ok('in the file', (await text()).includes('see [Google](https://google.com)'), JSON.stringify(await text()));

  // Typed by hand, with the closers typed too: the ) typed last finishes it.
  await line(); await t('and [Bing]'); await page.keyboard.press('Delete'); await at(100);
  await line(); await at(100);
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await at(200);
  // Clicking elsewhere finishes one left open with the caret inside.
  await line(); await t('try [Duck'); await page.keyboard.press('ArrowRight'); await t('(duckduckgo.com'); await at(400);
  ok('not yet', !(await links()).some((l) => l.startsWith('Duck')), JSON.stringify(await links()));
  await page.click('.rich h1'); await at(500);
  ok('clicking elsewhere links it', (await links()).some((l) => l === 'Duck→https://duckduckgo.com'), JSON.stringify(await links()));

  // Inline code is the mono face, medium, at the size of the words around it.
  await line(); await t('a `bit` of code'); await at(400);
  const code = await page.evaluate(() => { const c = document.querySelector('.rich p code'); const p = c.closest('p'); const cs = getComputedStyle(c); return { size: cs.fontSize, body: getComputedStyle(p).fontSize, weight: cs.fontWeight, mono: cs.fontFamily === getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || /mono/i.test(cs.fontFamily) }; });
  ok('inline code: mono, medium, body size', code.size === code.body && code.weight === '500' && code.mono, JSON.stringify(code));
}
