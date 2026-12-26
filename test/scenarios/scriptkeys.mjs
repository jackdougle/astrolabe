// Script commands (src/lib/scripts.ts): scripts with a Raycast header in the `scriptsFolder` run on their
// `@astrolabe.key`, and one that takes an argument asks for it in a box first.
import fs from 'node:fs';
import path from 'node:path';
export default async function ({ page, work }) {
  const dir = path.join(work, 'scripts');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(work, 'out.txt');
  fs.writeFileSync(path.join(dir, 'mark.sh'), `#!/bin/bash\n# @raycast.schemaVersion 1\n# @raycast.title mark\n# @astrolabe.key ctrl+cmd+m\necho "ran:$1" >> '${out}'\necho Marked\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'ask.sh'), `#!/bin/bash\n# @raycast.title ask\n# @raycast.argument1 { "type": "text", "placeholder": "say" }\n# @astrolabe.key ctrl+cmd+y\necho "said:$1" >> '${out}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'plain.sh'), `#!/bin/bash\necho "not a command" >> '${out}'\n`, { mode: 0o755 });
  await page.evaluate((d) => window.__store.getState().updateSettings({ scriptsFolder: d }), dir);
  await page.waitForTimeout(800);
  const read = () => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '');
  const check = (name, ok, detail = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` | ${detail}` : ''}`);

  await page.keyboard.press('Control+Meta+m'); await page.waitForTimeout(1200);
  check('key runs the script with no argument', read() === 'ran:\n', JSON.stringify(read()));
  check('its last line is shown', (await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '')).includes('Marked'));

  await page.keyboard.press('Control+Meta+y'); await page.waitForTimeout(400);
  check('a script with an argument asks first', await page.evaluate(() => !!document.querySelector('.script-ask input:focus')));
  check('the box shows the placeholder', await page.evaluate(() => document.querySelector('.script-ask input')?.placeholder === 'say'));
  await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  check('empty Enter does nothing when the text is required', !read().includes('said') && await page.evaluate(() => !!document.querySelector('.script-ask')));
  await page.keyboard.type('hello there'); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
  check('Enter runs it with the text', read().includes('said:hello there\n'), JSON.stringify(read()));
  check('the box goes away', await page.evaluate(() => !document.querySelector('.script-ask')));

  await page.keyboard.press('Control+Meta+y'); await page.waitForTimeout(400);
  await page.keyboard.type('never'); await page.keyboard.press('Escape'); await page.waitForTimeout(600);
  check('Esc drops it', !read().includes('never') && await page.evaluate(() => !document.querySelector('.script-ask')));

  check('a script without the header is no command', !read().includes('not a command') && await page.evaluate(() => !document.querySelectorAll('.script-ask').length));
  await page.keyboard.press('Meta+Shift+p'); await page.waitForTimeout(400); await page.keyboard.type('mark'); await page.waitForTimeout(300);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.palette-row')].map((r) => r.textContent));
  check('the palette lists it with its key', rows.some((r) => r.includes('mark')), JSON.stringify(rows.slice(0, 3)));
  await page.keyboard.press('Escape');
}
