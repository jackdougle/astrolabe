// ⌥⌘← and ⌥⌘→ step along the tab row: every terminal's segment and every open file, left to right as they sit
// there, going round at the ends, from a terminal into a file and back, with the editors on either side.
import path from 'node:path';
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  // The row's tabs, left to right: a terminal segment is known by its pane id, a file by its path.
  const row = () => page.evaluate(() => [...document.querySelectorAll('.top-tabs .toptab:not(.is-leaving)')]
    .filter((e) => e.getBoundingClientRect().width > 0).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((e) => e.dataset.flip));
  // Where the keyboard is, in the same terms.
  const here = () => page.evaluate(() => {
    const s = window.__store.getState();
    if (s.focus === 'editor') return s.panes[s.editors.active]?.active;
    return s.tabs.find((t) => t.id === s.activeTab)?.activePane;
  });
  const keyIn = () => page.evaluate(() => { const a = document.activeElement; return a?.closest('.term-pane, .xterm') ? 'terminal' : a?.closest('.monaco-editor') ? 'code' : a?.closest('.rich') ? 'note' : a?.tagName; });

  await page.keyboard.press('Meta+t'); await at(700);
  await page.keyboard.press('Meta+d'); await at(700);
  for (const f of ['main.py', 'data.json', path.join('notes', 'plan.md')]) {
    await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), path.join(work, f)); await at(900);
  }
  // Back to the first terminal tab.
  await page.keyboard.press('Meta+1'); await at(500);

  const walk = async (label) => {
    const tabs = await row();
    check(`${label}: six tabs in the row (three terminals, three files)`, tabs.length === 6, tabs.map((t) => t.split('/').pop()).join(' | '));
    let at0 = tabs.indexOf(await here());
    check(`${label}: the keyboard is on one of them`, at0 >= 0);
    const seen = [];
    let right = true;
    for (let i = 1; i <= tabs.length; i++) {
      await page.keyboard.press('Alt+Meta+ArrowRight'); await at(350);
      const want = tabs[(at0 + i) % tabs.length];
      const got = await here();
      seen.push(`${got?.split('/').pop()}@${await keyIn()}`);
      if (got !== want) right = false;
    }
    check(`${label}: ⌥⌘→ goes one tab right each time, round past the end`, right, seen.join(' → '));
    let left = true;
    for (let i = 1; i <= tabs.length; i++) {
      await page.keyboard.press('Alt+Meta+ArrowLeft'); await at(350);
      if ((await here()) !== tabs[(at0 - i + tabs.length * 2) % tabs.length]) left = false;
    }
    check(`${label}: ⌥⌘← goes back the same way`, left);
  };
  await walk('editors right');
  // From inside a file shown as code, the keys still move tabs (Monaco does not take them).
  const py = path.join(work, 'main.py');
  await page.evaluate((f) => { const s = window.__store.getState(); const pane = Object.values(s.panes).find((p) => p.kind === 'editor' && p.files.some((x) => x.path === f)); s.activateFile(pane.id, f); s.focusPane(pane.id); }, py); await at(500);
  await page.click('.editor-pane .monaco-editor .view-lines'); await at(300);
  const before = await keyIn();
  await page.keyboard.press('Alt+Meta+ArrowRight'); await at(400);
  check('from code: ⌥⌘→ leaves main.py', before === 'code' && (await here()) !== py, `${before} → ${await here()}`);
  await shot('tabstep');

  await page.keyboard.press('Control+Meta+ArrowLeft'); await at(800);
  await walk('editors left');
  const tabs = await row();
  check('editors left: the files come first in the row', tabs[0].includes('/'));
  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
}
