// Tab headers: a tab that isn't in front is no brighter than the one in front (it adds no ground of its own); a
// folder tab's straight sides stop where the foot curves begin, so no stub of the side runs down beside a curve;
// a code file's language logo is 8% smaller than before (12.88px), a note's page stays 12px.
export const settings = { opacityFocused: 0.45, opacityUnfocused: 0.4 };
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  for (let i = 0; i < 2; i++) { await page.keyboard.press('Meta+t'); await at(1500); await run(`cd ${work}`); }
  for (const name of ['main.py', 'plan']) {
    await page.keyboard.press('Meta+o'); await at(1500); await page.keyboard.type(name); await at(800); await page.keyboard.press('Enter'); await at(1500);
  }
  await page.mouse.move(5, 500); await at(500);
  await shot('tabheads');

  const look = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const back = [...document.querySelectorAll('.tab-group:not(.is-front)')];
    const backParts = back.flatMap((g) => [g, ...g.children]).map((el) => cs(el).backgroundColor);
    const icons = [...document.querySelectorAll('.toptab.filetab .tab-file')].map((s) => [s.classList.contains('is-lang'), s.querySelector('svg')?.getAttribute('width')]);
    const folders = [...document.querySelectorAll('.tab-group.is-front, .toptab.filetab:is(.is-active, .is-shown)')].map((el) => cs(el).clipPath);
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
    return { back: back.length, backParts, icons, folders, front: r('.tab-group.is-front'), file: r('.toptab.filetab.is-active, .toptab.filetab.is-shown') };
  });
  console.log(JSON.stringify(look));
  check('there are tabs behind the front one', look.back > 0, String(look.back));
  check('tabs behind add no ground', look.backParts.every((c) => c === 'rgba(0, 0, 0, 0)'), look.backParts.join(' '));
  const lang = look.icons.filter(([l]) => l), page12 = look.icons.filter(([l]) => !l);
  check('code logos are 12.88px', lang.length > 0 && lang.every(([, w]) => w === '12.88'), JSON.stringify(lang));
  check('note pages stay 12px', page12.length > 0 && page12.every(([, w]) => w === '12'), JSON.stringify(page12));
  check('folders clip their side stubs', look.folders.length >= 2 && look.folders.every((c) => c.startsWith('polygon')), look.folders.map((c) => c.slice(0, 40)).join(' | '));

  // Close-ups of each folder's two foot corners, scaled up, to look at by eye.
  for (const [name, b] of [['term', look.front], ['file', look.file]]) {
    if (!b) continue;
    for (const [side, x] of [['l', b.x - 12], ['r', b.x + b.w - 12]]) {
      await page.screenshot({ path: `${process.env.SHOTS || 'test/shots'}/tabheads-${name}-${side}.png`, clip: { x, y: b.y + b.h - 18, width: 24, height: 24 }, scale: 'device' });
    }
  }
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
