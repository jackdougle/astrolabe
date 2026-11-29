// A change's Accept / Reject float over the end of the line above it, and open a gap in the text only when that
// line's words would run under them.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'room.md');
  fs.writeFileSync(f, '# Room\n\nShort line.\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  // A line that fills the note's column without wrapping, so it ends right under where the buttons go.
  const full = await page.evaluate(() => {
    const p = document.querySelector('.rich p'); const cs = getComputedStyle(p);
    const c = document.createElement('canvas').getContext('2d'); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = p.getBoundingClientRect().width; let t = 'Words';
    while (c.measureText(`${t} more`).width < w * 0.96) t += ' more';
    return t;
  });
  const A = ['# Room', '', 'Short line.', '', 'Changed after a short line old.', '', full, '', 'Changed after a full line old.', ''];
  fs.writeFileSync(f, A.join('\n')); await at(1200);
  await page.click('.changes-bar .rv-keep').catch(() => {}); await at(300);
  fs.writeFileSync(f, A.join('\n').replaceAll(' old.', ' new.')); await at(1400);
  const r = await page.evaluate(() => [...document.querySelectorAll('.rich .rv-box')].map((box) => {
    const prev = box.previousElementSibling; const acts = box.querySelector('.rv-actions').getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(prev);
    const words = [...range.getClientRects()];
    const overlap = words.some((x) => x.right > acts.left && x.left < acts.right && x.bottom > acts.top && x.top < acts.bottom);
    return { room: box.classList.contains('needs-room'), gap: Math.round(box.getBoundingClientRect().top - prev.getBoundingClientRect().bottom), overlap };
  }));
  ok('after a short line: no strip, the buttons float over its end', r[0] && !r[0].room && !r[0].overlap && r[0].gap < 12, JSON.stringify(r[0]));
  ok('after a full line: a strip, nothing covered', r[1] && r[1].room && !r[1].overlap, JSON.stringify(r[1]));
  await shot('room-rendered');
  await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); s.toggleRendered(p.id, f); }, f); await at(900);
  // Raw: the same with a line as many characters wide as the editor wraps at, less two.
  const cols = await page.evaluate(() => window.__monaco.editor.getEditors().find((e) => e.getDomNode()?.closest('.editor-host'))?.getLayoutInfo().wrappingColumn ?? 80);
  fs.writeFileSync(f, A.join('\n').replaceAll(' new.', ' old.').replace(full, 'x'.repeat(cols - 2))); await at(1200);
  await page.click('.changes-bar .rv-keep').catch(() => {}); await at(300);
  fs.writeFileSync(f, A.join('\n').replaceAll(' old.', ' new.').replace(full, 'x'.repeat(cols - 2))); await at(1400);
  const raw = await page.evaluate(() => {
    const pills = [...document.querySelectorAll('.editor-host .rv-pill')].map((p) => p.getBoundingClientRect());
    const zones = [...document.querySelectorAll('.editor-host .rv-zone.rv-old')].map((z) => Math.round(parseFloat(z.style.marginTop || '0')));
    const lines = [...document.querySelectorAll('.editor-host .view-line')].map((l) => { const s = l.firstElementChild; const b = s ? s.getBoundingClientRect() : l.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, t: l.textContent }; });
    const covered = pills.map((p) => lines.some((l) => l.t.trim() && l.right > p.left && l.left < p.right && l.bottom > p.top && l.top < p.bottom));
    return { heads: zones, covered };
  });
  ok('raw: no strip after the short line, a strip after the full one', JSON.stringify(raw.heads) === '[0,32]', JSON.stringify(raw));
  ok('raw: the buttons cover no words', raw.covered.every((c) => !c), JSON.stringify(raw));
  await shot('room-raw');
}
