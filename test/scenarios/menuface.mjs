// Every menu reads in the navigator's face, and ⌘O's placeholder is short.
export default async function ({ page, run, shot, work }) {
  let bad = 0; let n = 0;
  const ok = (name, pass, info = '') => { n++; if (!pass) bad++; console.log(pass ? 'ok  ' : 'FAIL', name, pass ? '' : info); };
  const face = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e && `${getComputedStyle(e).fontFamily} ${getComputedStyle(e).fontWeight}`; }, sel);
  await run(`cd ${work} && git init -q`, 1200);
  await page.keyboard.press('Meta+b');
  await page.waitForFunction(() => document.querySelector('.side-title')?.textContent.trim() === 'work', null, { timeout: 8000 });
  await page.waitForSelector('.tree-name');
  const nav = await face('.tree-name');
  for (const mode of ['files', 'commands', 'history', 'settings', 'appearance', 'behaviour', 'keys', 'fonts-notes']) {
    await page.evaluate((m) => window.__store.getState().openPalette(m), mode);
    await page.waitForSelector('.palette > input');
    if (mode !== 'history') await page.waitForSelector('.palette-row');
    for (const sel of ['.palette > input', '.palette-row']) { const f = await face(sel); if (f) ok(`${mode} ${sel}`, f === nav, `${f} vs ${nav}`); }
    if (mode === 'files') { ok('placeholder', await page.evaluate(() => document.querySelector('.palette > input').placeholder) === 'Open a note'); await shot('menuface-open'); }
    if (mode === 'commands') await shot('menuface-commands');
    await page.evaluate(() => window.__store.setState({ palette: null }));
    await page.waitForSelector('.palette', { state: 'detached' });
  }
  await page.keyboard.press('Meta+r');
  await page.waitForSelector('.agent-model');
  await page.click('.agent-model');
  await page.waitForSelector('.agent-menu');
  for (const sel of ['.agent-menu-find', '.agent-menu-head', '.agent-menu-row']) { const f = await face(sel); if (f) ok(`AI sidebar ${sel}`, f === nav, `${f} vs ${nav}`); }
  await shot('menuface-models');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+r');
  console.log(`${n - bad}/${n} checks passed`);
}
