// ⌘N opens a copy of the window (same tabs, splits, folders and files; new ids, new shells, the first window's
// shells untouched); ⇧⌘N opens a plain one (one terminal, no editor).
export default async function ({ app, page, run, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const read = (p) => p.evaluate(() => {
    const s = window.__store.getState();
    const leaves = (n) => (!n ? [] : n.type === 'leaf' ? [n.pane] : [...leaves(n.a), ...leaves(n.b)]);
    const terms = s.tabs.flatMap((t) => leaves(t.root)).map((id) => s.panes[id]);
    const eds = leaves(s.editors.root).map((id) => s.panes[id]);
    return { ready: s.ready, tabs: s.tabs.map((t) => t.id), shape: s.tabs.map((t) => leaves(t.root).length), terms: terms.map((p) => p.id), cwds: terms.map((p) => p.cwd), exited: terms.map((p) => p.exited), files: eds.flatMap((p) => p.files), editors: eds.map((p) => p.id) };
  });

  await run(`cd ${work}`); await at(500);
  await page.keyboard.press('Meta+d'); await at(1200);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), `${work}/notes/plan.md`); await at(1200);
  await page.evaluate(() => { const s = window.__store.getState(); const t = s.tabs[0]; s.focusPane(t.activePane); }); await at(300);
  const before = await read(page);
  console.log('first', JSON.stringify(before));

  const copyP = app.waitForEvent('window', { timeout: 15000 });
  await page.keyboard.press('Meta+n');
  const copy = await copyP;
  await copy.waitForFunction(() => window.__store?.getState().ready, null, { timeout: 15000 }); await copy.waitForTimeout(1500);
  const dup = await read(copy);
  console.log('copy', JSON.stringify(dup));
  check('copy has the same tabs and splits', JSON.stringify(dup.shape) === JSON.stringify(before.shape), `${dup.shape} vs ${before.shape}`);
  check('copy terminals start in the same folders', dup.cwds.length === before.cwds.length && dup.cwds.every((c, i) => c.replace(/\/$/, '') === before.cwds[i].replace(/\/$/, '')), dup.cwds.join(' | '));
  check('copy has the same files open', JSON.stringify(dup.files) === JSON.stringify(before.files), dup.files.join(' | '));
  const shared = [...dup.terms, ...dup.tabs, ...dup.editors].filter((id) => [...before.terms, ...before.tabs, ...before.editors].includes(id));
  check('copy has ids of its own', shared.length === 0, shared.join(','));
  const after = await read(page);
  check("first window's terminals still alive", after.exited.every((x) => !x) && JSON.stringify(after.terms) === JSON.stringify(before.terms), JSON.stringify(after.exited));
  const pos = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getBounds()));
  console.log('bounds', JSON.stringify(pos));

  await page.bringToFront(); await page.keyboard.press('Meta+Shift+n');
  const plain = await app.waitForEvent('window', { timeout: 15000 });
  await plain.waitForFunction(() => window.__store?.getState().ready, null, { timeout: 15000 }); await plain.waitForTimeout(1000);
  const naive = await read(plain);
  check('⇧⌘N opens one plain terminal, no files', JSON.stringify(naive.shape) === '[1]' && naive.files.length === 0, JSON.stringify(naive));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
