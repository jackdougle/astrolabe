import fs from 'node:fs';
import path from 'node:path';

export default async function ({ page, work }) {
  const open = (file) => page.evaluate((p) => window.__store.getState().openFile(p), file);
  for (const ext of ['png', 'svg', 'jpeg']) {
    const file = path.join(work, 'preview %20 #1.' + ext.toUpperCase());
    if (ext === 'jpeg') {
      const data = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    } else {
      fs.copyFileSync('build/icon.' + ext, file);
    }
    await open(file);
    await page.waitForFunction((name) => {
      const img = document.querySelector('.image-preview img');
      return img?.alt === name && img.naturalWidth > 0 && img.getBoundingClientRect().width > 0;
    }, path.basename(file), { timeout: 5000 });
  }
  await open(path.join(work, 'missing.png'));
  await page.locator('.image-preview [role=status]').waitFor();
  await open(path.join(work, 'main.py'));
  await page.getByText('greet', { exact: true }).first().waitFor();
  console.log('ok  PNG, SVG, JPEG, missing image and return to text');
}
