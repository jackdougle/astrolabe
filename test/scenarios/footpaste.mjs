// Footnotes in a rendered note, Markdown pasted into one, and (on light themes) the outside-change marks and the
// editor's shade beside the terminal's.
import fs from 'node:fs';
import path from 'node:path';

export const settings = { zoom: 1, previewTabs: false };
export default async function ({ page, shot, work }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const file = path.join(work, 'notes', 'foot.md');
  const filler = Array.from({ length: 30 }, (_, i) => `Filler paragraph ${i + 1}.`).join('\n\n');
  const START = `# Notes\n\nA claim that needs a source.[^1] And another one.[^why]\n\n${filler}\n\n[^1]: The **first** source, with a [link](https://example.com).\n\n[^why]: Because it is so.\n`;
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f).getValue(), file);
  fs.writeFileSync(file, START);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), file);
  await at(1500);
  const refs = await page.$$eval('.rich sup.fn-ref', (e) => e.map((x) => x.textContent));
  ok('references are numbered', JSON.stringify(refs) === '["1","2"]', JSON.stringify(refs));
  ok('two footnotes, no source blocks', await page.$$eval('.rich .fn-def', (e) => e.length) === 2 && await page.$$eval('.rich pre', (e) => e.length) === 0);
  const sizes = await page.evaluate(() => [parseFloat(getComputedStyle(document.querySelector('.rich p')).fontSize), parseFloat(getComputedStyle(document.querySelector('.fn-def p')).fontSize)]);
  ok('footnote text is 1pt smaller', Math.abs(sizes[0] - sizes[1] - 4 / 3) < 0.05, JSON.stringify(sizes));
  ok('opening changes nothing', await text() === START);
  await page.hover('.rich sup.fn-ref >> nth=0'); await at(300);
  ok('hover shows the footnote', (await page.$eval('.fn-pop', (e) => e.textContent)).includes('The first source'));
  await shot('foot-1-hover');
  await page.mouse.move(5, 400); await at(400);
  ok('and it goes away', !(await page.$('.fn-pop')));
  await page.click('.rich sup.fn-ref >> nth=0'); await at(900);
  const top = await page.$eval('.rich .fn-def', (e) => e.getBoundingClientRect().top / innerHeight);
  ok('a click goes to the footnote', top > 0 && top < 1, String(top));
  await shot('foot-2-bottom');
  await page.click('.rich .fn-def p >> nth=1'); await at(250); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.type(' Truly.'); await at(600);
  ok('editing a footnote writes it back', await text() === START.replace('it is so.', 'it is so. Truly.'), JSON.stringify((await text()).slice(-80)));
  await page.click('.rich p >> nth=0'); await at(250); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.type(' More.[^1] ok'); await at(600);
  ok('a typed reference is a number', await page.$$eval('.rich sup.fn-ref', (e) => e.length) === 3 && (await text()).includes('More.[^1] ok'), JSON.stringify((await text()).slice(0, 120)));
  await page.click('.rich .fn-def p >> nth=1'); await at(250); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('[^3]: Third one'); await at(700);
  ok('a typed footnote is made', await page.$$eval('.rich .fn-def', (e) => e.length) === 3, JSON.stringify((await text()).slice(-90)));

  // ----- ⌥⌘F -----
  await page.click('.rich p:text-is("Filler paragraph 1.")'); await at(250); await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.press('Alt+Meta+f'); await at(300); await page.keyboard.type('Fourth note.'); await at(700);
  let t = await text();
  ok('⌥⌘F (rendered): a number at the caret, its footnote in number order (before the unreferenced [^3]), caret in it', t.includes('Filler paragraph 1.[^4]') && /\[\^4\]: Fourth note\.\n\n\[\^3\]: Third one\n$/.test(t) && await page.$$eval('.rich .fn-def', (e) => e.length) === 4, JSON.stringify(t.slice(0, 160) + ' … ' + t.slice(-60)));
  await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); s.toggleRendered(p.id, f); }, file); await at(700);
  await page.click('.editor-host .view-line >> nth=0'); await page.keyboard.press('End');
  await page.keyboard.press('Alt+Meta+f'); await at(300); await page.keyboard.type('Fifth.'); await at(300);
  t = await text();
  ok('⌥⌘F (raw): the same', t.startsWith('# Notes[^5]') && /\[\^4\]: Fourth note\.\n\n\[\^3\]: Third one\n\n\[\^5\]: Fifth\.\n$/.test(t) && !(await page.$('.findbar, .find-widget.visible')), JSON.stringify(t.slice(-80)));
  await page.keyboard.press('Meta+s'); await at(300);
  await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); s.toggleRendered(p.id, f); }, file); await at(700);

  // ----- paste -----
  const paste = (data) => page.evaluate((data) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(data)) dt.setData(k, v);
    document.querySelector('.rich').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);
  const MD = '## Pasted\n\nSome **bold** and a [site](https://example.org).[^9]\n\n- one\n- two\n\n[^9]: Nine.';
  for (const [name, data] of [
    ['plain', { 'text/plain': MD }],
    ['from a code editor', { 'text/plain': MD, 'text/html': '<div><span>## Pasted</span></div>', 'vscode-editor-data': '{"mode":"markdown"}' }],
    ['with colouring HTML', { 'text/plain': MD, 'text/html': '<pre><span style="color:red">## Pasted</span></pre>' }],
  ]) {
    const f = path.join(work, 'notes', `paste-${name.replaceAll(' ', '-')}.md`);
    fs.writeFileSync(f, 'Start.\n');
    await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(900);
    await page.click('.rich p', { timeout: 4000 }).catch(async (e) => { console.log(e.message.slice(0, 900)); await shot('stuck'); });
    await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.press('Enter');
    console.log('before', JSON.stringify(await page.evaluate(() => [document.querySelector('.rich').innerHTML.slice(0, 300), document.getSelection().anchorNode?.textContent])));
    await paste(data); await at(700);
    const got = await page.evaluate(() => ({ h2: document.querySelector('.rich h2')?.textContent, b: document.querySelector('.rich strong')?.textContent, a: document.querySelector('.rich a')?.textContent, li: document.querySelectorAll('.rich li').length, pre: document.querySelectorAll('.rich pre').length, fn: document.querySelectorAll('.rich sup.fn-ref').length }));
    const out = await page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f).getValue(), f);
    ok(`paste ${name}`, got.h2?.includes('Pasted') && got.b === 'bold' && got.a === 'site' && got.li === 2 && !got.pre && got.fn === 1 && out.includes('[^9]: Nine.') && !out.includes('\\['), `${JSON.stringify(got)} ${JSON.stringify(out)}`);
  }
  await page.keyboard.press('Enter'); await paste({ 'text/plain': 'just *it*' }); await at(500);
  ok('inline paste', await page.evaluate(() => [...document.querySelectorAll('.rich em')].some((e) => e.textContent === 'it')));

  // ----- the marks on outside changes, and the shades, on light themes -----
  const d = path.join(work, 'notes', 'diff.md');
  const A = ['# Diff', '', 'Read [the old page](https://example.com/old) and **this**.', '', '- keep me', '- change me with a [link](https://example.com)', '', 'End.', ''];
  fs.writeFileSync(d, A.join('\n'));
  for (const theme of ['pure-white', 'github-light']) {
    await page.evaluate((theme) => window.__store.getState().updateSettings({ theme }), theme);
    await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), d); await at(1100);
    const B = A.slice(); B[2] = 'Read [the new page](https://example.com/new) and **that**.'; B[5] = '- changed, with a [link](https://example.com/2)'; B.splice(7, 0, 'Added line.', '');
    fs.writeFileSync(d, B.join('\n')); await at(1100);
    const r = await page.evaluate(() => ({ links: document.querySelectorAll('.rich .rv-old a').length, same: getComputedStyle(document.querySelector('.rich .rv-old')).fontSize === getComputedStyle(document.querySelector('.rich p')).fontSize, term: getComputedStyle(document.querySelector('.app')).backgroundColor, ed: getComputedStyle(document.querySelector('.editor-pane')).backgroundColor }));
    ok(`${theme}: old links render at the text's size`, r.links === 2 && r.same, JSON.stringify(r));
    await shot(`diff-${theme}-rendered`);
    await page.keyboard.press('Shift+Meta+r');
    await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); if (p.files.find((x) => x.path === f).rendered) s.toggleRendered(p.id, f); }, d); await at(800);
    await shot(`diff-${theme}-raw`);
    await page.click('.changes-bar .rv-undo'); await at(900);
    await page.evaluate((f) => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); if (!p.files.find((x) => x.path === f).rendered) s.toggleRendered(p.id, f); }, d); await at(500);
  }
}
