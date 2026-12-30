// Asking an agent about a passage of a note (AskBox in EditorPane.tsx). The question and the passage go to the AI
// sidebar's conversation (agent.ts), with the provider chosen there, so each question carries on the conversation
// rather than starting a new one. This file also keeps track of the agent program last started in a terminal, which
// is the sidebar's first choice of provider, and runs commands in a new terminal tab (signing in to a provider).

import { appInfo, basename, dirname, tildify } from './api';
import { getSession } from './termSession';
import { send, setOpen, type Quote } from './agent';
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

/** How much of the note goes along with a passage, on each side of it. */
const AROUND_CHARS = 800;
const AROUND_LINES = 15;

/** A passage as it goes to the agent: where it is in the file, and the lines around it, read from the buffer (typing
 *  not saved yet included). `rough` lines are those of the whole blocks holding it (rendered view), narrowed here. */
export function quoteOf(passage: string, path: string, file: string[], lines?: [number, number], rough = false): Quote {
  if (!lines) return { passage, path };
  let [from, to] = lines;
  if (rough) {
    // Markdown marks can keep the shown words from matching the file: then the blocks' lines stand.
    const picked = passage.split('\n').map((l) => l.trim()).filter(Boolean);
    const find = (want: string | undefined, a: number, b: number) => { for (let n = a; want && n <= b; n++) if (file[n - 1]?.includes(want)) return n; return 0; };
    from = find(picked[0], from, to) || from;
    to = find(picked[picked.length - 1], from, to) || to;
  }
  let a = from, b = to;
  for (let used = 0; a > 1 && from - a < AROUND_LINES && (used += file[a - 2].length) <= AROUND_CHARS;) a -= 1;
  for (let used = 0; b < file.length && b - to < AROUND_LINES && (used += file[b].length) <= AROUND_CHARS;) b += 1;
  while (a < from && !file[a - 1].trim()) a += 1;
  while (b > to && !file[b - 1].trim()) b -= 1;
  const text = file.slice(a - 1, b).join('\n');
  const useful = text.length <= 4 * AROUND_CHARS && text.trim() !== passage.trim();
  return { passage, path, lines: [from, to], context: useful ? { text, from: a, to: b } : undefined };
}

const span = (from: number, to: number) => (from === to ? `line ${from}` : `lines ${from}–${to}`);

/** The message: the question, then the passage, where it is from and what is around it. */
export function message(question: string, { passage, path, lines, context }: Quote) {
  const where = lines ? `${span(...lines)} of ${tildify(path)}` : tildify(path);
  const around = context ? `\n\nFor context, this is ${span(context.from, context.to)} of the file, which includes the passage:\n\n"""\n${context.text}\n"""` : '';
  return `${question.trim()}\n\nThis is about the following passage from ${where}:\n\n"""\n${passage.replace(/\s+$/, '')}\n"""${around}`;
}

/** The whole command line for asking `agent`. */
export function commandFor(agent: Chosen, text: string) {
  const ask = agent.name === 'ollama' ? [text] : (AGENTS[agent.name] ?? AGENTS[FALLBACK]).prompt(text);
  return [...agent.words, ...ask.map(quote)].join(' ');
}

/** Asks about a passage in the AI sidebar, opening it if it is closed. The keyboard stays in the note. */
export function askAgent(question: string, quote: Quote) {
  setOpen(true);
  void send(question, quote);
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
