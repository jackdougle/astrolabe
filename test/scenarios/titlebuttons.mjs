// A change at the top of a note puts its Accept / Reject where the file's name sits beside the first line: the name
// fades and goes behind, and the buttons take the click.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1, noteTitle: true };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'top.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '# Trip\n\nFirst paragraph, which stays.\n\nSecond line of the note.\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1400);
  const beside = await page.evaluate(() => !!document.querySelector('.rich-head.is-beside'));
  ok('the name sits beside the first line', beside);
  ok('no buttons: the name is as it was', await page.evaluate(() => !document.querySelector('.rich-title.under-buttons')));
  fs.writeFileSync(f, '# Trip\n\nFirst paragraph, as the agent wants it.\n\nSecond line of the note.\n'); await at(1600);
  const state = await page.evaluate(() => {
    const title = document.querySelector('.rich-title'); const acts = document.querySelector('.rich .rv-actions');
    if (!title || !acts) return { missing: true };
    const t = title.getBoundingClientRect(), a = acts.getBoundingClientRect();
    const overlap = a.right > t.left && a.left < t.right && a.bottom > t.top && a.top < t.bottom;
    const keep = acts.querySelector('.rv-keep').getBoundingClientRect();
    const hit = document.elementFromPoint(keep.left + keep.width / 2, keep.top + keep.height / 2);
    return { overlap, faint: title.classList.contains('under-buttons'), opacity: getComputedStyle(title).opacity, hit: hit?.className ?? '' };
  });
  ok('buttons over the name: the name is faint', !state.overlap || (state.faint && Number(state.opacity) < 0.5), JSON.stringify(state));
  ok('a press on Accept reaches Accept', state.hit === 'rv-keep', JSON.stringify(state));
  await shot('title-buttons');
  await page.click('.rich .rv-keep'); await at(800);
  ok('Accept worked', await page.evaluate(() => !document.querySelector('.rich .rv-box')));
  ok('and the name comes back', await page.evaluate(() => !document.querySelector('.rich-title.under-buttons')));
  ok('overlap happened in this layout (else the test proves little)', state.overlap, JSON.stringify(state));
}
