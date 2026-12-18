// Everything is as see-through as the terminals (editors, navigator, AI sidebar add no ground over the window tint);
// a folder tab's outline is the row's own line; navigator names sit a shade under full text; the settings pages use
// the navigator's face.
export const settings = { opacityFocused: 0.45, opacityUnfocused: 0.4 };
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+o'); await at(400); await page.keyboard.type('plan'); await page.keyboard.press('Enter'); await at(1500);
  if (!(await page.$('.sidebar-slot.is-open'))) { await page.keyboard.press('Meta+l'); await at(600); }
  await page.keyboard.press('Meta+r'); await at(900);
  await shot('seethrough');

  const look = await page.evaluate(() => {
    const px = (c) => { const x = document.createElement('canvas').getContext('2d'); x.clearRect(0, 0, 1, 1); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].join(','); };
    const cs = (sel) => { const el = document.querySelector(sel); return el && getComputedStyle(el); };
    const probe = document.createElement('div'); probe.style.color = 'var(--soft-line)'; document.querySelector('.topbar').appendChild(probe);
    const soft = px(getComputedStyle(probe).color); probe.remove();
    const tree = document.querySelector('.treerow:not(.is-active):not(:hover)');
    return {
      grounds: ['.editor-pane', '.sidebar-slot', '.agent-slot'].map((s) => [s, cs(s)?.backgroundColor]),
      soft,
      termOutline: cs('.tab-group.is-front') && px(cs('.tab-group.is-front').borderLeftColor),
      fileOutline: cs('.toptab.filetab.is-active, .toptab.filetab.is-shown') && px(cs('.toptab.filetab.is-active, .toptab.filetab.is-shown').borderLeftColor),
      borderImage: cs('.topbar').borderImageSource,
      tree: tree && getComputedStyle(tree).color, text: getComputedStyle(document.body).color,
    };
  });
  console.log(JSON.stringify(look));
  for (const [s, bg] of look.grounds) check(`${s} adds no ground`, bg === 'rgba(0, 0, 0, 0)', bg);
  check('terminal folder outline = row line', look.termOutline === look.soft, `${look.termOutline} vs ${look.soft}`);
  check('file folder outline = row line', look.fileOutline === look.soft, `${look.fileOutline} vs ${look.soft}`);
  check('row line fades over 36px only', /36px/.test(look.borderImage));
  check('row line has a gap under each folder', (look.borderImage.match(/rgba\(0, 0, 0, 0\) [0-9.]+px/g) || []).length >= 4, look.borderImage.slice(0, 160));
  check('navigator names a shade under full text', look.tree && look.tree !== look.text, `${look.tree} vs ${look.text}`);

  // Settings in the navigator's face.
  await page.click('.side-foot .side-settings'); await at(500);
  const font = await page.evaluate(() => { const r = document.querySelector('.palette .palette-row'); const t = document.querySelector('.treerow'); return [r && getComputedStyle(r).fontFamily, t && getComputedStyle(t).fontFamily, r && getComputedStyle(r).fontWeight]; });
  check('settings rows use the navigator font', font[0] === font[1] && font[2] === '500', font.join(' | '));
  await shot('seethrough-settings');
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
