// Floating cards (tooltip, update notice, toast, palette) are glass outside Liquid glass mode too.
import path from 'node:path';
export default async function ({ page, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  await page.evaluate((f) => window.__store.getState().openFile(f, null, { keep: true }), path.join(work, 'notes', 'plan.md')); await at(1400);
  await page.evaluate(() => {
    const n = document.createElement('div'); n.className = 'update-notice';
    n.innerHTML = '<span class="update-dot"></span>Astrolabe has an update<button class="update-go">Reload</button><button class="update-x">×</button>';
    document.querySelector('.app').append(n);
    window.__store.getState().showToast('Path copied', 60000);
  });
  const tipped = page.locator('[data-tip]').first();
  const box = await tipped.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await at(900);
  console.log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.tooltip, .update-notice, .toast')].map((e) => {
    const c = getComputedStyle(e); return { cls: e.className, bg: c.backgroundColor, img: c.backgroundImage.slice(0, 40), blur: c.backdropFilter, color: c.color, font: c.fontFamily.slice(0, 30) };
  }))));
  await shot('float-cards');
  await page.keyboard.press('Meta+Shift+p'); await at(600); await page.keyboard.press('Escape'); await at(300); await page.keyboard.press('Meta+0'); await at(900); await page.mouse.move(5,600); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await at(900); await shot('float-light'); await page.keyboard.press('Meta+Shift+p'); await at(600); await shot('float-light-palette');
}
