// AI sidebar: Claude Code's permission questions show as cards and are answered on its input; computer use is served
// to it the same way and asks before the screen is seen; and a passage is shown whole, by the box and in a message.
// A stand-in for Claude Code asks for whatever the message lists, as JSON, and replies with the answers it got.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { autoUpdate: false };
export function setupAgents(cfg) {
  const bin = path.join(cfg, 'agents'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
if (!process.argv.includes('--no-session-persistence')) require('fs').writeFileSync(${JSON.stringify(path.join(cfg, 'args.json'))}, JSON.stringify(process.argv.slice(2)));
const out = (o) => console.log(JSON.stringify(o));
const waiting = new Map(); let n = 0;
const ask = (request) => new Promise((r) => { const id = 'r' + ++n; waiting.set(id, r); out({ type: 'control_request', request_id: id, request }); if (request.settledElsewhere) setTimeout(() => { out({ type: 'control_cancel_request', request_id: id }); setTimeout(() => r({ response: 'no answer' }), 500); }, request.settledElsewhere); });
require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_response') { waiting.get(m.response.request_id)?.(m.response); return; }
  if (m.type === 'control_request') { if (m.request.mode) require('fs').appendFileSync(${JSON.stringify(path.join(cfg, 'told.txt'))}, m.request.mode + '\\n'); out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [] } } }); return; }
  const text = m.message.content.at(-1).text;
  const list = JSON.parse(text.split('@@').at(-2));
  const got = [];
  if (list[0]?.serial) { for (const request of list) got.push(await ask(request)); }
  else got.push(...await Promise.all(list.map(ask)));
  out({ type: 'assistant', message: { id: 'x', content: [{ type: 'tool_use', name: 'mcp__claude_ai_Gmail__search_threads', input: { query: 'from:sam' } }, { type: 'text', text: JSON.stringify(got.map((g) => g.response ?? g.error), (k, v) => (k === 'data' ? v.length : v)) }] } });
  out({ type: 'result', subtype: 'success', session_id: 's1' });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });
  return bin;
}
const rule = (toolName, ruleContent) => [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName, ruleContent }] }];
const bash = (command) => ({ subtype: 'can_use_tool', tool_name: 'Bash', input: { command } });
const gmail = { subtype: 'can_use_tool', tool_name: 'mcp__claude_ai_Gmail__send_message', input: { to: ['sam@example.com'], subject: 'Hello', body: 'Line one\nLine two' }, permission_suggestions: rule('mcp__claude_ai_Gmail__send_message') };
const site = { subtype: 'can_use_tool', tool_name: 'mcp__claude-in-chrome__navigate', input: { url: 'https://example.com' }, permission_suggestions: rule('ClaudeInChromeDomain', 'example.com') };
const computer = (method, params, id = 1) => ({ subtype: 'mcp_message', server_name: 'computer', message: { jsonrpc: '2.0', id, method, params } });

export default async function ({ page, cfg, shot }) {
  page.setDefaultTimeout(8000);
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : `  (${extra})`}`); };
  const start = async (...asks) => { await page.locator('.agent-input').fill(`@@${JSON.stringify(asks)}@@`); await page.locator('.agent-input').press('Enter'); };
  const card = page.locator('.agent-ask');
  const button = (name) => card.first().locator('button', { hasText: new RegExp(`^${name}$`) });
  const ended = () => page.waitForFunction(() => !window.__chat.getState().turn, null, { timeout: 15000 });
  const reply = () => page.evaluate(() => JSON.parse(window.__chat.getState().messages.at(-1).items.find((i) => i.kind === 'text').text));
  await page.keyboard.press('Control+Meta+i'); await page.locator('.agent-input').waitFor();
  await page.locator('.agent-provider').nth(0).click();

  await start(bash('npm run deploy -- --prod'));
  await card.waitFor(); await at(300);
  check('a command is shown in full', (await card.innerText()).includes('npm run deploy -- --prod'), await card.innerText());
  check('no working word while it waits on you', (await page.locator('.agent-thinking').count()) === 0);
  await button('Allow').click(); await ended();
  let r = await reply();
  check('Allow passes the command on unchanged', r[0].behavior === 'allow' && r[0].updatedInput.command === 'npm run deploy -- --prod', JSON.stringify(r));
  check('an allowed card goes', (await card.count()) === 0);
  const args = JSON.parse(fs.readFileSync(path.join(cfg, 'args.json'), 'utf8'));
  check('Chrome, computer use and questions are on', args.includes('--chrome') && args.includes('--permission-prompt-tool') && args.some((a) => a.includes('"computer"')), args.join(' '));
  check('a connector step reads plainly', (await page.locator('.agent-tool').first().innerText()).replace(/\s+/g, ' ').includes('Gmail search threads: from:sam'), await page.locator('.agent-tool').first().innerText());

  await start(gmail); await card.waitFor(); await at(400);
  await shot('agentasks-gmail');
  check('an email is shown with its words', /Gmail: send message/.test(await card.innerText()) && /Line one\nLine two/.test(await card.innerText()), await card.innerText());
  await button('No').click(); await ended();
  check('No refuses it', (await reply())[0].behavior === 'deny');
  check('a no stays as a line', (await page.locator('.agent-tool.is-no').count()) === 1);

  await start(site, site); await card.first().waitFor(); await at(200);
  check('a site in Chrome is named', (await card.first().innerText()).includes('example.com in Chrome'), await card.first().innerText());
  await button('Allow for this chat').click(); await ended();
  r = await reply();
  check('"for this chat" answers the same question too', r.length === 2 && r.every((x) => x.behavior === 'allow'), JSON.stringify(r));
  await start(site); await ended();
  check('and is not asked again in the next message', (await reply())[0].behavior === 'allow');
  await start(bash('rm -rf build')); await card.waitFor();
  check('another command still asks', (await card.count()) === 1);
  await page.locator('.agent-send.is-stop').click(); await ended(); await at(200);
  check('stopping closes the question', (await card.count()) === 0);

  const noes = await page.locator('.agent-tool.is-no').count();
  await start({ ...bash('make'), settledElsewhere: 1500 }); await card.waitFor(); await ended(); await at(200);
  check('a question settled by a hook goes without an answer or a "Not allowed"', (await reply())[0] === 'no answer' && (await card.count()) === 0 && (await page.locator('.agent-tool.is-no').count()) === noes, JSON.stringify(await reply()));
  await page.evaluate(() => { window.__cards = 0; new MutationObserver(() => { if (document.querySelector('.agent-ask')) window.__cards++; }).observe(document.body, { childList: true, subtree: true }); });
  await start({ ...bash('make'), settledElsewhere: 100 }); await ended();
  check('one a hook answers at once never shows', (await page.evaluate(() => window.__cards)) === 0);
  await start({ subtype: 'can_use_tool', tool_name: 'WebSearch', input: { query: 'x' } }); await ended();
  check('a web search needs no card', (await reply())[0].behavior === 'allow');

  await page.locator('.agent-edit').click();
  await start({ subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: '/tmp/x', content: 'x' } }); await ended();
  check('read only refuses an edit without asking', (await reply())[0].behavior === 'deny');
  await page.locator('.agent-edit').click();

  await start(computer('initialize', { protocolVersion: '2025-06-18' }), computer('tools/list', {}, 2), computer('tools/call', { name: 'click', arguments: { x: 5, y: 5 } }, 3)); await ended();
  r = (await reply()).map((x) => x.mcp_response);
  check('computer use is offered', r[0].result.serverInfo.name === 'computer' && ['screenshot', 'open_app', 'click', 'drag', 'scroll', 'type', 'key'].every((t) => r[1].result.tools.some((x) => x.name === t)), JSON.stringify(r).slice(0, 300));
  check('no click before a screenshot', r[2].result.isError && /screenshot first/.test(r[2].result.content[0].text), JSON.stringify(r[2]));
  await start(computer('tools/call', { name: 'screenshot', arguments: {} })); await card.waitFor(); await at(400);
  check('seeing the screen is asked for', /see your screen/.test(await card.innerText()), await card.innerText());
  await shot('agentasks-screen');
  await button('No').click(); await ended();
  r = (await reply())[0].mcp_response;
  check('no picture after a no', r.result.isError && !r.result.content.some((c) => c.type === 'image'), JSON.stringify(r).slice(0, 200));
  await start(computer('tools/call', { name: 'open_app', arguments: { name: 'Terminal' } })); await card.waitFor();
  check('an app that can run commands says so', /use Terminal/.test(await card.innerText()) && /run commands/.test(await card.innerText()), await card.innerText());
  await button('No').click(); await ended();

  // Accept all: the open question is answered, Claude Code is told, and the next message starts that way.
  const all = page.locator('.agent-all');
  await start(bash('make test')); await card.waitFor();
  await all.click(); await ended();
  r = await reply();
  check('switching on Accept all answers the open card', r[0].behavior === 'allow' && (await card.count()) === 0, JSON.stringify(r));
  await at(300); await shot('agentasks-all');
  const told = fs.readFileSync(path.join(cfg, 'told.txt'), 'utf8').trim().split('\n');
  check('and Claude Code changes mode at once', told.at(-1) === 'bypassPermissions', told.join());
  const mode = () => { const a = JSON.parse(fs.readFileSync(path.join(cfg, 'args.json'), 'utf8')); return a[a.indexOf('--permission-mode') + 1]; };
  check('the reply before it had started asking', mode() === 'acceptEdits', mode());
  await start({ subtype: 'can_use_tool', tool_name: 'WebSearch', input: { query: 'x' } }); await ended();
  check('the next one starts without asking', mode() === 'bypassPermissions', mode());
  await page.locator('.agent-edit').click(); await at(100);
  check('read only switches it off', await page.evaluate(() => { const c = window.__chat.getState(); return !c.all && !c.edit; }));
  await all.click(); await all.click(); await at(100);
  check('and it leaves Edit on when switched off', await page.evaluate(() => { const c = window.__chat.getState(); return !c.all && c.edit; }));
  await page.locator('.agent-provider').nth(1).click(); await at(100);
  check('only Claude has it', (await all.count()) === 0);
  await page.locator('.agent-provider').nth(0).click();

  const passage = Array.from({ length: 9 }, (_, i) => `Line ${i + 1} of a passage that is a good deal longer than the sidebar is wide, so it has to wrap.`).join('\n');
  await page.evaluate((p) => window.__chat.setState({ quote: { passage: p, path: '/tmp/plan.md', lines: [3, 11] } }), passage); await at(300);
  const whole = (sel) => page.locator(sel).last().evaluate((el) => ({ text: el.textContent, cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 }));
  let w = await whole('.agent-chip-text');
  check('the passage by the box is whole', w.text.endsWith(passage) && !w.cut, JSON.stringify(w).slice(0, 200));
  await shot('agentasks-passage');
  await start(site); await ended(); await at(200);
  w = await whole('.agent-quote-text');
  check('and whole in the message', w.text === passage && !w.cut, JSON.stringify(w).slice(0, 200));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
