// Numbered lists as in a Google Doc: prose between items keeps the numbers going below it; a number typed at the
// start of a list's first item is the number it counts from.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'numbers.md');
  fs.writeFileSync(f, '# Steps\n\n1. one\n2. two\n3. three\n4. four\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f).getValue(), f);
  const numbers = () => page.$$eval('.rich > ol', (ls) => ls.map((l) => `${l.getAttribute('start') ?? 1}:${l.children.length}`).join(' '));
  // Prose after "two": Enter twice at its end, then words.
  await page.click('.rich li >> nth=1'); await at(250); await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await at(200);
  await page.keyboard.type('Some prose between the steps.'); await at(700);
  ok('prose between items keeps the numbers going below it', await text() === '# Steps\n\n1. one\n2. two\n\nSome prose between the steps.\n\n3. three\n4. four\n', JSON.stringify(await text()));
  ok('and shows them', await numbers() === '1:2 3:2', await numbers());
  // 1. at the start of the list below it starts it over.
  await page.click('.rich > ol >> nth=1 >> li >> nth=0'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await at(100);
  await page.keyboard.type('1. '); await at(600);
  ok('"1. " at the start of the list below starts it at 1', (await text()).includes('Some prose between the steps.\n\n1. three\n2. four\n') && await numbers() === '1:2 1:2', `${JSON.stringify(await text())} ${await numbers()}`);
  // 2. at the start of the first item: the list counts from 2.
  await page.click('.rich > ol >> nth=0 >> li >> nth=0'); await at(250); await page.keyboard.press('Meta+ArrowLeft'); await at(100);
  await page.keyboard.type('2. '); await at(600);
  ok('"2. " at the start of the first item counts the list from 2', (await text()).startsWith('# Steps\n\n2. one\n3. two\n') && (await numbers()).startsWith('2:2'), `${JSON.stringify(await text())} ${await numbers()}`);
  ok('the words are untouched', (await page.$eval('.rich > ol li', (e) => e.textContent)) === 'one');
  // Joining the prose back (deleting it) makes one list again.
  await page.evaluate(() => window.__store.getState());
}
