// A highlighted passage taken to the AI sidebar carries its line numbers and the text around it, from the rendered
// view and the raw one, typing not yet saved included.
import fs from 'node:fs';
import path from 'node:path';

export default async function ({ page, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  let ok = true;
  const check = (name, pass, extra) => { ok &&= pass; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : `  (${JSON.stringify(extra)})`}`); };
  const file = path.join(work, 'ask.md');
  fs.writeFileSync(file, '# Title\n\nThe first paragraph.\n\nA **bold** second paragraph with a target word.\n\n- alpha item\n- beta item\n- gamma item\n\nThe last paragraph.\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), file);
  await page.locator('.rich p').first().waitFor();
  await at(500);
  const quote = () => page.evaluate(() => window.__chat.getState().quote);
  const take = async (needle) => {
    await page.evaluate((needle) => {
      const walk = document.createTreeWalker(document.querySelector('.rich .ProseMirror') ?? document.querySelector('.rich'), NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode());) {
        const i = n.data.indexOf(needle);
        if (i < 0) continue;
        n.parentElement.closest('[contenteditable="true"]')?.focus();
        document.getSelection().setBaseAndExtent(n, i, n, i + needle.length);
        return;
      }
    }, needle);
    await at(300);
    await page.keyboard.press('Meta+r');
    await at(500);
    const got = await quote();
    await page.keyboard.press('Meta+r'); await at(400);
    await page.evaluate(() => window.__chat.setState({ quote: null }));
    return got;
  };

  let q = await take('target word');
  check('rendered: the line', q?.lines?.[0] === 5 && q.lines[1] === 5, q);
  check('rendered: the text around it', q?.context?.from === 1 && q.context.to === 11 && q.context.text.includes('The first paragraph.'), q);
  q = await take('beta item');
  check('rendered: a line inside a list', q?.lines?.[0] === 8 && q.lines[1] === 8, q);

  await page.keyboard.press('Meta+Alt+r');
  await page.locator('.monaco-editor .view-line').first().waitFor();
  await at(500);
  await page.locator('.view-line', { hasText: 'last' }).click();
  await page.keyboard.press('End'); await page.keyboard.type(' Unsaved.'); await page.keyboard.press('Shift+Home');
  await at(300);
  await page.keyboard.press('Meta+r'); await at(500);
  q = await quote();
  check('raw: the line, with unsaved typing', q?.lines?.[0] === 11 && q.passage.includes('Unsaved.') && q.context?.text.includes('gamma item'), q);
  if (!ok) process.exitCode = 1;
}
