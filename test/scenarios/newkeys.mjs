// ⌘N makes a note in the project, from a terminal and from a note, and opens no window; ⇧⌘N opens a plain window
// (one terminal, no files). ⌘J and ⌃⌘N do nothing.
import fs from 'node:fs';
export default async function ({ app, page, run, work }) {
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  (${extra})`}`); };
  const notes = () => fs.readdirSync(work).filter((f) => f.endsWith('.md'));
  const madeOne = async (before) => { for (let i = 0; i < 80 && notes().length === before; i++) await page.waitForTimeout(100); return notes().length === before + 1; };
  // The note goes into the project the terminal is in: never go on unless that is the throwaway folder.
  await run(`cd ${work} && git init -q`, 1200);
  await page.keyboard.press('Meta+b');
  await page.waitForFunction(() => document.querySelector('.side-title')?.textContent.trim() === 'work', null, { timeout: 8000 });

  await page.click('.term-host');
  await page.keyboard.press('Meta+j'); await page.keyboard.press('Control+Meta+n'); await page.waitForTimeout(1500);
  check('⌘J and ⌃⌘N make nothing', notes().length === 0 && app.windows().length === 1, notes().join(', '));
  await page.keyboard.press('Meta+n');
  check('⌘N in a terminal makes a note', await madeOne(0), notes().join(', '));
  await page.waitForSelector('.rich'); await page.click('.rich');
  await page.keyboard.type('some words'); await page.keyboard.press('Meta+s'); await page.waitForTimeout(500);
  await page.keyboard.press('Meta+n');
  check('⌘N in a note makes another', await madeOne(1), notes().join(', '));
  check('⌘N opens no window', app.windows().length === 1, String(app.windows().length));

  const opened = app.waitForEvent('window', { timeout: 15000 });
  await page.keyboard.press('Meta+Shift+n');
  const win = await opened;
  await win.waitForFunction(() => window.__store?.getState().ready, null, { timeout: 15000 });
  const plain = await win.evaluate(() => { const s = window.__store.getState(); return { tabs: s.tabs.length, editors: !!s.editors.root }; });
  check('⇧⌘N opens a plain window', plain.tabs === 1 && !plain.editors, JSON.stringify(plain));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
