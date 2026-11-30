// Backspace in front of a heading's #s leaves the heading as it is; only an empty line above it goes.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'heads.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const START = '# Top\n\nSome words.\n\n### Third\n\nMore.\n\n\n## Second\n';
  fs.writeFileSync(f, START);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f && !m.uri.query).getValue(), f);
  const tags = () => page.$$eval('.rich > *', (e) => e.map((x) => x.tagName).join(' '));
  const before = await tags();
  // Caret at the very start of "### Third" (in front of its #s), then Backspace a few times.
  await page.click('.rich h3'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await at(200);
  const off = await page.evaluate(() => { const s = getSelection(); const r = document.createRange(); r.selectNodeContents(document.querySelector('.rich h3')); r.setEnd(s.anchorNode, s.anchorOffset); return r.toString().length; });
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Backspace'); await at(150); }
  await at(400);
  ok('caret starts in front of the #s', off === 0, String(off));
  ok('the heading stays a heading, same level, same words', (await text()) === START && (await tags()) === before, JSON.stringify(await text()));
  // On "## Second", with an empty line above it: the empty line goes, the heading stays.
  await page.click('.rich h2'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await at(200);
  const blanks = await page.$$eval('.rich > p', (ps) => ps.filter((p) => !p.textContent).length);
  await page.keyboard.press('Backspace'); await at(500);
  const blanks2 = await page.$$eval('.rich > p', (ps) => ps.filter((p) => !p.textContent).length);
  ok('an empty line above goes (if there was one), the heading stays', !!(await page.$('.rich h2')) && (blanks === 0 || blanks2 === blanks - 1) && (await text()).includes('## Second'), `${blanks}->${blanks2} ${JSON.stringify(await text())}`);
  // Among the #s still changes the level: after the first #, Backspace takes it.
  await page.click('.rich h3'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await page.keyboard.press('ArrowRight'); await at(150);
  await page.keyboard.press('Backspace'); await at(500);
  ok('a # deleted from among them still changes the level', (await text()).includes('\n## Third\n'), JSON.stringify(await text()));
}
