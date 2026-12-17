// Asking an agent about a passage of a note (AskBox in EditorPane.tsx). The question and the passage go to the AI
// sidebar's conversation (agent.ts), with the provider chosen there, so each question carries on the conversation
// rather than starting a new one. This file also keeps track of the agent program last started in a terminal, which
// is the sidebar's first choice of provider, and runs commands in a new terminal tab (signing in to a provider).

import { appInfo, basename, dirname, tildify } from './api';
import { getSession } from './termSession';
import { send, setOpen } from './agent';
import { appName, projectRoot, startDir, TermPane, useStore } from './store';

/** How each known agent program takes a first message, and which of the words it was started with are worth keeping
 *  (a model choice, say; never a prompt or a session to resume). */
interface Agent { prompt: (q: string) => string[]; keep: string[] }
const AGENTS: Record<string, Agent> = {
  claude: { prompt: (q) => [q], keep: ['--model', '--agent', '--permission-mode'] },
  codex: { prompt: (q) => [q], keep: ['--model', '-m', '--profile', '-p'] },
  'cursor-agent': { prompt: (q) => [q], keep: ['--model', '-m'] },
  gemini: { prompt: (q) => ['-i', q], keep: ['--model', '-m'] },
  agy: { prompt: (q) => ['-i', q], keep: ['--model', '--mode'] },
  qwen: { prompt: (q) => ['-i', q], keep: ['--model', '-m'] },
  copilot: { prompt: (q) => ['-i', q], keep: ['--model'] },
  opencode: { prompt: (q) => ['--prompt', q], keep: ['--model', '-m'] },
  crush: { prompt: (q) => ['run', q], keep: [] },
  aider: { prompt: (q) => ['--message', q], keep: ['--model'] },
  llm: { prompt: (q) => [q], keep: ['-m', '--model'] },
};
/** Used until an agent has been run here. */
const FALLBACK = 'claude';
const KEY = 'astrolabe.lastAgent';

/** The agent to ask: its program name and the words to start it with, before the question. */
export interface Chosen { name: string; words: string[] }

export function lastAgent(): Chosen {
  try {
    const got = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (got && typeof got.name === 'string' && Array.isArray(got.words) && (AGENTS[got.name] || got.name === 'ollama')) return got;
  } catch { /* fall through */ }
  return { name: FALLBACK, words: [FALLBACK] };
}

/** What a command line that started an agent says about how to start it again. Null if it is not one. */
export function agentOf(command: string): Chosen | null {
  const name = appName(command);
  const words = command.trim().split(/\s+/);
  const at = words.findIndex((w) => basename(w) === name);
  if (at < 0) return null;
  // `ollama run <model>`: the model is the agent.
  if (name === 'ollama') return words[at + 1] === 'run' && words[at + 2] && !words[at + 2].startsWith('-') ? { name, words: words.slice(at, at + 3) } : null;
  const agent = AGENTS[name];
  if (!agent) return null;
  // Only plain words are carried over: a value in quotes or with shell characters is left behind rather than misread.
  const out = [words[at]];
  for (let i = at + 1; i < words.length; i++) {
    const [flag, inline] = words[i].split('=', 2);
    if (!agent.keep.includes(flag)) continue;
    const value = inline ?? words[i + 1];
    if (!value || !/^[\w.:/@-]+$/.test(value)) continue;
    out.push(inline !== undefined ? words[i] : `${flag} ${value}`);
    if (inline === undefined) i++;
  }
  return { name, words: out };
}

// Every command a terminal starts is looked at; an agent's becomes the one to ask.
useStore.subscribe((s, prev) => {
  if (s.panes === prev.panes) return;
  for (const p of Object.values(s.panes)) {
    if (p.kind !== 'terminal' || !p.running || !p.command) continue;
    const was = prev.panes[p.id] as TermPane | undefined;
    if (was?.running && was.command === p.command) continue;
    const agent = agentOf(p.command);
    if (agent) localStorage.setItem(KEY, JSON.stringify(agent));
  }
});

/** A word quoted for the user's shell. zsh and bash read $'...' with \n escapes, so the whole question stays on one line. */
function quote(text: string) {
  if (/^[\w./:@%+=,-]+$/.test(text)) return text;
  if (basename(appInfo.shell) === 'fish') return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return `$'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t').replace(/[\x00-\x1f\x7f]/g, '')}'`;
}

/** The message: the question, then the passage and where it is from. */
export function message(question: string, passage: string, path: string, lines?: [number, number]) {
  const where = lines ? (lines[0] === lines[1] ? `line ${lines[0]} of ${tildify(path)}` : `lines ${lines[0]}–${lines[1]} of ${tildify(path)}`) : tildify(path);
  return `${question.trim()}\n\nThis is about the following passage from ${where}:\n\n"""\n${passage.replace(/\s+$/, '')}\n"""`;
}

/** The whole command line for asking `agent`. */
export function commandFor(agent: Chosen, text: string) {
  const ask = agent.name === 'ollama' ? [text] : (AGENTS[agent.name] ?? AGENTS[FALLBACK]).prompt(text);
  return [...agent.words, ...ask.map(quote)].join(' ');
}

/** Asks about a passage in the AI sidebar, opening it if it is closed. The keyboard stays in the note. */
export function askAgent(question: string, passage: string, path: string, lines?: [number, number]) {
  setOpen(true);
  void send(question, { passage, path, lines });
}

/** Opens a terminal tab in `cwd` and runs `cmd` there once its shell is up. */
export function runInNewTab(cmd: string, cwd?: string, stay = false) {
  const store = useStore.getState();
  const tab = store.newTab(cwd ?? startDir(), { stay });
  const root = useStore.getState().tabs.find((t) => t.id === tab)?.root;
  const pane = root?.type === 'leaf' ? root.pane : null;
  if (!pane) return;
  // The new shell takes a moment to come up: the command is sent at its first prompt.
  const started = Date.now();
  const go = () => {
    const session = getSession(pane);
    if (session && session.state === 'prompt') { session.run(cmd); return; }
    if (Date.now() - started < 15000) window.setTimeout(go, 60);
  };
  go();
}
