// Selecting text on a light theme leaves it as crisp, dark and the same size as before.
export const settings = { theme: 'github-light-hc', fontFamily: 'JetBrains Mono', fontWeight: 600, outputWeight: 500 };
export default async function ({ page, run, type, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  await run(`cd ${work}`);
  await run('echo "The quick brown fox jumps over the lazy dog 0123456789"');
  console.log('gpu canvases:', await page.evaluate(() => document.querySelectorAll('.term-host canvas').length), 'dom rows:', await page.evaluate(() => document.querySelectorAll('.term-host .xterm-rows').length));
  const host = await page.locator('.term-host').first().boundingBox();
  const clip = { x: host.x, y: host.y, width: Math.min(700, host.width), height: 140 };
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-term-before.png`, clip });
  await page.mouse.move(host.x + 30, host.y + 52); await page.mouse.down();
  await page.mouse.move(host.x + 400, host.y + 52, { steps: 8 }); await page.mouse.up(); await at(400);
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-term-after.png`, clip });
  await page.keyboard.press('Meta+o'); await at(350); await type('plan'); await page.keyboard.press('Enter'); await at(1200);
  const note = await page.locator('.rich').first().boundingBox();
  const nclip = { x: note.x, y: note.y, width: Math.min(700, note.width), height: 220 };
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-note-before.png`, clip: nclip });
  await page.keyboard.press('Meta+a'); await at(400);
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-note-after.png`, clip: nclip });
  await page.keyboard.press('Meta+Shift+r'); await at(800);
  await page.mouse.click(note.x + 600, note.y + 300); await at(300);
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-raw-before.png`, clip: nclip });
  await page.keyboard.press('Meta+a'); await at(400);
  await page.screenshot({ path: `${process.env.SHOTS}/lightsel-raw-after.png`, clip: nclip });
}
