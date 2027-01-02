// Playwright also offers a tool to run arbitrary Node code on the host. Keep shell commands
// under the agent's own approval policy, even when the user allows all the browser tools.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';

const cli = path.join(__dirname, '../node_modules/playwright-core/cli.js');
const browser = spawn(process.execPath, [cli, 'mcp', '--headless', '--isolated', '--sandbox', '--no-webmcp',
  '--caps', 'vision,pdf,devtools', '--output-dir', process.argv[2]], { stdio: ['pipe', 'pipe', 'inherit'] });
const unsafe = (name: string) => name === 'browser_run_code_unsafe' || name === 'browser_run_code';
const write = (message: unknown) => process.stdout.write(JSON.stringify(message) + '\n');
const input = createInterface({ input: process.stdin });
input.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'tools/call' && unsafe(msg.params?.name)) {
    write({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Use the terminal for host code.' } });
  } else if (!Array.isArray(msg)) browser.stdin.write(line + '\n');
});
createInterface({ input: browser.stdout }).on('line', line => {
  const msg = JSON.parse(line);
  if (Array.isArray(msg.result?.tools)) msg.result.tools = msg.result.tools.filter(t => !unsafe(t.name));
  write(msg);
});
input.on('close', () => browser.stdin.end());
browser.on('close', code => { process.stdin.destroy(); process.exitCode = code ?? 1; });
process.on('SIGTERM', () => browser.kill());
