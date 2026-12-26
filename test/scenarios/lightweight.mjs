// On a light theme the text is set heavier everywhere: notes, code, navigator and terminals; ⌘0 back undoes it.
import path from 'node:path';
export const settings = { zoom: 1, previewTabs: false, theme: 'antares' };
export default async function ({ page, shot, work }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const open = async (p) => { await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), path.join(work, p)); await at(1200); };
  const look = () => page.evaluate(() => {
    const w = (q) => { const e = document.querySelector(q); return e && Number(getComputedStyle(e).fontWeight); };
    return { note: w('.rich p'), bold: w('.rich strong'), h1: w('.rich h1'), tree: w('.tree-name'), body: w('body'), code: w('.editor-host .view-lines'),
      term: Number([...window.__sessions.values()][0].term.options.fontWeight) };
  });
  await page.evaluate(() => window.__store.getState().setSidebar({ visible: true }));
  const both = async (name) => {
    const dark = await look(); await shot(`${name}-dark`);
    await page.keyboard.press('Meta+0'); await at(800);
    const light = await look(); await shot(`${name}-light`);
    await page.keyboard.press('Meta+0'); await at(800);
    const keys = Object.keys(dark).filter((k) => dark[k]);
    ok(`${name}: heavier on light`, keys.every((k) => light[k] >= dark[k] + 100), JSON.stringify({ dark, light }));
    ok(`${name}: as before on dark`, JSON.stringify(await look()) === JSON.stringify(dark));
  };
  await open('notes/plan.md'); await both('lightweight-note');
  await open('main.py'); await both('lightweight-code');
}
