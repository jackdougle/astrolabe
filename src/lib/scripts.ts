// Script commands. Every script in the folder the `scriptsFolder` setting names that has Raycast's script-command
// header becomes a command: it shows in the palette under its title and runs on its keys, if it names any.
//   # @raycast.title todo
//   # @raycast.argument1 { "type": "text", "placeholder": "note", "optional": true }
//   # @astrolabe.key ctrl+cmd+t
// Keys set in Settings win over the script's own. A script that takes an argument asks for it first, in a small box
// at the top. The script gets that text (or nothing) as its last argument, and the last line it prints is shown.
// A script that opens a file with `open -a Astrolabe <file>` opens it in the window in front.
//
// The folder is read again when the setting changes and whenever the window comes to the front (taking in a change
// made to the settings file by hand).

import { create } from 'zustand';
import { api, appInfo } from './api';
import { commands, Command } from './commands';
import { focusedId, useStore } from './store';
import { focusPane } from './panes';

export interface Script { id: string; file: string; title: string; ask?: { placeholder: string; optional: boolean } }

/** The script waiting for its text, while the box is up. */
export const useScriptAsk = create<{ asking: Script | null }>(() => ({ asking: null }));

const S = () => useStore.getState();
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function start(script: Script) {
  if (script.ask) useScriptAsk.setState({ asking: script });
  else void runScript(script, '');
}

export async function runScript(script: Script, text: string) {
  // The app's way of running a command a setting names, with one argument, and hearing its last line.
  const res = await api.fs.fileClosed(quote(script.file), text);
  if (res.error) S().showToast(`${script.title}: ${res.error}`, 7000);
  else if (res.said) S().showToast(res.said);
}

export function closeAsk() {
  useScriptAsk.setState({ asking: null });
  const id = focusedId();
  if (id) focusPane(id);
}

let reading = 0;
export async function loadScripts() {
  const n = ++reading;
  // The window keeps its settings in memory and writes them all back on any change, so a folder typed into the
  // settings file by hand is taken in here (and so kept), not only on the next start.
  const saved = (await api.settings.load().catch(() => null)) as { scriptsFolder?: unknown } | null;
  if (typeof saved?.scriptsFolder === 'string' && saved.scriptsFolder !== S().settings.scriptsFolder) S().updateSettings({ scriptsFolder: saved.scriptsFolder });
  const folder = (S().settings.scriptsFolder ?? '').trim().replace(/^~(?=\/|$)/, appInfo.home);
  const found: Command[] = [];
  if (folder) {
    const entries = ((await api.fs.readDir(folder)) ?? []) as { name: string; path: string; dir: boolean }[];
    for (const entry of entries) {
      if (entry.dir || entry.name.startsWith('.')) continue;
      const res = (await api.fs.readFile(entry.path)) as { text?: string };
      if (!res?.text) continue;
      const head = res.text.split('\n', 40).join('\n');
      const field = (name: string) => head.match(new RegExp(`@${name}[ \\t]+(.+)`))?.[1].trim();
      const title = field('raycast\\.title');
      if (!title) continue;
      const script: Script = { id: `script.${entry.name}`, file: entry.path, title };
      const arg = field('raycast\\.argument1');
      if (arg) {
        try { const a = JSON.parse(arg); script.ask = { placeholder: String(a.placeholder ?? ''), optional: !!a.optional }; } catch {}
      }
      const keys = (field('astrolabe\\.key') ?? '').split(/[\s,]+/).filter(Boolean);
      found.push({ id: script.id, title, keys, run: () => start(script) });
    }
  }
  if (n !== reading) return; // a newer read has started
  for (let i = commands.length - 1; i >= 0; i--) if (commands[i].id.startsWith('script.')) commands.splice(i, 1);
  commands.push(...found);
}

export function watchScripts() {
  void loadScripts();
  let folder = S().settings.scriptsFolder;
  useStore.subscribe((s) => { if (s.settings.scriptsFolder !== folder) { folder = s.settings.scriptsFolder; void loadScripts(); } });
  window.addEventListener('focus', () => { void loadScripts(); });
}
