// Tables fit the page: a table is never wider than the text by itself, one with too many columns scrolls in a box of
// its own, and the note never moves sideways. Dragging a column's edge sets the widths, which last (another view, the
// raw view and back, a rename, the app's other notes) and never touch the file.
import fs from 'node:fs';
import path from 'node:path';
const words = 'Labs can still buy and split GPUs however they want, so markets barely react. ';
const NOTE = `# Wide\n\n| Who | What |\n| - | - |\n| infrastructure | ${words.repeat(6)} |\n| b | https://example.com/${'a'.repeat(300)} |\n\n`
  + `| ${Array.from({ length: 24 }, (_, i) => `col${i}`).join(' | ')} |\n|${' - |'.repeat(24)}\n|${' experimental |'.repeat(24)}\n\n| A | B | C |\n| - | - | - |\n| 1 | 2 | 3 |\n\n- item\n\n  | X | Y |\n  | - | - |\n  | ${words.repeat(4)} | y |\n\nEnd.\n`;
export default async function ({ page, shot, work }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `: ${detail}` : ''}`);
  const wait = (ms) => page.waitForTimeout(ms);
  const note = path.join(work, 'notes', 'wide.md');
  fs.writeFileSync(note, NOTE);
  await page.evaluate((f) => window.__store.getState().openFile(f), note);
  await page.waitForSelector('.ProseMirror table');
  await page.keyboard.press('Control+Meta+f');
  await wait(500);
  const text = (name = 'wide.md') => page.evaluate((n) => window.__monaco.editor.getModels().find((m) => m.uri.path.endsWith(n))?.getValue(), name);
  const sizes = () => page.evaluate(() => {
    const md = document.querySelector('.markdown');
    return { sideways: md.scrollWidth - md.clientWidth, text: document.querySelector('.rich').getBoundingClientRect().width, edge: md.getBoundingClientRect().left + md.clientWidth - parseFloat(getComputedStyle(md).paddingRight),
      tables: [...document.querySelectorAll('.rich .table-box')].map((b) => ({ w: b.firstChild.getBoundingClientRect().width, right: b.getBoundingClientRect().right, box: b.clientWidth, inner: b.scrollWidth, set: b.classList.contains('is-set'),
        cols: [...b.querySelector('tr').children].map((c) => Math.round(c.getBoundingClientRect().width)) })) };
  });
  let s = await sizes();
  ok('a table full of words is as wide as the text', Math.abs(s.tables[0].w - s.text) < 1.5, `${s.tables[0].w} of ${s.text}`);
  ok('a long word beside a long text is not broken', await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents([...document.querySelectorAll('.rich td')].find((c) => c.textContent === 'infrastructure')); return r.getClientRects().length <= 2; }), s.tables[0].cols.join(','));
  ok('24 columns scroll in their own box, which ends at the page edge', s.tables[1].inner > s.tables[1].box + 10 && s.tables[1].right <= s.edge + 1, `${s.tables[1].inner} in ${s.tables[1].box}`);
  ok('a small table is only as wide as its words', s.tables[2].w < 150, s.tables[2].w);
  ok('a table in a list keeps to the list', s.tables[3].inner <= s.tables[3].box + 1 && s.tables[3].w < s.text);
  ok('the note does not scroll sideways', s.sideways === 0);
  await shot('tablewidths-1');

  const grab = async (t, c) => {
    const p = await page.evaluate(([i, k]) => { const b = document.querySelectorAll('.rich .table-box')[i]; const r = b.querySelector('tr').children[k].getBoundingClientRect(); b.scrollIntoView({ block: 'center' }); const q = b.querySelector('tr').children[k].getBoundingClientRect(); return { x: q.right, y: q.top + q.height / 2, r: r.right }; }, [t, c]);
    await page.mouse.move(p.x - 12, p.y); await wait(60);
    await page.mouse.move(p.x - 1, p.y); await wait(200);
    return p;
  };
  const drag = async (t, c, by) => { const p = await grab(t, c); await page.mouse.down(); await page.mouse.move(p.x - 1 + by / 2, p.y, { steps: 4 }); await page.mouse.move(p.x - 1 + by, p.y, { steps: 4 }); await wait(60); return p; };

  await grab(2, 0);
  ok('a line shows on the column edge', await page.locator('.table-edge.is-on').count() === 1);
  await page.mouse.down(); await page.mouse.up(); await wait(100);
  ok('a click on it changes nothing', !(await sizes()).tables[2].set);
  const was = (await sizes()).tables[2].cols;
  await drag(2, 0, 120);
  await shot('tablewidths-2-dragging');
  await page.mouse.up(); await wait(150);
  s = await sizes();
  ok('the column follows the pointer and the others stay', Math.abs(s.tables[2].cols[0] - was[0] - 120) <= 2 && s.tables[2].cols[1] === was[1], `${was} -> ${s.tables[2].cols}`);
  await drag(2, 0, 3000); await page.mouse.up(); await wait(150);
  s = await sizes();
  ok('pulled far past the page it stops at the page edge', s.tables[2].inner <= s.tables[2].box + 1 && s.tables[2].right <= s.edge + 1 && s.sideways === 0, `${Math.round(s.tables[2].right)} of ${Math.round(s.edge)}: ${s.tables[2].cols}`);
  await drag(2, 0, -3000); await page.mouse.up(); await wait(150);
  s = await sizes();
  ok('and it cannot be squeezed to nothing', s.tables[2].cols[0] >= 20, s.tables[2].cols.join(','));
  await drag(0, 0, 150); await page.mouse.up(); await wait(150);
  const set = (await sizes()).tables[0].cols;
  ok('dragging leaves the file alone', (await text()) === NOTE);
  await shot('tablewidths-3-set');

  // They last: raw and back, typing in the header, a column in and out, undo, closing, a rename.
  const same = (a, b) => a.length === b.length && a.every((w, i) => Math.abs(w - b[i]) <= 2);
  const now = async (i = 0) => (await sizes()).tables[i].cols;
  await page.keyboard.press('Shift+Meta+r'); await wait(600); await page.keyboard.press('Shift+Meta+r'); await wait(900);
  ok('kept through the raw view', same(await now(), set), `${set} / ${await now()}`);
  await page.locator('.rich th').first().click(); await page.keyboard.press('End'); await page.keyboard.type('se'); await wait(700);
  ok('kept while the header is typed in', same(await now(), set) && (await text()).includes('| Whose'));
  const menu = async (choice, cell) => { await page.evaluate((c) => window.astrolabe.fs.testMenuChoice(c), choice); await cell.click({ button: 'right' }); await wait(500); };
  await menu('right', page.locator('.rich th').first());
  const three = await now();
  ok('a new column is as wide as the one beside it', three.length === 3 && Math.abs(three[0] - three[1]) <= 2, three.join(','));
  await menu('cols', page.locator('.rich th').nth(1));
  ok('deleting it gives the widths back', same(await now(), set), (await now()).join(','));
  await page.keyboard.press('Meta+z'); await wait(500);
  ok('and undo brings it back at its width', same(await now(), three), (await now()).join(','));
  await page.keyboard.press('Meta+z'); await wait(500);
  ok('undo again', same(await now(), set), (await now()).join(','));
  await page.keyboard.press('Meta+s'); await wait(400);
  const other = path.join(work, 'notes', 'renamed.md');
  await page.evaluate(([a, b]) => { window.__store.getState().closeFile?.(a); }, [note, other]);
  await page.evaluate((f) => window.__store.getState().openFile(f), path.join(work, 'notes', 'plan.md')); await wait(500);
  await page.evaluate((f) => window.__store.getState().openFile(f), note); await wait(900);
  ok('kept when the note is opened again', same(await now(), set), (await now()).join(','));
  fs.renameSync(note, other);
  await page.evaluate(([a, b]) => window.__store.getState().renamePath(a, b), [note, other]);
  ok('kept under a new name', await page.evaluate(([a, b]) => { const all = JSON.parse(localStorage.getItem('astrolabe.tableWidths')); return !all[a] && Object.keys(all[b] ?? {}).length === 2; }, [note, other]));
  fs.renameSync(other, note);
  await page.evaluate(([a, b]) => window.__store.getState().renamePath(b, a), [note, other]); await wait(900);

  // A narrower page narrows the table with it; double-clicking an edge lets the words decide again.
  await page.setViewportSize({ width: 700, height: 800 }).catch(() => {}); await wait(600);
  s = await sizes();
  ok('on a narrow page it still fits', s.tables[0].inner <= s.tables[0].box + 1 && s.sideways === 0, `${s.tables[0].w} of ${s.text}: ${s.tables[0].cols}`);
  await shot('tablewidths-4-narrow');
  const p = await grab(2, 0);
  await page.mouse.dblclick(p.x - 1, p.y); await wait(300);
  s = await sizes();
  ok('double-click goes back to the words', !s.tables[2].set && same(s.tables[2].cols, was), s.tables[2].cols.join(','));
  // A scrolled wide table: the caret stays inside it.
  await page.locator('.rich tr').nth(3).locator('th, td').last().click(); await wait(300);
  ok('a cell far to the right scrolls into view in the box alone', await page.evaluate(() => document.querySelectorAll('.rich .table-box')[1].scrollLeft > 0 && document.querySelector('.markdown').scrollLeft === 0));
  await page.evaluate(() => { document.querySelectorAll('.rich .table-box')[1].scrollLeft = 0; }); await wait(200);
  ok('and its caret does not show outside the box', !await page.evaluate(() => document.querySelector('.rich-caret').classList.contains('is-on')));
}
