// The red (old) text and the green (new) text of a change are set alike: same font, size and line width, so where
// the words are the same the lines break at the same places.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'width.md');
  const long = 'This sentence is long enough that it has to wrap across several lines of the note, so that the place where each line ends can be compared between the old text and the new text, word for word, all the way to the end';
  const A = ['# Width', '', `${long} old.`, '', '- top item', `  - ${long} old.`, '', '<details>', '<summary>Toggle</summary>', '', `- ${long} old.`, '', '</details>', '', '### A heading old', '', '1. one', '2. two', '   1. inner a', '   2. inner b old.', '      1. deeper', '3. three', ''];
  fs.writeFileSync(f, A.join('\n'));
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  fs.writeFileSync(f, A.join('\n').replaceAll(' old.', ' new.').replace('heading old', 'heading new')); await at(1300);
  // Where each line of a text ends, as words: the same words must end the same lines.
  const breaks = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
    const out = []; const walker = document.createTreeWalker(el.querySelector('li p, p, h3') ?? el, NodeFilter.SHOW_TEXT); let last = null; let word = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent; const r = document.createRange();
      for (let i = 0; i < text.length; i++) {
        r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getClientRects()[0]; if (!b) continue;
        if (last !== null && b.top > last + 4) out.push(word.trim().split(/\s+/).pop());
        last = b.top; word += text[i];
      }
    }
    const cs = getComputedStyle(el.querySelector('li p, p, h3') ?? el); const one = el.querySelector('li p, p, h3') ?? el;
    return { lines: out, font: `${cs.fontFamily.slice(0, 20)} ${cs.fontSize} ${cs.fontWeight} ${cs.lineHeight} ${cs.letterSpacing}`, h: Math.round(one.getBoundingClientRect().height), mark: getComputedStyle(el.querySelector('li') ?? el, '::marker').content,  left: Math.round((el.querySelector('li p, p, h3') ?? el).getBoundingClientRect().left), width: Math.round((el.querySelector('li p, p, h3') ?? el).getBoundingClientRect().width) };
  }), sel);
  const olds = await breaks('.rich .rv-old');
  const news = await breaks('.rich .rv-add');
  console.log(JSON.stringify({ olds, news }, null, 0).slice(0, 2000));
  for (let i = 0; i < Math.min(olds.length, news.length); i++) ok(`rendered change ${i + 1}: same line breaks, font and column`, JSON.stringify(olds[i].lines) === JSON.stringify(news[i].lines) && olds[i].font === news[i].font && olds[i].left === news[i].left && olds[i].width === news[i].width, `${JSON.stringify(olds[i])} vs ${JSON.stringify(news[i])}`);
  ok('a closed toggle with a change in it is open while it waits', await page.evaluate(() => { const t = document.querySelector('.rich .toggle'); return t?.dataset.open === 'false' && t.classList.contains('rv-open') && t.querySelector('li').offsetHeight > 0; }));
  const marks = await page.evaluate(() => [...document.querySelectorAll('.rich .rv-old li, .rich li.rv-add')].filter((li) => /inner b/.test(li.textContent)).map((li) => {
    const list = li.parentElement; let n = Number(list.getAttribute('start') ?? 1); for (let e = li.previousElementSibling; e; e = e.previousElementSibling) if (e.matches('li')) n += 1;
    return `${getComputedStyle(list).listStyleType} ${n}`; }));
  ok('red and green list items carry the same number', marks.length === 2 && marks[0] === marks[1], JSON.stringify(marks));
  await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); s.toggleRendered(p.id, f); }, f); await at(900);
  // Raw: an old line and the new line that differs only in its last word wrap at the same words.
  const raw = await page.evaluate(() => {
    const zone = [...document.querySelectorAll('.editor-host .rv-zone.rv-old > div')].find((z) => z.textContent.startsWith('This sentence'));
    const r = document.createRange(); r.selectNodeContents(zone);
    const tops = []; const ends = [];
    const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT); let last = null; let word = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) for (let i = 0; i < n.textContent.length; i++) {
      r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getClientRects()[0]; if (!b) continue;
      if (last !== null && b.top > last + 4) ends.push(word.trim().split(/\s+/).pop().replace(/\u2060/g, ''));
      last = b.top; word += n.textContent[i];
    }
    const lines = [...document.querySelectorAll('.editor-host .view-line')].map((l) => ({ top: l.getBoundingClientRect().top, t: l.textContent.replace(/\u00a0/g, ' ') })).sort((a, b) => a.top - b.top);
    const at = lines.findIndex((l) => l.t.startsWith('This sentence') && l.t.length > 30);
    const newEnds = []; for (let k = at; k < lines.length - 1 && !lines[k + 1].t.startsWith('-') && lines[k + 1].t.trim() && !lines[k + 1].t.startsWith('This'); k++) newEnds.push(lines[k].t.trim().split(/\s+/).pop());
    const z = zone; const cs = getComputedStyle(z);
    return { ends, newEnds, rows: lines.slice(at, at + 3).map((l) => l.t.length), maxw: z.style.maxWidth, zf: cs.fontFamily.slice(0, 30) + ' ' + cs.fontSize + ' ' + cs.letterSpacing, lf: (() => { const v = document.querySelector('.editor-host .view-line span span'); const c = getComputedStyle(v); return c.fontFamily.slice(0, 30) + ' ' + c.fontSize + ' ' + c.letterSpacing; })() };
  });
  ok('raw: red and green rows end at the same words', JSON.stringify(raw.ends) === JSON.stringify(raw.newEnds) && raw.ends.length > 0, JSON.stringify(raw));
}
