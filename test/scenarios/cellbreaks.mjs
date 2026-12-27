// <br> in a table cell shows as a new line in the rendered note, and stays <br> in the file when the table is edited.
import fs from 'node:fs';
import path from 'node:path';
const NOTE = process.env.NOTE ? fs.readFileSync(process.env.NOTE, 'utf8') : '| a | b |\n| :- | :- |\n| **Pros**<br>• one<br>• two | last<br/>cell |\n';
export default async function ({ page, type, run, work, shot }) {
  fs.writeFileSync(path.join(work, 'notes', 'cells.md'), NOTE);
  const text = () => page.evaluate(() => window.__monaco.editor.getModels().find((m) => m.uri.path.endsWith('cells.md'))?.getValue());
  const count = (s) => (s.match(/<br\s*\/?>/g) ?? []).length;
  await run(`cd ${work}`);
  await page.evaluate((f) => window.__store.getState().openFile(f), path.join(work, 'notes', 'cells.md'));
  await page.waitForSelector('.rich td', { timeout: 10000 });
  await page.waitForTimeout(500);
  console.log('breaks shown:', await page.evaluate(() => [...document.querySelectorAll('.rich td')].reduce((n, td) => n + td.querySelectorAll('p').length - 1 + td.querySelectorAll('br[data-type="hardbreak"]').length, 0)), 'of', count(NOTE), '| literal <br>:', await page.evaluate(() => document.querySelector('.rich').textContent.includes('<br')));
  console.log('opening changes nothing:', (await text()) === NOTE);
  await shot('cellbreaks');
  await page.locator('.rich tr').last().locator('td').last().click();
  await page.keyboard.press('End');
  await type('Z');
  await page.waitForTimeout(700);
  const now = await text();
  console.log('after typing Z, breaks kept:', count(now) === count(NOTE), '| words kept:', now.replace(/<br\s*\/?>/g, '').replace(/[^\p{L}\p{N}]/gu, '').replace('Z', '') === NOTE.replace(/<br\s*\/?>/g, '').replace(/[^\p{L}\p{N}]/gu, ''));
  await page.keyboard.press('Shift+Enter');
  await type('new');
  await page.waitForTimeout(700);
  console.log('⇧Enter adds a <br>:', count(await text()) === count(NOTE) + 1);
  console.log(await text());
}
