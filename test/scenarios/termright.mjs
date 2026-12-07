// Terminals on the right of the editors: the row's stretches stay in order and the tabs fit in theirs.
export const settings = { editorSide: 'left' };
export default async function ({ page, run, type, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const row = () => page.evaluate(() => [...document.querySelectorAll('.zone')].map((z) => {
    const r = z.getBoundingClientRect();
    const kids = [...z.querySelectorAll('.tab-group, .filetab, .tab-more')].map((t) => { const b = t.getBoundingClientRect(); return `${t.querySelector('.tab-num')?.dataset.key ?? ''}${t.className.split(' ')[0]}@${Math.round(b.left)}+${Math.round(b.width)}${b.right > r.right + 1 ? '!OVER' : ''}`; });
    return `${z.classList.contains('is-tabs') ? 'tabs' : 'files'}@${Math.round(r.left)}+${Math.round(r.width)} ${kids.join(' ')}`;
  }).join('\n    '));
  const open = async (name) => { await page.keyboard.press('Meta+o'); await at(350); await type(name); await page.keyboard.press('Enter'); await at(900); };
  await run(`cd ${work}`);
  await open('plan'); await open('main.py');
  console.log('terminals right, 1 tab\n    ' + await row());
  await shot('termright-1');
  for (let i = 0; i < 5; i++) { await page.evaluate(() => window.__store.getState().newTab()); await at(1200); }
  console.log('6 tabs\n    ' + await row());
  await shot('termright-2');
  await page.click('.zone.is-tabs .tab-more'); await at(700);
  console.log('clicked …\n    ' + await row());
  await shot('termright-3');
  await page.click('.zone.is-tabs .tab-more'); await at(700);
  console.log('clicked … again (back to the first section)\n    ' + await row());
  await page.keyboard.press('Meta+6'); await at(700);
  console.log('⌘6: its section comes up\n    ' + await row());
  for (const f of ['data.json']) await open(f);
  for (let i = 0; i < 6; i++) { await page.evaluate((i) => window.__store.getState().newFile?.(), i); }
  await page.evaluate(() => window.__store.getState().updateSettings({ editorSide: 'right' })); await at(1200);
  console.log('terminals back on the left\n    ' + await row());
  await shot('termright-4');
}
