// Capture the actual zsh launch arguments, then talk to the tools without running a model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { once } from 'node:events';
export const settings = { autoUpdate: false };

async function withServer({ command, args }, run) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const call = async (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    for (;;) {
      const { value, done } = await lines.next();
      assert.ok(!done, 'tool server closed');
      const reply = JSON.parse(value);
      if (reply.id !== id) continue;
      assert.ok(reply.result, JSON.stringify(reply.error));
      return reply.result;
    }
  };
  try {
    await call('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test', version: '1' }, capabilities: {} });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    await run(call);
  } finally { child.stdin.end(); child.kill(); }
}

export default async function ({ app, work, run }) {
  await run('cd ' + work, 350);
  await run(`for a in claude codex cursor-agent; do functions[$a]='print -rl -- "$@"'; done`, 350);
  await run('claude "one prompt" > claude.txt; codex "one prompt" > codex.txt; cursor-agent "one prompt" > cursor.txt', 650);
  const args = (a) => fs.readFileSync(work + '/' + a + '.txt', 'utf8').trim().split('\n');
  const claude = args('claude'), codex = args('codex'), cursor = args('cursor');
  for (const argv of [claude, codex, cursor]) assert.equal(argv.at(-1), 'one prompt');
  assert.ok(claude.includes('--chrome') && claude.includes('WebSearch') && claude.some(a => a.includes('UserPromptSubmit')));
  assert.ok(codex.includes('web_search=live') && codex.some(a => a.includes('UserPromptSubmit')));
  const dir = cursor[cursor.indexOf('--plugin-dir') + 1];
  assert.equal(claude[claude.indexOf('--mcp-config') + 1], dir + '/mcp.json');
  assert.equal(fs.statSync(dir).mode & 0o077, 0);
  const { mcpServers } = JSON.parse(fs.readFileSync(dir + '/mcp.json', 'utf8'));
  for (const [name, server] of Object.entries(mcpServers)) {
    assert.ok(codex.some(arg => arg.startsWith('mcp_servers.' + name + '=') && arg.includes(JSON.stringify(server.args))));
  }
  console.log('PASS launch flags, editor hooks and private configuration');
  await app.evaluate(({ dialog }) => {
    globalThis.asks = [];
    dialog.showMessageBox = async (_, opts) => { asks.push(opts.message); return { response: 0 }; };
  });
  for (let i = 0; i < 2; i++) await withServer(mcpServers.astrolabe_computer, async (call) => {
    assert.ok((await call('tools/list')).tools.some(t => t.name === 'screenshot'));
    const reply = await call('tools/call', { name: 'read_clipboard', arguments: {} });
    assert.match(reply.content[0].text, /denied/);
  });
  assert.equal(await app.evaluate(() => asks.length), 2);
  console.log('PASS separate Mac clients honour denials');
  const site = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<button onclick="this.textContent=123">Local test</button>'); });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  try {
    await withServer(mcpServers.astrolabe_browser, async (call) => {
      assert.ok(!(await call('tools/list')).tools.some(t => t.name.startsWith('browser_run_code')));
      const tool = async (name, args) => {
        const reply = await call('tools/call', { name, arguments: args });
        assert.ok(!reply.isError, reply.content[0].text);
        return reply.content.map(c => c.text).join('\n');
      };
      await tool('browser_navigate', { url: 'http://127.0.0.1:' + site.address().port });
      const page = await tool('browser_snapshot', {});
      const ref = page.match(/button "Local test".*?ref=(\w+)/)?.[1];
      assert.ok(ref, page);
      await tool('browser_click', { element: 'Local test', target: ref });
      assert.match(await tool('browser_snapshot', {}), /button "123"/);
      await tool('browser_close', {});
    });
  } finally { site.close(); }
  console.log('PASS isolated browser navigates, clicks and reads a local page');
}
