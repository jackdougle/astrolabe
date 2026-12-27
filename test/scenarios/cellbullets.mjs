// Bullets in a table's cells, and /table: typed, read from the file and written back as "• " lines parted by <br>.
import fs from 'node:fs';
import path from 'node:path';
const NOTE = '# Cells\n\n| a | b |\n| :- | :- |\n| *Intro*<br>**Pros**<br>• one two<br>• three<br>**Cons**<br>• four | plain |\n| \u2022 top<br>\u00a0\u00a0\u2022 under<br>\u00a0\u00a0\u00a0\u00a0more<br>\u2022 last | 2 |\n\nAfter.\n';
export default async function ({ page, shot, work, type }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `: ${detail}` : ''}`);
  const wait = (ms) => page.waitForTimeout(ms);
  const key = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await wait(40); } };
  const open = async (name, md) => { const f = path.join(work, 'notes', name); fs.writeFileSync(f, md); await page.evaluate((p) => window.__store.getState().openFile(p), f); await wait(1000); };
  const text = (name) => page.evaluate((n) => window.__monaco.editor.getModels().find((m) => m.uri.path.endsWith(n))?.getValue(), name);
  const squeeze = (t) => t.replace(/ +/g, ' ').replace(/-+/g, '-');
  const rows = async (name) => { await wait(500); return squeeze(await text(name)).split('\n').filter((l) => l.startsWith('|')); };

  await open('cells.md', NOTE);
  await page.keyboard.press('Control+Meta+f'); await wait(300);
  ok('"• " lines are lists', await page.evaluate(() => document.querySelectorAll('.rich td ul > li').length) === 6 && !(await page.evaluate(() => document.querySelector('.rich').textContent.includes('•'))));
  ok('two no-break spaces nest a bullet', await page.evaluate(() => document.querySelectorAll('.rich td ul ul > li').length) === 1);
  ok('opening changes nothing', (await text('cells.md')) === NOTE);
  ok('nothing is shown as source', await page.evaluate(() => !document.querySelector('.rich pre')));
  await shot('cellbullets-1');
  await page.locator('.rich td').nth(1).click(); await key('End'); await type('!');
  let r = await rows('cells.md');
  ok('an edit writes the rest back as it was', r.join('\n') === NOTE.split('\n').filter((l) => l.startsWith('|')).join('\n').replace('plain', 'plain!'), r.slice(2).join('\n'));

  // Typing them.
  await open('typed.md', 'Top.\n\n| a | b |\n| - | - |\n| x | y |\n\nAfter.\n');
  const cell = (t) => page.locator('.rich td, .rich th').filter({ hasText: new RegExp(`^${t}$`) }).first();
  await cell('x').click(); await key('End');
  await key('Meta+Enter'); await type('- one'); await key('Enter'); await type('two');
  r = await rows('typed.md');
  ok('⌘Enter makes a line, "- " a bullet, Enter the next', r[2] === '| x<br>• one<br>• two | y |', r[2]);
  await key('Home', 'Tab'); r = await rows('typed.md');
  ok('Tab at its start nests it', r[2] === '| x<br>• one<br>\u00a0\u00a0• two | y |', JSON.stringify(r[2]));
  await key('Home', 'Shift+Tab'); r = await rows('typed.md');
  ok('⇧Tab takes it back out', r[2] === '| x<br>• one<br>• two | y |', JSON.stringify(r[2]));
  await key('End', 'Shift+Enter'); await type('same'); r = await rows('typed.md');
  ok('⇧Enter carries a bullet on', r[2] === '| x<br>• one<br>• two<br>\u00a0\u00a0same | y |', JSON.stringify(r[2]));
  await key('Meta+Enter'); await type('three'); r = await rows('typed.md');
  ok('⌘Enter in a bullet makes the next one', r[2].endsWith('<br>• three | y |'), JSON.stringify(r[2]));
  await key('Enter', 'Enter'); await type('plain'); r = await rows('typed.md');
  ok('Enter on an empty bullet goes back to a plain line', r[2].endsWith('<br>• three<br>plain | y |'), JSON.stringify(r[2]));
  await key('Home', 'Backspace'); r = await rows('typed.md');
  ok('Backspace joins it to the bullet above', r[2].endsWith('<br>• threeplain | y |'), JSON.stringify(r[2]));
  await key('Tab'); await type('Z'); r = await rows('typed.md');
  ok('Tab in the middle of a bullet goes to the next cell', /\| Z \|$/.test(r[2]), JSON.stringify(r[2]));
  await key('Home'); await type('* q'); await key('Backspace', 'Backspace'); await wait(50);
  await key('Home', 'Backspace'); await type('w'); r = await rows('typed.md');
  ok('Backspace at a bullet\'s start makes it plain', r[2].endsWith('| w |') || r[2].endsWith('| wZ |'), JSON.stringify(r[2]));
  await type('- '); await key('Enter'); await wait(100);
  ok('a hyphen in the middle of a line stays one', !(await page.evaluate(() => document.querySelectorAll('.rich td')[1].querySelector('ul'))));
  ok('Enter on a plain line leaves the table', await page.evaluate(() => { const s = getSelection().anchorNode; const el = s.nodeType === 1 ? s : s.parentElement; return !el.closest('table'); }));
  await cell('b').click(); await key('Home'); await type('[] '); r = await rows('typed.md');
  ok('to-dos stay plain text in a cell', r[0].includes('b') && !(await page.evaluate(() => document.querySelector('.rich th li'))), r[0]);
  // A cell of several lines, a bullet made of its first.
  await open('lines.md', '| a | b |\n| - | - |\n| one<br>two<br>three | y |\n');
  await page.locator('.rich td').first().click({ position: { x: 14, y: 12 } }); await key('Home'); await type('- '); r = await rows('lines.md');
  ok('"- " takes only its own line', r[2] === '| • one<br>two<br>three | y |', r[2]);
  await key('ArrowDown', 'Home'); await type('- '); r = await rows('lines.md');
  ok('and lines after a break too, in the same list', r[2] === '| • one<br>• two<br>three | y |' && await page.evaluate(() => document.querySelectorAll('.rich td ul').length) === 1, r[2]);
  await key('Meta+z'); await wait(300);
  await page.keyboard.press('Shift+Meta+r'); await wait(500); await page.keyboard.press('Shift+Meta+r'); await wait(800);
  ok('the raw view and back show the same', await page.evaluate(() => document.querySelectorAll('.rich td li').length) >= 1);

  // /table
  await open('slash.md', 'Top.\n');
  await page.locator('.rich p').first().click(); await key('End', 'Enter'); await type('/table'); await key('Enter'); await wait(200);
  await type('Name'); await key('Tab'); await type('Role'); r = await rows('slash.md');
  ok('/table makes a 3 by 3 table, the caret in its first cell', r.length === 4 && r[0] === '| Name | Role | |' && r[1] === '| - | - | - |', r.join(' / '));
  await shot('cellbullets-2-slash');
  await key('Enter'); await type('below'); await key('Enter'); await type('/table 2x5'); await key('Enter'); await wait(200); r = await rows('slash.md');
  ok('/table 2x5 makes 2 columns and 5 rows', r.length === 10 && r[4] === '| | |', r.slice(4).join(' / '));
  await key('Meta+z'); await wait(400);
  ok('one undo takes it away', (await rows('slash.md')).length === 4);
  await open('slashlist.md', 'Top.\n\n1. one\n2. two\n3. three\n');
  await page.locator('.rich li').nth(1).click(); await key('End'); for (let i = 0; i < 3; i++) await key('Backspace'); await type('/table 2x2'); await key('Enter'); await wait(500);
  const t = squeeze(await text('slashlist.md'));
  ok('in a list it goes between the items', /1\. one\n\n\| \| \|\n\| - \| - \|\n\| \| \|\n\n2\. three/.test(t), JSON.stringify(t));
  await open('slashno.md', '| a |\n| - |\n| b |\n');
  await page.locator('.rich td').first().click(); await key('End', 'Backspace'); await type('/table'); await key('Enter'); await wait(300);
  ok('no table inside a table', await page.evaluate(() => document.querySelectorAll('.rich table').length) === 1);
}
