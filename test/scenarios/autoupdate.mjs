// Updating by itself: once a file under src/ changes and stays put for a few seconds, the window rebuilds its
// interface and reloads where it stands without the notice, the shell keeping its process. Run it in a copy of the
// source folder: it touches src/main.tsx there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

export default async function ({ page, run, work }) {
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  await run(`cd ${work}`);
  await page.waitForTimeout(1500);
  const pid = () => page.evaluate(() => [...window.__sessions.values()][0]?.pid ?? null).catch(() => null);
  const before = await pid();
  await page.evaluate(() => { window.__old = true; });
  const f = path.join(root, 'src', 'main.tsx'); const now = new Date(); fs.utimesSync(f, now, now);
  const t0 = Date.now();
  let sawNotice = false;
  const watch = setInterval(() => { page.evaluate(() => !!document.querySelector('.update-notice')).then((v) => { if (v) sawNotice = true; }, () => {}); }, 300);
  let reloaded = false;
  try {
    await page.waitForFunction(() => !window.__old && window.__store?.getState().ready, null, { timeout: 45000, polling: 300 });
    reloaded = true;
  } catch {}
  clearInterval(watch);
  const took = Date.now() - t0;
  check('the window reloads by itself after a change to the interface', reloaded, `${took}ms`);
  check('it waited for the source to be quiet first', took > 5500, `${took}ms`);
  check('no notice was shown for it', !sawNotice);
  const after = await pid();
  check('the shell is the same process', before === null || before === after, `${before} → ${after}`);
  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
  if (!checks.every(Boolean)) process.exitCode = 1;
}
