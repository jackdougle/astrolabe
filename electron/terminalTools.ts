// Private to an integrated zsh. Keep the user's own agent config and add these servers at launch.
import { app, BrowserWindow, dialog, type WebContents } from 'electron';
import path from 'node:path';
import { computerServer } from './computer';
import { codexServer, computerSocket, cursorPlugin } from './computerBridge';

const terminals = new Set<() => void>();
app.on('will-quit', () => { for (const close of terminals) close(); });

export function terminalTools(env: NodeJS.ProcessEnv, owner: () => WebContents | undefined) {
  const { dir, command, args, close } = computerSocket((disconnected) => {
    const over = () => disconnected() || owner()?.isDestroyed() !== false;
    return computerServer({
      agent: 'A terminal program', over, acceptAll: () => false, allowed: () => [],
      async ask(q) {
        const wc = owner();
        if (!wc || over()) return false;
        const win = BrowserWindow.fromWebContents(wc);
        if (!win) return false;
        const detail = q.alwaysAsk ? q.detail : [q.detail, 'Until this terminal client disconnects.'].filter(Boolean).join('\n\n');
        win.show();
        const { response } = await dialog.showMessageBox(win, {
          message: q.title, detail, buttons: ['Deny', 'Allow'], defaultId: 0, cancelId: 0,
        });
        return response === 1 && !over();
      },
    });
  }, false);
  try {
    const computer = { command, args };
    const browser = {
      command: 'node',
      args: [path.join(__dirname, 'terminalBrowser.cjs'), path.join(dir, 'browser')],
    };
    cursorPlugin(dir, { astrolabe_computer: computer, astrolabe_browser: browser });
    env.ASTROLABE_TOOLS = dir;
    env.ASTROLABE_CODEX_COMPUTER = codexServer('astrolabe_computer', computer);
    env.ASTROLABE_CODEX_BROWSER = codexServer('astrolabe_browser', browser);
    terminals.add(close);
    return { close() { terminals.delete(close); close(); } };
  } catch (err) {
    close();
    throw err;
  }
}
