// ⇧⌘T brings back what was closed last, wherever the keyboard is, in the place it was: a file among its editor's
// tabs, an editor beside the one it was split from, a terminal in its split, a terminal tab in its place in the row.
import fs from 'node:fs';
export default async function ({ page, run, type, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  for (const n of ['a', 'b', 'c', 'd']) fs.writeFileSync(`${work}/${n}.md`, `${n}\n`);
  fs.mkdirSync(`${work}/sub`, { recursive: true });
  await run(`cd ${work}`);
  let failed = 0;
  const check = (label, got, want) => { const ok = got === want; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${got}${ok ? '' : `   (wanted ${want})`}`); };
  const S = (fn) => page.evaluate(fn);
  const shape = (n) => `(n) => { const S = window.__store.getState(); const f = (x) => x.type === 'leaf' ? (S.panes[x.pane]?.kind === 'editor' ? '[' + S.panes[x.pane].files.map((f) => f.path.split('/').pop().replace('.md', '')).join(' ') + ']' : S.panes[x.pane]?.cwd.split('/').pop()) : '(' + f(x.a) + (x.dir === 'row' ? ' | ' : ' / ') + f(x.b) + ')'; return f(n(S)); }`;
  const editors = () => page.evaluate(`(${shape()})((S) => S.editors.root)`);
  const tab = () => page.evaluate(`(${shape()})((S) => S.tabs.find((t) => t.id === S.activeTab).root)`);
  const row = () => S(() => { const s = window.__store.getState(); return s.tabs.map((t) => (t.id === s.activeTab ? '*' : '') + Object.keys(s.panes).filter((p) => JSON.stringify(t.root).includes(`"${p}"`)).map((p) => s.panes[p].cwd.split('/').pop()).join('+')).join(' '); });
  const reopen = async () => { await page.keyboard.press('Meta+Shift+t'); await at(900); };
  const open = async (name) => { await S(`window.__store.getState().openFile(${JSON.stringify(`${work}/${name}.md`)}, null, { keep: true })`); await at(400); };

  // A file comes back between the same neighbours.
  await open('a'); await open('b'); await open('c');
  await S(`window.__store.getState().activateFile(window.__store.getState().editors.active, ${JSON.stringify(`${work}/b.md`)})`); await at(300);
  await page.keyboard.press('Meta+w'); await at(700);
  check('b closed', await editors(), '[a c]');
  await reopen();
  check('⇧⌘T: b back in the middle', await editors(), '[a b c]');
  check('   and in front', await S(() => { const s = window.__store.getState(); return s.panes[s.editors.active].active.split('/').pop(); }), 'b.md');

  // An editor whose last file closed comes back on the same side, at the same width.
  await S(`window.__store.getState().openFile(${JSON.stringify(`${work}/d.md`)}, null, { keep: true, beside: 'right' })`); await at(500);
  await S(() => { const s = window.__store.getState(); s.setRatio('editors', s.editors.root.id, 0.7); }); await at(200);
  check('d beside', await editors(), '([a b c] | [d])');
  await page.keyboard.press('Meta+w'); await at(700);
  check('d closed, its editor with it', await editors(), '[a b c]');
  await reopen();
  check('⇧⌘T: d back on the right', await editors(), '([a b c] | [d])');

  // A terminal closed out of a split comes back in it, in its folder.
  await page.keyboard.press('Control+Backquote'); await at(400);
  await page.keyboard.press('Meta+d'); await at(900);
  await run(`cd ${work}/sub`);
  check('two terminals', await tab(), '(work | sub)');
  await page.keyboard.press('Meta+w'); await at(900);
  check('right terminal closed', await tab(), 'work');
  await reopen();
  check('⇧⌘T: back on the right, in sub', await tab(), '(work | sub)');
  check('   with the keyboard in the terminals', await S(() => window.__store.getState().focus), 'terminal');

  // A tab comes back in its place in the row.
  await page.keyboard.press('Meta+t'); await at(900); await run(`cd ${work}/sub`);
  await page.keyboard.press('Meta+t'); await at(900);
  const before = await row();
  console.log('     row:', before);
  await page.keyboard.press('Control+Shift+Tab'); await at(400);
  await page.keyboard.press('Meta+Shift+w'); await at(900);
  console.log('     middle tab closed:', await row());
  await reopen();
  check('⇧⌘T: middle tab back in the middle', (await row()).replace('*', ''), before.replace('*', ''));
  check('   in front', (await row()).split(' ')[1].startsWith('*'), true);

  // The last thing closed comes back first, whichever area has the keyboard.
  await S(`(() => { const s = window.__store.getState(); s.focusPane?.(s.editors.active); })()`);
  await S(() => { const s = window.__store.getState(); const e = s.panes[s.editors.active]; s.closeFile(e.id, e.active, true); }); await at(700);
  const ed = await editors();
  await page.keyboard.press('Control+Backquote'); await at(300);
  await page.keyboard.press('Meta+w'); await at(900);
  await reopen();
  check('terminal closed after a file: ⇧⌘T brings the terminal', (await row()).split(' ').length, 3);
  check('   and leaves the file closed', await editors(), ed);
  await reopen();
  check('⇧⌘T again brings the file', await editors(), '([a b c] | [d])');

  // A file deleted since it closed is skipped.
  await S(() => { const s = window.__store.getState(); const e = s.panes[s.editors.active]; s.closeFile(e.id, e.active, true); }); await at(700);
  fs.rmSync(`${work}/d.md`);
  await reopen();
  check('deleted file is not brought back', await editors(), '[a b c]');
  console.log(failed ? `${failed} FAILED` : 'all passed');
}
