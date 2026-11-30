// Markdown's marks typed in the rendered view, in either order: the pair first and the words put inside, or left
// to right. `code`, **bold**, *italic*, ~~struck~~; ``` and Enter makes a code block, ``` on the last line ends it.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { zoom: 1 };
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const f = path.join(work, 'notes', 'marks.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '# Marks\n\nStart\n');
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), f); await at(1200);
  const text = () => page.evaluate((f) => window.__monaco.editor.getModels().find((m) => m.uri.path === f && !m.uri.query).getValue(), f);
  const lastLine = async () => (await text()).trimEnd().split('\n').pop();
  const line = async () => { await page.click('.rich > p >> nth=-1'); await at(150); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.press('Enter'); await at(100); };
  const k = (key, n = 1) => (async () => { for (let i = 0; i < n; i++) await page.keyboard.press(key); })();
  const t = (s) => page.keyboard.type(s, { delay: 25 });

  // Pair first, words inside, then on past the closer.
  const inside = async (name, pair, want, exit = 'ArrowRight') => {
    await line(); await t('a '); await t(pair + pair); await k('ArrowLeft', pair.length); await t('word up'); await at(150);
    if (exit === 'ArrowRight') await k('ArrowRight'); else await t(exit);
    await t(' after'); await at(500);
    ok(`${name}: pair first, words inside`, await lastLine() === want, JSON.stringify(await lastLine()));
  };
  await inside('code', '`', 'a `word up` after');
  await inside('code, closer typed to step out', '`', 'a `word up` after', '`');
  await inside('bold', '**', 'a **word up** after');
  await inside('bold, closer typed', '**', 'a **word up** after', '**');
  await inside('italic', '*', 'a *word up* after');
  await inside('strike', '~~', 'a ~~word up~~ after');
  await inside('strike, closer typed', '~~', 'a ~~word up~~ after', '~~');

  // Left to right.
  const ltr = async (name, typed, want) => { await line(); await t(typed); await at(500); ok(`${name}: left to right`, await lastLine() === want, JSON.stringify(await lastLine())); };
  await ltr('code', 'x `y z` w', 'x `y z` w');
  await ltr('bold', 'x **y z** w', 'x **y z** w');
  await ltr('italic', 'x *y z* w', 'x *y z* w');
  await ltr('strike', 'x ~~y z~~ w', 'x ~~y z~~ w');
  await ltr('a lone tilde and a path stay as typed', 'about ~5 in ~/notes', 'about ~5 in ~/notes');
  await ltr('snake_case stays', 'my_var_name here', 'my_var_name here');
  await ltr('2 * 3 * 4 stays (as plain asterisks)', '2 * 3 * 4', '2 \\* 3 \\* 4');

  // Opener typed last, before words that already end in the closer.
  await line(); await t('see these words` now'); await at(200);
  for (let i = 0; i < 'these words` now'.length; i++) await k('ArrowLeft');
  await t('`'); await at(500);
  ok('opener typed last', await lastLine() === 'see `these words` now', JSON.stringify(await lastLine()));

  // Code block.
  await line(); await t('```'); await k('Enter'); await at(200); await t('let x = 1;'); await k('Enter'); await t('```'); await k('Enter'); await at(200); await t('Below.'); await at(600);
  ok('``` Enter makes a code block, ``` Enter ends it', (await text()).endsWith('```\nlet x = 1;\n```\n\nBelow.\n'), JSON.stringify((await text()).slice(-60)));
  ok('the block is shown as code', await page.evaluate(() => !!document.querySelector('.rich pre')));
  await line(); await t('```js'); await k('Enter'); await at(200); await t('f()'); await at(500);
  ok('```js Enter: with its language', (await text()).includes('```js\nf()\n```'), JSON.stringify((await text()).slice(-40)));
  await shot('inlinemarks');
}
