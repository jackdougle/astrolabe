// AI sidebar: messages sent while a reply is being written wait under it and go together when it ends (or at once
// when it is stopped), and the model button names a model from the first moment, never "…".
import fs from 'node:fs';
import path from 'node:path';
export const settings = { autoUpdate: false };
export function setupAgents(cfg) {
  const bin = path.join(cfg, 'agents'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
process.on('SIGTERM', () => process.exit(143));
const out = (o) => console.log(JSON.stringify(o));
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    // The model list comes slowly, as a real account's can.
    setTimeout(() => out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
      { value: 'default', resolvedModel: 'claude-opus-9-9', displayName: 'Opus 9.9' },
      { value: 'opus', resolvedModel: 'claude-opus-9-9', displayName: 'Opus 9.9', supportedEffortLevels: ['low', 'medium', 'high'] },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-9-9', displayName: 'Sonnet 9.9' } ] } } }), 1500);
    return;
  }
  const text = m.message.content.at(-1).text;
  require('fs').appendFileSync(${JSON.stringify(path.join(cfg, 'given.txt'))}, text + '\\n=====\\n');
  out({ type: 'system', subtype: 'init', session_id: 's' + process.pid });
  out({ type: 'assistant', message: { id: 'x', content: [{ type: 'text', text: 'Reply to: ' + text.split('\\n')[0] }] } });
  if (text.includes('wait')) return;
  setTimeout(() => out({ type: 'result', subtype: 'success', session_id: 's' + process.pid }), text.includes('slow') ? 2500 : 0);
}).on('close', () => process.exit(0));
`, { mode: 0o755 });
  return bin;
}

export default async function ({ page, cfg, shot }) {
  page.setDefaultTimeout(8000);
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || extra === '' ? '' : `  (${extra})`}`); };
  const box = page.locator('.agent-input');
  const S = () => page.evaluate(() => { const c = window.__chat.getState(); return { turn: !!c.turn, queued: (c.queued ?? []).map((m) => m.text), said: c.messages.map((m) => m.text ?? (m.items ?? []).map((i) => i.text ?? '').join('')), stopped: c.messages.filter((m) => m.stopped).length }; });
  const ended = () => page.waitForFunction(() => !window.__chat.getState().turn && !(window.__chat.getState().queued ?? []).length, null, { timeout: 20000 });
  const send = async (text) => { await box.focus(); await page.keyboard.type(text); await page.keyboard.press('Enter'); await at(150); };
  const given = () => fs.readFileSync(path.join(cfg, 'given.txt'), 'utf8').split('\n=====\n').filter(Boolean);
  // Every name the model button ever shows.
  const watch = () => page.evaluate(() => {
    window.__names = [];
    const seen = () => { const t = document.querySelector('.agent-model-name')?.textContent; if (t != null && window.__names.at(-1) !== t) window.__names.push(t); };
    new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, characterData: true }); seen();
  });

  await watch();
  await page.keyboard.press('Meta+r'); await box.waitFor();
  await page.locator('.agent-provider').nth(0).click();
  await page.waitForFunction(() => window.__chat.getState().status.claude?.models, null, { timeout: 20000 });
  await at(200);
  let names = await page.evaluate(() => window.__names);
  check('first run: the button names a model before the list comes', names[0] === 'Opus', JSON.stringify(names));
  check('first run: never "…"', names.length > 0 && names.every((n) => n && !n.includes('…')), JSON.stringify(names));
  check('then the account\'s newest', names.at(-1) === 'Opus 9.9', JSON.stringify(names));

  await page.reload(); await page.waitForFunction(() => !!window.__chat);
  await watch();
  if (!(await box.isVisible())) await page.keyboard.press('Meta+r');
  await box.waitFor();
  names = await page.evaluate(() => window.__names);
  check('after a reload, the model it listed last time at once', names[0] === 'Opus 9.9' && names.every((n) => !n.includes('…')), JSON.stringify(names));
  check('with its effort', await page.locator('.agent-effort').isVisible());

  // Sent during a reply: queued, shown, and sent together after it.
  await send('slow first');
  check('a reply is being written', (await S()).turn);
  await send('second'); await send('third');
  let s = await S();
  check('messages sent meanwhile wait', JSON.stringify(s.queued) === '["second","third"]', JSON.stringify(s));
  check('the box is empty again', await box.evaluate((el) => el.value === ''));
  check('they show under the reply, marked', (await page.locator('.agent-msg.is-queued').count()) === 2 && (await page.locator('.agent-queued').first().textContent()).includes('Queued'));
  check('with an empty box the button stops', await page.locator('.agent-send.is-stop').isVisible());
  await box.focus(); await page.keyboard.type('x');
  check('with words in the box it sends (queues)', await page.locator('.agent-send:not(.is-stop)').isVisible() && await page.locator('.agent-send').isEnabled());
  await page.keyboard.press('Enter'); await at(150);
  await page.locator('.agent-msg.is-queued').nth(2).locator('.agent-queued button').click();
  check('one can be unsent', JSON.stringify((await S()).queued) === '["second","third"]', JSON.stringify(await S()));
  await shot('agentqueue-waiting');
  await ended(); await at(200);
  s = await S();
  check('they went after the reply, each shown as sent', JSON.stringify(s.said.slice(-5)) === JSON.stringify(['slow first', 'Reply to: slow first', 'second', 'third', 'Reply to: second']), JSON.stringify(s.said));
  check('as one message to the agent', given().at(-1).trim() === 'second\n\nthird', JSON.stringify(given().at(-1)));
  check('nothing waits now', (await page.locator('.agent-msg.is-queued').count()) === 0);

  // Stopping a reply sends what waits at once.
  await send('wait here'); await send('after the stop');
  await page.locator('.agent-send.is-stop').click();
  await ended(); await at(200);
  s = await S();
  check('stopping sends what waited', s.said.at(-2) === 'after the stop' && s.said.at(-1) === 'Reply to: after the stop', JSON.stringify(s.said));
  check('and the stopped reply says so', s.stopped === 1 && (await page.locator('.agent-stopped').count()) === 1);

  // A new conversation drops what waits.
  await send('wait again'); await send('never sent');
  await page.evaluate(() => document.querySelector('.agent-actions .top-btn').click()); await at(500);
  s = await S();
  check('a new conversation drops what waits', !s.turn && s.queued.length === 0 && s.said.length === 0, JSON.stringify(s));

  const passed = checks.filter(Boolean).length;
  console.log(`${passed}/${checks.length} checks passed`);
  if (passed !== checks.length) throw new Error('agentqueue failed');
}
