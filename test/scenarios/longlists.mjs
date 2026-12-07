// Long palette lists show 100 rows, then 100 more each time they are scrolled to the end. Fonts used last come first,
// with a line under them, and the catalogue leaves out other families' variants.
export default async function ({ page, type, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const fs = await import('node:fs');
  for (let i = 0; i < 260; i++) fs.writeFileSync(`${work}/notes/n${String(i).padStart(3, '0')}.md`, `# ${i}\n`);
  await run(`cd ${work}`);
  const count = () => page.evaluate(() => document.querySelectorAll('.palette-list .palette-row').length);
  const toEnd = async () => { await page.evaluate(() => { const l = document.querySelector('.palette-list'); l.scrollTop = l.scrollHeight; l.dispatchEvent(new Event('scroll')); }); await at(400); };
  await page.keyboard.press('Meta+o'); await at(1200);
  console.log('⌘O rows:', await count());
  await toEnd(); console.log('after scrolling to the end:', await count());
  await toEnd(); console.log('again:', await count());
  await toEnd(); console.log('again:', await count());
  await page.keyboard.press('Escape'); await at(300);
  const fonts = async (label) => {
    await page.evaluate(() => window.__store.getState().openPalette?.('fonts-notes')); await at(2500);
    const info = await page.evaluate(() => ({ rows: [...document.querySelectorAll('.palette-list .palette-row')].slice(0, 6).map((r) => `${r.querySelector('.palette-label')?.textContent}${r.classList.contains('has-rule') ? ' ——' : ''}`) }));
    console.log(label, info.rows.join(' | '), '| rows:', await count());
  };
  await fonts('fonts, nothing used yet:');
  await type('Lora'); await at(400); await page.keyboard.press('Enter'); await at(600);
  await fonts('after choosing Lora:');
  await shot('longlists-fonts');
  await type('roboto'); await at(500);
  console.log('roboto:', await page.evaluate(() => [...document.querySelectorAll('.palette-list .palette-label')].map((r) => r.textContent).join(', ')));
  await page.keyboard.press('Escape');
  const total = await page.evaluate(async () => (await window.__fontsCount?.()) ?? null);
}
