// A change in a rendered note: the strip left of it (the room to its bar) is as see-through as the change's own tint,
// and only its 3px bar is solid, in a see-through window, for a paragraph and for a list item.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1, opacityFocused: 0.45, opacityUnfocused: 0.4 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const f = path.join(work, 'notes', 'bar.md');
  const A = ['# Bar', '', 'A paragraph that will change old.', '', '- an item old', '- another item', ''].join('\n');
  fs.writeFileSync(f, A);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  fs.writeFileSync(f, A.replaceAll(' old.', ' new.').replace('item old', 'item new')); await at(1500);
  await page.mouse.move(5, 700); await at(400);
  await shot('diffbar');
  const look = await page.evaluate(() => [...document.querySelectorAll('.rich .rv-add, .rich .rv-old')].map((el) => {
    const a = getComputedStyle(el, '::after'), cs = getComputedStyle(el);
    return { tag: el.tagName, shadow: cs.boxShadow, bg: cs.backgroundColor, strip: a.backgroundImage, w: a.width, left: a.left };
  }));
  console.log(JSON.stringify(look).slice(0, 900));
  check('changes are marked', look.length >= 3, String(look.length));
  check('no solid shadow beside a change', look.every((l) => l.shadow === 'none'), look.map((l) => l.shadow.slice(0, 30)).join(' | '));
  check('strip: 3px bar, then the change\'s own tint', look.every((l) => /3px/.test(l.strip) && l.strip.includes(l.bg.replace(/\)$/, ''))), look.map((l) => `${l.strip.slice(0, 120)} vs ${l.bg}`).join(' | '));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
