// The update notice also comes up when the settings file is changed from outside, offering Reload, which brings the
// change in; the window's own changes, and what it finds at the start, never bring it up.
import fs from 'node:fs';
import path from 'node:path';
export default async function ({ page, cfg }) {
  const file = path.join(cfg, 'settings.json');
  const check = (name, ok, detail = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` | ${detail}` : ''}`);
  const notice = () => page.evaluate(() => document.querySelector('.update-notice')?.textContent ?? null);
  await page.waitForTimeout(6000);
  check('no notice at the start', (await notice()) === null, String(await notice()));
  await page.evaluate(() => window.__store.getState().updateSettings({ fontSize: 13 }));
  await page.waitForTimeout(6000);
  check('a change made in the window brings no notice', (await notice()) === null, String(await notice()));
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  d.scriptsFolder = '/tmp/somewhere-else';
  d.notesSize = 1.2;
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  await page.waitForTimeout(6500);
  check('a change from outside brings the notice', ((await notice()) ?? '').includes('Settings changed'), String(await notice()));
  await page.evaluate(() => window.__store.getState().updateSettings({ fontSize: 14 }));
  await page.waitForTimeout(600);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('a change made in the window keeps the outside change', after.scriptsFolder === '/tmp/somewhere-else' && after.fontSize === 14, JSON.stringify({ s: after.scriptsFolder, f: after.fontSize }));
  await page.click('.update-go');
  await page.waitForTimeout(5000);
  check('Reload takes the change in', await page.evaluate(() => window.__store.getState().settings.notesSize === 1.2));
  check('and the notice goes', (await notice()) === null, String(await notice()));
}
