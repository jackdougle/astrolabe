// Tabs can be renamed: a terminal's tab takes the name given (double-click, or right-click > Rename Terminal), a
// file's tab renames the file. The ⌘1 hint shares the ground of the segment beside it.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const label = () => page.$eval('.tab-group .toptab .toptab-text', (e) => e.textContent.trim());
  const bg = await page.evaluate(() => { const seg = document.querySelector('.tab-group > .toptab'); const num = document.querySelector('.tab-group > .tab-num'); return [getComputedStyle(seg).backgroundColor, getComputedStyle(num).backgroundColor, seg.className]; });
  ok('the ⌘1 hint has the ground of the segment beside it', bg[0] === bg[1], JSON.stringify(bg));
  await page.dblclick('.tab-group .toptab .toptab-text'); await at(200);
  ok('double-click opens a name field', !!(await page.$('.tab-group .tab-rename')));
  await page.keyboard.press('Meta+a'); await page.keyboard.type('Server'); await page.keyboard.press('Enter'); await at(300);
  ok('the terminal takes the name', await label() === 'Server', await label());
  await page.dblclick('.tab-group .toptab .toptab-text'); await at(200);
  await page.keyboard.type('nope'); await page.keyboard.press('Escape'); await at(200);
  ok('Escape leaves it as it was', await label() === 'Server', await label());
  await page.evaluate(() => window.astrolabe.fs.testMenuChoice?.('rename'));
  await page.click('.tab-group .toptab', { button: 'right' }); await at(300);
  ok('right-click > Rename opens the field too', !!(await page.$('.tab-group .tab-rename')));
  await page.keyboard.press('Meta+a'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter'); await at(300);
  ok('an empty name goes back to folder and program', (await label()) !== 'Server' && (await label()).length > 0, await label());
  // A file's tab renames the file.
  const f = path.join(work, 'notes', 'draft.md');
  fs.writeFileSync(f, '# Draft\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1000);
  await page.dblclick('.toptab.filetab .toptab-text'); await at(200);
  const sel = await page.$eval('.toptab.filetab .tab-rename', (e) => e.value.slice(e.selectionStart, e.selectionEnd));
  ok('a file tab offers its name without the extension', sel === 'draft', sel);
  await page.keyboard.type('final'); await page.keyboard.press('Enter'); await at(800);
  const moved = path.join(work, 'notes', 'final.md');
  ok('the file is renamed and its tab follows', fs.existsSync(moved) && !fs.existsSync(f) && (await page.$eval('.toptab.filetab .filetab-name', (e) => e.textContent)) === 'final.md');
  await shot('tabname');
}
