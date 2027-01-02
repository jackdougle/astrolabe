// MCP over stdio for CLIs without Claude's in-process SDK transport. Each turn or terminal has its own
// private directory, Unix socket and permissions. No listening TCP port or saved client config.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

type Handler = (message: any) => Promise<any>;
export function computerSocket(connect: (over: () => boolean) => Handler, once: boolean) {
  // The per-user macOS temp path can exceed sockaddr_un.sun_path.
  const dir = fs.mkdtempSync('/private/tmp/astrolabe-mcp-');
  const socket = path.join(dir, 'computer.sock');
  const command = '/usr/bin/nc';
  const args = ['-U', socket];
  const connections = new Set<net.Socket>();
  const server = net.createServer((client) => {
    // Sidebar turns serve one client only. Terminal clients each get a fresh server and grants.
    if (once) server.close();
    const handle = connect(() => closed || client.destroyed);
    connections.add(client);
    client.on('close', () => connections.delete(client));
    client.on('error', () => client.destroy());
    client.setEncoding('utf8');
    let buf = '';
    client.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > 2_000_000) return client.destroy();
      let end: number;
      while ((end = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, end);
        buf = buf.slice(end + 1);
        if (!line.trim()) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return client.destroy();
        }
        void handle(msg)
          .then((reply) => {
            if (reply && client.writable) client.write(JSON.stringify(reply) + '\n');
          })
          .catch(() => client.destroy());
      }
    });
  });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const c of connections) c.destroy();
    if (server.listening) server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  server.on('error', close);
  try {
    server.listen(socket);
    return { dir, command, args, close };
  } catch (err) {
    close();
    throw err;
  }
}

export function codexServer(name: string, { command, args }: { command: string; args: string[] }) {
  return `mcp_servers.${name}={command=${JSON.stringify(command)},args=${JSON.stringify(args)},tool_timeout_sec=300}`;
}

export function cursorPlugin(dir: string, mcpServers: Record<string, { command: string; args: string[] }>) {
  fs.mkdirSync(path.join(dir, '.cursor-plugin'));
  fs.writeFileSync(path.join(dir, '.cursor-plugin/plugin.json'), JSON.stringify({
    name: 'astrolabe-computer', version: '1.0.0', description: 'Astrolabe tools', mcpServers: './mcp.json',
  }));
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers }));
}

export function computerBridge(provider: 'codex' | 'cursor', handle: Handler) {
  const { dir, command, args, close } = computerSocket(() => handle, true);
  try {
    if (provider === 'codex') return { flags: ['-c', codexServer('astrolabe_computer', { command, args })], close };
    cursorPlugin(dir, { astrolabe_computer: { command, args } });
    return { flags: ['--plugin-dir', dir], close };
  } catch (err) {
    close();
    throw err;
  }
}
