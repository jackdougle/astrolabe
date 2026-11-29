// A footnote and its number are deleted together (and one undo brings both back); ⌘P in a note lays it out as a page.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const settings = { zoom: 1, previewTabs: false };
export default async function ({ app, page, work, cfg }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const shots = process.env.SHOTS || path.join(process.cwd(), 'test', 'shots');
  const file = path.join(work, 'notes', 'links.md');
  const START = 'Alpha.[^a] Beta.[^b]\n\n[^a]: A note.\n\n[^b]: B note.\n';
  fs.writeFileSync(file, START);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), file); await at(1200);
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f).getValue(), file);
  await page.click('.rich p >> nth=0'); await at(250); await page.keyboard.press('Meta+ArrowRight'); await at(150);
  await page.keyboard.press('Backspace'); await at(500);
  ok('deleting a number deletes its footnote', await text() === 'Alpha.[^a] Beta.\n\n[^a]: A note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(500);
  ok('one undo brings both back', await text() === START, JSON.stringify(await text()));
  await page.click('.rich .fn-def p >> nth=0'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await at(150);
  await page.keyboard.press('Backspace'); await at(200);
  ok('Backspace at a footnote\'s start picks it', await text() === START && !!(await page.$('.rich .fn-def.ProseMirror-selectednode')));
  await page.keyboard.press('Backspace'); await at(500);
  ok('the next deletes it, and its number', await text() === 'Alpha. Beta.[^b]\n\n[^b]: B note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(500);
  ok('one undo brings both back', await text() === START, JSON.stringify(await text()));
  await page.keyboard.press('Meta+Shift+z'); await at(500);
  ok('and redo takes both again', await text() === 'Alpha. Beta.[^b]\n\n[^b]: B note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(500);
  // ⌘X on a footnote's line cuts the footnote, and its number goes with it.
  await page.click('.rich .fn-def p >> nth=1'); await at(250);
  await page.keyboard.press('Meta+x'); await at(500);
  ok('⌘X on a footnote takes its number too', await text() === 'Alpha.[^a] Beta.\n\n[^a]: A note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(500);
  ok('one undo brings both back', await text() === START, JSON.stringify(await text()));

  // ----- the same in the raw view -----
  const raw = (on) => page.evaluate(({ f, on }) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); if (p.files.find((x) => x.path === f).rendered === on) s.toggleRendered(p.id, f); }, { f: file, on });
  await raw(true); await at(700);
  await page.click('.editor-host .view-line >> nth=0'); await page.keyboard.press('End');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Backspace'); await at(400);
  ok('raw: deleting a whole number deletes its footnote', await text() === 'Alpha.[^a] Beta.\n\n[^a]: A note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(400);
  ok('raw: one undo brings both back', await text() === START, JSON.stringify(await text()));
  await page.click('.editor-host .view-line >> nth=2'); await page.keyboard.press('Shift+Meta+k'); await at(400);
  ok('raw: deleting a footnote\'s line deletes its number', (await text()).replace(/\n{3,}/g, '\n\n') === 'Alpha. Beta.[^b]\n\n[^b]: B note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(400);
  ok('raw: one undo brings both back', await text() === START, JSON.stringify(await text()));
  await page.keyboard.press('Meta+Shift+z'); await at(400);
  ok('raw: and one redo takes both again', !(await text()).includes('[^a]'), JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(400);
  await page.click('.editor-host .view-line >> nth=0'); await page.keyboard.press('End'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Backspace'); await at(400);
  ok('raw: changing a label a character at a time deletes nothing else', await text() === 'Alpha.[^a] Beta.[^]\n\n[^a]: A note.\n\n[^b]: B note.\n', JSON.stringify(await text()));
  await page.keyboard.press('Meta+z'); await at(300);
  await raw(false); await page.keyboard.press('Meta+s'); await at(500);

  // ----- ⌘P -----
  const note = path.join(work, 'notes', 'Weekly plan.md');
  fs.writeFileSync(note, ['*11.24.2026*', '', '# Goals', '', 'A paragraph with **bold**, *italic*, a [link](https://example.com) and a note.[^1] '.repeat(3), '', '## Tasks', '', '- [x] done one', '- [ ] open one', '- plain bullet', '  - nested', '', '1. first', '2. second', '', '<details>', '<summary><h3>Closed toggle</h3></summary>', '', 'Hidden text shows in print.', '', '</details>', '', '> quoted words', '', '```sh', 'echo hi', '```', '', '| a | b |', '| - | - |', '| 1 | 2 |', '', ...Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} to fill a second page with words that wrap across the line.`).flatMap((p) => [p, '']), '[^1]: The footnote.', ''].join('\n'));
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), note); await at(1200);
  await page.evaluate(() => { window.__printHold = true; window.print = () => { window.__printed = true; }; });
  await page.click('.rich p >> nth=1'); await at(250);
  const opened = app.waitForEvent('window', { timeout: 15000 }).catch(() => null);
  await page.keyboard.press('Meta+p'); await at(2500);
  const preview = await opened;
  ok('⌘P in a note opens the PDF in a preview window, no palette, no system dialog', !!preview && /print\/Weekly%20plan\.pdf/.test(preview.url()) && await page.evaluate(() => !window.__printed && !document.querySelector('.palette-scrim')), preview?.url());
  const pdfFile = path.join(cfg, 'print', 'Weekly plan.pdf');
  ok('the PDF is written', fs.existsSync(pdfFile) && fs.statSync(pdfFile).size > 5000);
  if (preview) { await preview.waitForTimeout(1500); await preview.screenshot({ path: path.join(shots, 'print-preview.png') }).then(() => console.log('shot print-preview')).catch((e) => console.log('preview shot failed', e.message.slice(0, 120))); }
  const info = await page.evaluate(() => ({ title: document.querySelector('.print-sheet .print-title')?.textContent, hidden: document.querySelector('.print-sheet .toggle p')?.offsetHeight > 0 }));
  ok('the page has the note\'s title and its toggles open', info.title === 'Weekly plan' && info.hidden, JSON.stringify(info));
  const pdf = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('astrolabe:')).webContents.printToPDF({ preferCSSPageSize: true })).toString('base64'));
  const out = path.join(shots, 'print.pdf');
  fs.writeFileSync(out, Buffer.from(pdf, 'base64'));
  const pages = (fs.readFileSync(out, 'latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  ok('it lays out as pages', pages >= 2, `${pages} pages`);
  try { execFileSync('sips', ['-s', 'format', 'png', '-Z', '1400', out, '--out', path.join(shots, 'print-1.png')], { stdio: 'ignore' }); console.log('shot print-1'); } catch {}
  await page.evaluate(() => window.__printDone?.()); await at(300);
  ok('and the window is as it was', await page.evaluate(() => !document.querySelector('.print-sheet') && !document.body.classList.contains('is-printing')));
  // In the app's theme, when asked.
  await page.evaluate(() => window.__store.getState().updateSettings({ printInTheme: true }));
  await page.click('.rich p >> nth=1'); await at(250);
  await page.keyboard.press('Meta+p'); await at(2500);
  const dark = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('astrolabe:'))?.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }))?.toString('base64'));
  if (dark) { fs.writeFileSync(path.join(shots, 'print-dark.pdf'), Buffer.from(dark, 'base64')); try { execFileSync('sips', ['-s', 'format', 'png', '-Z', '1400', path.join(shots, 'print-dark.pdf'), '--out', path.join(shots, 'print-dark.png')], { stdio: 'ignore' }); console.log('shot print-dark'); } catch {} }
  await page.evaluate(() => window.__printDone?.()); await at(300);
  await page.evaluate(() => window.__store.getState().updateSettings({ printInTheme: false }));
  await page.click('.term-host'); await at(300);
  await page.keyboard.press('Meta+p'); await at(500);
  ok('⌘P from a terminal is still the palette', !!(await page.$('.palette-scrim')));
  await page.keyboard.press('Escape');
}
