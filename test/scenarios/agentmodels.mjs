// The AI sidebar's Claude models are the ones Claude Code itself reports, so a new one shows with no change here.
import fs from 'node:fs';
import path from 'node:path';
let list;
const model = (id, name, more = {}) => ({ value: id, resolvedModel: id, displayName: name, supportedEffortLevels: ['low', 'high'], ...more });
export function setupAgents(cfg) {
  const bin = path.join(cfg, 'agents'); fs.mkdirSync(bin, { recursive: true });
  list = path.join(cfg, 'models.json');
  fs.writeFileSync(list, JSON.stringify([{ ...model('claude-old-1', 'Old 1'), value: 'default', displayName: 'Default' }, model('claude-old-1', 'Old 1', { supportsFastMode: true })]));
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
process.stdin.once('data', () => console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', response: { models: JSON.parse(require('fs').readFileSync(${JSON.stringify(list)}, 'utf8')) } } })));
`, { mode: 0o755 });
  return bin;
}
export default async function ({ page, shot }) {
  const ok = (name, pass, detail = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  const at = (ms) => page.waitForTimeout(ms);
  const rows = async () => { await page.click('.agent-model'); await at(2500); const r = await page.evaluate(() => [...document.querySelectorAll('.agent-menu-row')].map((e) => e.textContent)); await page.keyboard.press('Escape'); await at(200); return r; };
  await page.keyboard.press('Meta+r');
  const t0 = Date.now();
  await page.waitForFunction(() => window.__chat.getState().status.claude?.models?.length, null, { timeout: 20000 }).catch(() => {});
  console.log('first list after', Date.now() - t0, 'ms', JSON.stringify(await page.evaluate(() => window.__chat.getState().status.claude)));
  let r = await rows();
  ok('lists what Claude Code reports, without "Default"', r.join() === 'Claude Old 1', r.join());
  fs.writeFileSync(list, JSON.stringify([model('claude-new-2', 'New 2'), model('claude-old-1', 'Old 1')]));
  // As if five minutes had gone by since the last look.
  await page.evaluate(() => window.__chat.setState((c) => ({ status: { ...c.status, claude: { ...c.status.claude, at: 0 } } })));
  r = await rows();
  ok('a new model joins the open list by itself', r.join() === 'Claude New 2,Claude Old 1', r.join());
  await shot('agentmodels');
}
