// What the typing keys do outside a table: Enter, ⌘Enter, ⇧Enter, Tab, ⇧Tab and Backspace in every kind of list, a
// toggle, a heading, a quote, code and plain text. Prints the file after each, to compare one build with another.
import fs from 'node:fs';
import path from 'node:path';
const LISTS = 'Top line.\n\n- one\n- two\n  - under\n- three\n\n1. first\n2. second\n3. third\n\n- [ ] do\n- [x] done\n\n## Head\n\n> quoted\n\n```js\nlet a = 1;\n```\n\nLast line.\n';
const CASES = [
  ['two', 'End', 'Enter', '=new'], ['two', 'End', 'Enter', 'Enter', '=out'], ['two', 'Home', 'Enter', '=x'], ['two', 'Home', 'Tab'], ['three', 'Home', 'Tab', 'Tab'], ['under', 'Home', 'Shift+Tab'],
  ['two', 'Home', 'Backspace'], ['two', 'Home', 'Backspace', 'Backspace'], ['two', 'End', 'Meta+Enter', '=b'], ['two', 'End', 'Shift+Enter', '=soft'], ['under', 'End', 'Enter', 'Enter', '=up'],
  ['second', 'End', 'Enter', '=n'], ['second', 'Home', 'Tab'], ['second', 'Home', 'Backspace'], ['second', 'End', 'Enter', 'Enter', '=p'], ['second', 'End', 'Meta+Enter', '=m'],
  ['do', 'End', 'Enter', '=t'], ['do', 'Meta+Enter'], ['done', 'Home', 'Backspace'], ['do', 'End', 'Enter', 'Tab', '=u'],
  ['Head', 'End', 'Enter', '=body'], ['Head', 'Home', 'Backspace'], ['Head', 'End', 'Meta+Enter', '=c'], ['quoted', 'End', 'Enter', '=q'], ['quoted', 'Home', 'Backspace'],
  ['Last line.', 'End', 'Enter', '=- a', 'Enter', '=b', 'Enter', 'Tab', '=c'], ['Last line.', 'End', 'Enter', '=1. a', 'Enter', '=b'], ['Last line.', 'End', 'Enter', '=[] a', 'Enter', '=b'],
  ['Last line.', 'End', 'Enter', '=* a'], ['Last line.', 'End', 'Enter', '=> ', '=inside', 'Enter', '=more'], ['Last line.', 'End', 'Enter', '=# h', 'Enter', '=t'], ['Last line.', 'End', 'Tab', '=z'], ['Last line.', 'Home', 'Backspace', '=j'],
  ['Last line.', 'End', 'Enter', '=/file', 'Escape'], ['Top line.', 'End', 'Meta+Enter', '=k'], ['Top line.', 'End', 'Shift+Enter', '=l'], ['two', '=[] '], ['two', 'Home', '=[] '], ['two', 'Home', '=1. '], ['second', 'Home', '=- '], ['do', 'Home', '=- '],
  ['two', 'End', 'Enter', '=x', 'Meta+z', 'Meta+z'], ['one', 'Alt+ArrowDown'], ['second', 'Alt+ArrowUp'],
];
export default async function ({ page, work, type }) {
  const wait = (ms) => page.waitForTimeout(ms);
  const part = Number(process.env.PART ?? -1);
  for (const [i, [at, ...keys]] of CASES.entries()) {
    if (part >= 0 && i % 3 !== part) continue;
    const f = path.join(work, 'notes', `case${i}.md`);
    fs.writeFileSync(f, LISTS);
    await page.evaluate((p) => window.__store.getState().openFile(p), f);
    await page.waitForFunction((n) => document.querySelector(`[data-file$="${n}"] .ProseMirror, .ProseMirror[data-file$="${n}"]`) || [...document.querySelectorAll('.ProseMirror')].some((e) => e.closest('[data-file]')?.dataset.file.endsWith(n)), `case${i}.md`, { timeout: 8000 });
    await wait(350);
    const spot = await page.evaluate(([n, t]) => { const root = [...document.querySelectorAll('.ProseMirror')].find((e) => e.closest('[data-file]').dataset.file.endsWith(n)); const w = document.createTreeWalker(root, 4); let x; while ((x = w.nextNode())) if (x.data.trim() === t) { const r = document.createRange(); r.selectNodeContents(x); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; } return null; }, [`case${i}.md`, at]);
    if (!spot) { console.log(`case ${i} [${at}] NOT FOUND`); continue; }
    await page.mouse.click(spot.x, spot.y); await wait(120);
    for (const k of keys) { if (k[0] === '=') await type(k.slice(1)); else await page.keyboard.press(k); await wait(60); }
    await wait(450);
    const out = await page.evaluate((n) => window.__monaco.editor.getModels().find((m) => m.uri.path.endsWith(n))?.getValue(), `case${i}.md`);
    console.log(`case ${i} ${JSON.stringify([at, ...keys])} ${out === LISTS ? 'UNCHANGED' : JSON.stringify(out)}`);
  }
}
