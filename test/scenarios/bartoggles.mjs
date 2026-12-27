// ⌘R always opens or closes the AI sidebar and ⌘L the navigator, wherever the keyboard is: a terminal, a note (with words
// selected or not), the sidebar's own box, the palette, a script's box, a PDF. Held down, each still acts once.
import fs from 'node:fs';
import path from 'node:path';

export const settings = { autoUpdate: false };
export default async function ({ app, page, work, shot }) {
  let bad = 0;
  const wait = (ms) => page.waitForTimeout(ms);
  const bars = () => page.evaluate(() => ({ left: window.__store.getState().sidebar.visible, right: !!document.querySelector('.view-agent.is-on') }));
  const say = (ok, what) => { if (!ok) bad++; console.log(ok ? 'ok ' : '!! ', what); };
  /** Presses each key twice from a state `ready` sets up again before every press: each press must flip its own bar and only that. */
  const flips = async (where, ready) => {
    for (const [key, bar] of [['Meta+r', 'right'], ['Meta+l', 'left']]) for (const n of [1, 2]) {
      await ready();
      const was = await bars();
      await page.keyboard.press(key); await wait(450);
      const now = await bars();
      const other = bar === 'left' ? 'right' : 'left';
      say(now[bar] === !was[bar] && now[other] === was[other], `${where}: ${key} #${n} ${bar} ${was[bar]} -> ${now[bar]}`);
    }
  };
  const open = (file) => page.evaluate((p) => window.__store.getState().openFile(p), file);

  await flips('terminal', async () => { await page.locator('.term-host').first().click(); await wait(100); });

  await open(path.join(work, 'notes', 'plan.md'));
  await page.locator('.rich p').first().waitFor({ timeout: 8000 });
  await flips('note', async () => { await page.locator('.rich p').first().click(); await wait(100); });
  await flips('note, words selected', async () => { await page.locator('.rich p').first().dblclick(); await wait(200); });

  // From the sidebar's own box: shut from there, then both keys with it open.
  await page.keyboard.press('Meta+r'); await wait(500);
  say((await bars()).right, 'sidebar open to type in');
  await page.locator('.agent-panel .agent-input').first().click();
  await page.keyboard.press('Meta+l'); await wait(300); await page.keyboard.press('Meta+l'); await wait(300);
  await page.locator('.agent-panel .agent-input').first().click();
  await page.keyboard.press('Meta+r'); await wait(450);
  say(!(await bars()).right, 'sidebar box: Meta+r closes it');

  // Held down.
  for (const [key, bar] of [['r', 'right'], ['l', 'left']]) {
    const was = await bars();
    await page.keyboard.down('Meta');
    for (let i = 0; i < 4; i++) await page.keyboard.down(key);
    await page.keyboard.up(key); await page.keyboard.up('Meta'); await wait(450);
    say((await bars())[bar] === !was[bar], `held: Meta+${key} acts once`);
  }

  const palette = (mode) => page.evaluate((m) => window.__store.getState().openPalette(m), mode);
  await flips('palette', async () => { await palette('commands'); await wait(250); });
  say(!(await page.evaluate(() => !!window.__store.getState().palette)), 'palette: gone after a bar key');

  // A key being recorded in the palette is recorded, not acted on.
  const was = await bars();
  await palette('keys'); await wait(300);
  await page.keyboard.type('Toggle AI'); await wait(200); await page.keyboard.press('Enter'); await wait(300);
  await page.getByRole('button', { name: 'Add shortcut' }).click(); await wait(150);
  await page.keyboard.press('Meta+l'); await wait(300);
  say((await page.locator('.shortcut-error').textContent({ timeout: 1000 }).catch(() => '')).includes('Toggle navigator') && (await bars()).left === was.left, 'recording a shortcut: Meta+l is not acted on');
  await page.keyboard.press('Escape'); await wait(150); await page.keyboard.press('Escape'); await wait(150); await page.keyboard.press('Escape'); await wait(150); await page.keyboard.press('Escape'); await wait(300);

  // A script's box.
  const scripts = path.join(work, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  fs.writeFileSync(path.join(scripts, 'ask.sh'), `#!/bin/bash\n# @raycast.title ask\n# @raycast.argument1 { "type": "text", "placeholder": "say" }\n# @astrolabe.key ctrl+cmd+y\necho hi\n`, { mode: 0o755 });
  await page.evaluate((d) => window.__store.getState().updateSettings({ scriptsFolder: d }), scripts); await wait(800);
  await flips("script's box", async () => {
    if (await page.locator('.script-ask').count()) return;
    await page.keyboard.press('Control+Meta+y'); await page.locator('.script-ask input:focus').waitFor({ timeout: 2000 });
  });
  await page.keyboard.press('Escape'); await wait(200);

  // A PDF has a frame of its own, which has the keyboard once it is clicked.
  const pdf = path.join(work, 'sample.pdf');
  fs.writeFileSync(pdf, Buffer.from(await app.evaluate(async ({ BrowserWindow }) => [...await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})])));
  await open(pdf);
  await page.locator('iframe[title="sample.pdf"]').waitFor({ timeout: 8000 });
  await wait(1500);
  // What the main process is told of a real key press there. (Playwright's own presses skip that step.)
  const press = (letter) => app.evaluate(({ BrowserWindow }, letter) => {
    BrowserWindow.getAllWindows()[0].webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: letter, code: `Key${letter.toUpperCase()}`, meta: true, control: false, alt: false, shift: false, isAutoRepeat: false });
  }, letter);
  for (const [key, bar] of [['Meta+r', 'right'], ['Meta+l', 'left']]) for (const n of [1, 2]) {
    const box = await page.locator('iframe[title="sample.pdf"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(400);
    const inFrame = await page.evaluate(() => document.activeElement?.tagName);
    const was = await bars();
    await press(key.at(-1)); await wait(500);
    const now = await bars();
    say(inFrame === 'IFRAME' && now[bar] === !was[bar], `pdf (keyboard in ${inFrame}): ${key} #${n} ${bar} ${was[bar]} -> ${now[bar]}`);
  }
  await shot('bartoggles');
  console.log(bad ? `!! ${bad} failed` : 'all ok');
}
