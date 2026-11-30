// The footnotes at the bottom of a note stay in the order of their numbers (the order they are first referred to).
import fs from 'node:fs';
import path from 'node:path';

export const settings = { zoom: 1, previewTabs: false };
export default async function ({ page, shot, work }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const file = path.join(work, 'notes', 'sort.md');
  const START = '# Sorting\n\nOne.[^2] Two.[^1]\n\nMore text here.\n\n[^1]: Said second.\n\n[^2]: Said first.\n';
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f && !m.uri.query).getValue(), file);
  const nums = () => page.$$eval('.rich .fn-def', (e) => e.map((x) => `${x.querySelector('.fn-num').textContent}${x.querySelector('.fn-body').textContent}`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, START);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), file);
  await at(1500);
  ok('opening changes nothing', await text() === START, JSON.stringify(await text()));

  await page.click('.rich p:text-is("More text here.")'); await at(200); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.type(' Yes.'); await at(700);
  let t = await text();
  ok('an edit puts the footnotes in order', t.endsWith('[^2]: Said first.\n\n[^1]: Said second.\n') && t.includes('More text here. Yes.'), JSON.stringify(t));
  ok('shown in order', JSON.stringify(await nums()) === JSON.stringify(['1.Said first.', '2.Said second.']), JSON.stringify(await nums()));

  // A new footnote referred to before the others goes first, and the caret goes into it.
  await page.click('.rich p >> nth=0'); await at(200); await page.keyboard.press('Meta+ArrowLeft'); await page.keyboard.type('Zero.'); await at(200);
  await page.keyboard.press('Alt+Meta+f'); await at(300); await page.keyboard.type('Brand new.'); await at(700);
  t = await text();
  ok('⌥⌘F before the others: its footnote is first', /\[\^3\]: Brand new\.\n\n\[\^2\]: Said first\.\n\n\[\^1\]: Said second\.\n$/.test(t), JSON.stringify(t));
  ok('numbers 1 2 3 down the page', JSON.stringify(await nums()) === JSON.stringify(['1.Brand new.', '2.Said first.', '3.Said second.']), JSON.stringify(await nums()));
  await shot('footsort-1');


  // A press on a footnote's number at the bottom goes back up to where the text refers to it.
  await page.evaluate(() => { document.querySelector('.markdown').scrollTop = 0; });
  await page.click('.rich .fn-def >> nth=1 >> .fn-num'); await at(900);
  const back = await page.evaluate(() => {
    const sup = [...document.querySelectorAll('.rich sup.fn-ref')].find((x) => x.dataset.label === '2');
    const r = sup.getBoundingClientRect(); const sel = window.getSelection();
    return { top: r.top / innerHeight, caretInDef: !!sel.anchorNode?.parentElement?.closest('.fn-num') };
  });
  ok('the number goes back to its place in the text', back.top > 0 && back.top < 1 && !back.caretInDef, JSON.stringify(back));
}
