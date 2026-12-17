// A new terminal makes every terminal in its tab the same size (setting `evenSplits`, on by default); turned off, a
// new terminal takes half of the one in front, as before.
export default async function ({ page }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const widths = () => page.evaluate(() => [...document.querySelectorAll('.term-pane')].map((p) => Math.round(p.closest('.pane')?.getBoundingClientRect().width ?? p.getBoundingClientRect().width)).sort((a, b) => a - b));
  const even = (ws) => ws.length > 1 && ws[ws.length - 1] - ws[0] <= 3;

  await page.keyboard.press('Meta+d'); await at(700);
  await page.keyboard.press('Meta+d'); await at(700);
  let ws = await widths();
  check('three terminals side by side, a third each', ws.length === 3 && even(ws), ws.join(' '));
  await page.keyboard.press('Meta+d'); await at(700);
  ws = await widths();
  check('a fourth makes them a quarter each', ws.length === 4 && even(ws), ws.join(' '));

  // Turned off: the next one halves only the terminal in front.
  await page.evaluate(() => window.__store?.getState?.().updateSettings({ evenSplits: false }));
  const off = await page.evaluate(() => window.__store?.getState?.().settings.evenSplits);
  if (off !== false) { console.log('(no window.__store; skipping the off check)'); }
  else {
    await page.keyboard.press('Meta+d'); await at(700);
    ws = await widths();
    check('off: the new one takes half of the one in front', ws.length === 5 && Math.abs(ws[0] * 2 - ws[ws.length - 1]) <= 4 && ws[0] === ws[1], ws.join(' '));
  }
  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
}
