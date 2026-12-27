// MCP over stdio for CLIs without Claude's in-process SDK transport. Each turn has its own
// private directory, Unix socket and permissions. No listening TCP port or saved client config.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export function computerBridge(provider: 'codex' | 'cursor', handle: (message: any) => Promise<any>) {
  // The per-user macOS temp path can exceed sockaddr_un.sun_path.
  const dir = fs.mkdtempSync('/private/tmp/astrolabe-mcp-');
  const socket = path.join(dir, 'computer.sock');
  const command = '/usr/bin/nc';
  const args = ['-U', socket];
  const connections = new Set<net.Socket>();
  const server = net.createServer((client) => {
    // Only the CLI's stdio adapter should have a connection. Stop accepting new clients
    // as soon as it connects, before any permission can be granted.
    server.close();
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
    let flags: string[];
    if (provider === 'codex') {
      flags = ['-c', `mcp_servers.astrolabe_computer={command="${command}",args=${JSON.stringify(args)},tool_timeout_sec=300}`];
    } else {
      fs.mkdirSync(path.join(dir, '.cursor-plugin'));
      fs.writeFileSync(
        path.join(dir, '.cursor-plugin/plugin.json'),
        JSON.stringify({ name: 'astrolabe-computer', version: '1.0.0', description: 'Mac tools for this sidebar turn', mcpServers: './mcp.json' })
      );
      fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { astrolabe_computer: { command, args } } }));
      flags = ['--plugin-dir', dir];
    }
    server.listen(socket);
    return { flags, close };
  } catch (err) {
    close();
    throw err;
  }
}
