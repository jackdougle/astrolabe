// On a light theme the text is set heavier everywhere: code, navigator and terminals; ⌘0 back undoes it. Notes keep
// their weights (a heavier one is wider and would move the words) and are thickened with an outline instead.
import path from 'node:path';
export const settings = { zoom: 1, previewTabs: false, theme: 'antares' };
export default async function ({ page, shot, run, work }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const open = async (p) => { await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), path.join(work, p)); await at(1200); };
  const look = () => page.evaluate(() => {
    const w = (q) => { const e = document.querySelector(q); return e && Number(getComputedStyle(e).fontWeight); };
    const stroke = (q) => { const e = document.querySelector(q); return e ? parseFloat(getComputedStyle(e).webkitTextStrokeWidth) || 0 : 0; };
    return { stroke: stroke('.rich p') + stroke('.rich strong') + stroke('.rich h1'), note: w('.rich p'), bold: w('.rich strong'), h1: w('.rich h1'), tree: w('.tree-name'), body: w('body'), code: w('.editor-host .view-lines'),
      term: Number([...window.__sessions.values()][0].term.options.fontWeight) };
  });
  await page.evaluate(() => window.__store.getState().setSidebar({ visible: true }));
  const both = async (name) => {
    const dark = await look(); await shot(`${name}-dark`);
    await page.keyboard.press('Meta+0'); await at(800);
    const light = await look(); await shot(`${name}-light`);
    await page.keyboard.press('Meta+0'); await at(800);
    const keys = Object.keys(dark).filter((k) => dark[k] && !['note', 'bold', 'h1', 'stroke'].includes(k));
    ok(`${name}: heavier on light`, keys.every((k) => light[k] >= dark[k] + 200), JSON.stringify({ dark, light }));
    if (dark.note) ok(`${name}: the note keeps its weights and gains an outline`, ['note', 'bold', 'h1'].every((k) => light[k] === dark[k]) && light.stroke > 0 && !dark.stroke, JSON.stringify({ dark, light }));
    ok(`${name}: as before on dark`, JSON.stringify(await look()) === JSON.stringify(dark));
  };
  await open('notes/plan.md'); await both('lightweight-note');
  await open('main.py'); await both('lightweight-code');

  // The terminal's font runs out of weights, so what counts there is the ink that reaches the screen, not the setting.
  await page.evaluate(() => window.__store.getState().updateSettings({ theme: 'pure-black' }));
  await page.click('.term-host'); await run(`printf 'plain nnnnnnnnnnllllllllll\\n\\e[1mbolds nnnnnnnnnnllllllllll\\e[0m\\n'`, 900);
  const ink = async () => {
    const boxes = await page.evaluate(() => {
      const t = [...window.__sessions.values()][0].term, b = t.buffer.active, r = document.querySelector('.term-host .xterm-screen').getBoundingClientRect();
      const h = r.height / t.rows, w = r.width / t.cols;
      return ['plain n', 'bolds n'].map((s) => { for (let i = 0; i < t.rows; i++) if (b.getLine(b.viewportY + i)?.translateToString().startsWith(s)) return { x: r.x, y: r.y + i * h, width: 26 * w, height: h }; return null; });
    });
    const out = [];
    for (const clip of boxes) {
      const png = (await page.screenshot({ clip })).toString('base64');
      out.push(await page.evaluate(async (b64) => {
        const im = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(im.width, im.height).getContext('2d');
        c.drawImage(im, 0, 0); const d = c.getImageData(0, 0, im.width, im.height).data; let s = 0;
        for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i + 1] - d[1]) / 255;
        return Math.round(s);
      }, png));
    }
    return { plain: out[0], bold: out[1] };
  };
  const dark = await ink(); await shot('lightweight-term-dark');
  await page.evaluate(() => window.__store.getState().updateSettings({ theme: 'pure-white' })); await at(900);
  const light = await ink(); await shot('lightweight-term-light');
  ok('terminal: noticeably more ink on light', light.plain >= dark.plain * 1.15 && light.bold >= dark.bold * 1.05, JSON.stringify({ dark, light }));
  ok('terminal: bold still stands out on light', light.bold >= light.plain * 1.08);
}
