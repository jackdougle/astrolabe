// The AI sidebar's connection to agents. Each provider is the command-line program its company ships (Claude Code,
// Codex, Antigravity, Cursor), run once per message in its non-interactive mode with machine-readable output, then
// resumed by session id for the next message. So the sidebar uses whatever subscription that program is signed in
// with, and the conversation is the program's own session, which can also be picked up in a terminal later. Each also
// gets the connectors (MCP servers, apps) of the account and config it runs with: nothing here narrows them, and
// where headless mode would block them (Antigravity, Cursor) a flag lets them through. Checked 2026-12-18: Claude Code
// loads its claude.ai connectors and Codex its ChatGPT apps in these modes, and calls to them go through.
//
// Each program's events are read here and turned into a few plain ones for the page: the session's id, text as it
// streams, a tool the agent used, and the end of the turn.

import { ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebContents } from 'electron';

export type ProviderId = 'claude' | 'codex' | 'antigravity' | 'cursor';

/** What the page is told while a turn runs. `block` tells separate stretches of text apart (text after a tool call
 *  starts a new paragraph). */
export type AgentEvent =
  | { t: 'session'; id: string }
  | { t: 'text'; text: string; block: string; whole?: boolean }
  | { t: 'tool'; name: string; detail?: string }
  | { t: 'done'; error?: string };

export interface TurnSpec { provider: ProviderId; prompt: string; cwd: string; session?: string; edit: boolean; model?: string; /** Effort level, for agents that take it as a flag (Claude Code, Codex). */ effort?: string; /** Fast mode (Claude Code) or the fast service tier (Codex). */ fast?: boolean }

/** A model the sidebar can pick for a provider; `efforts` and `fast` are what the agent can be asked for alongside it
 *  (as flags, not in the id). An empty id (no flag given) is used only when the program lists no models at all. */
export interface Model { id: string; name: string; efforts?: string[]; defaultEffort?: string; fast?: boolean }
const UNLISTED: Model = { id: '', name: 'Its own model' };

interface Provider {
  bin: string;
  args: (s: TurnSpec) => string[];
  /** Reads one line of the program's output. */
  read: (line: any, emit: (e: AgentEvent) => void, turn: TurnState) => void;
  /** How to ask whether it is signed in: a command, and how to read its answer. Null: no way to ask. */
  status: { args: string[]; signedIn: (code: number, out: string) => boolean | null } | null;
  /** What to run in a terminal to sign in. */
  login: string;
  /** The models it can be asked to use, besides its default. */
  models?: (where: string, env: Env) => Promise<Model[]>;
  install: string;
}

interface TurnState { streamed: Set<string>; lastText: string; failed?: string }

/** A short description of what a tool was used on: a path, a command, a search. */
function detailOf(input: any): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const v = input.file_path ?? input.path ?? input.Path ?? input.notebook_path ?? input.command ?? input.CommandLine ?? input.pattern ?? input.query ?? input.url ?? input.description;
  return typeof v === 'string' ? v.split('\n')[0].slice(0, 200) : undefined;
}

const PROVIDERS: Record<ProviderId, Provider> = {
  claude: {
    bin: 'claude',
    args: (s) => ['-p', s.prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', s.edit ? 'acceptEdits' : 'default', ...(s.model ? ['--model', s.model] : []), ...(s.effort ? ['--effort', s.effort] : []),
      // Fast mode is a setting, not a flag; given either way so the sidebar's choice wins over the user's own default.
      ...(s.fast != null ? ['--settings', JSON.stringify({ fastMode: !!s.fast })] : []), ...(s.session ? ['--resume', s.session] : [])],
    read: (m, emit, turn) => {
      if (m.type === 'system' && m.subtype === 'init' && m.session_id) emit({ t: 'session', id: m.session_id });
      else if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta' && !m.parent_tool_use_id) {
        // Marked by message, not by block: the whole message that follows carries one block per message, so its
        // block numbers don't match the stream's (a thinking block first made the reply show twice).
        turn.streamed.add(`msg:${m.api_message_id ?? '?'}`);
        emit({ t: 'text', text: m.event.delta.text, block: `${m.api_message_id ?? ''}:${m.event.index}` });
      } else if (m.type === 'assistant' && !m.parent_tool_use_id) {
        const id = m.message?.id ?? '';
        const streamed = turn.streamed.has(`msg:${id}`) || turn.streamed.has('msg:?');
        (m.message?.content ?? []).forEach((c: any, i: number) => {
          if (c.type === 'tool_use') emit({ t: 'tool', name: c.name, detail: detailOf(c.input) });
          // Text that did not stream (an older program, or partial messages off) arrives whole.
          else if (c.type === 'text' && c.text && !streamed) emit({ t: 'text', text: c.text, block: `${id}:whole:${i}` });
        });
      } else if (m.type === 'result') {
        if (m.session_id) emit({ t: 'session', id: m.session_id });
        if (m.is_error || (m.subtype && m.subtype !== 'success')) turn.failed = String(m.result || m.subtype || 'The turn failed');
      }
    },
    status: { args: ['auth', 'status'], signedIn: (code, out) => code === 0 && !/not (logged|signed) in|"loggedIn":\s*false/i.test(out) },
    login: 'claude auth login',
    install: 'curl -fsSL https://claude.ai/install.sh | bash',
    // Claude Code has no command that lists models. Every model takes --effort; fast mode works on Fable and Opus
    // (checked 2026-12-17: Sonnet and Haiku report fast_mode_state "off" when asked for it).
    models: async () => {
      const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
      return [
        { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', efforts, defaultEffort: 'high', fast: true },
        { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts, defaultEffort: 'high', fast: true },
        { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', efforts, defaultEffort: 'high' },
        { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts, defaultEffort: 'high' },
      ];
    },
  },
  codex: {
    bin: 'codex',
    // `exec resume` takes no sandbox flag, so the sandbox and approvals are set through config for both. Approvals
    // never: nothing can answer them here, and the sandbox is the limit instead.
    args: (s) => {
      const opts = ['--json', '--skip-git-repo-check', '-c', `sandbox_mode="${s.edit ? 'workspace-write' : 'read-only'}"`, '-c', 'approval_policy="never"', ...(s.model ? ['-c', `model=${JSON.stringify(s.model)}`] : []),
        ...(s.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(s.effort)}`] : []), ...(s.fast ? ['-c', 'service_tier="priority"'] : [])];
      return s.session ? ['exec', 'resume', ...opts, s.session, s.prompt] : ['exec', ...opts, s.prompt];
    },
    read: (m, emit, turn) => {
      if (m.type === 'thread.started' && m.thread_id) emit({ t: 'session', id: m.thread_id });
      else if (m.type === 'item.started' || m.type === 'item.completed') {
        const it = m.item ?? {};
        if (m.type === 'item.completed' && it.type === 'agent_message' && it.text) emit({ t: 'text', text: it.text, block: it.id ?? String(Math.random()) });
        else if (m.type === 'item.started' && it.type === 'command_execution') emit({ t: 'tool', name: 'Shell', detail: String(it.command ?? '').slice(0, 200) });
        else if (m.type === 'item.completed' && it.type === 'file_change') for (const c of it.changes ?? []) emit({ t: 'tool', name: c.kind === 'add' ? 'Create' : c.kind === 'delete' ? 'Delete' : 'Edit', detail: c.path });
        else if (m.type === 'item.started' && it.type === 'web_search') emit({ t: 'tool', name: 'Web search', detail: it.query });
        else if (m.type === 'item.started' && it.type === 'mcp_tool_call') emit({ t: 'tool', name: `${it.server ?? ''} ${it.tool ?? ''}`.trim() });
      } else if (m.type === 'turn.failed') turn.failed = m.error?.message ?? 'The turn failed';
      else if (m.type === 'error' && m.message) turn.failed = m.message;
    },
    status: { args: ['login', 'status'], signedIn: (code, out) => code === 0 && !/not logged in/i.test(out) },
    login: 'codex login',
    install: 'npm install -g @openai/codex',
    models: (where, env) => codexModels(where, env),
  },
  antigravity: {
    bin: 'agy',
    // Plan mode is Antigravity's way of not changing files.
    // Its headless mode refuses every MCP call (no one to ask), so the user's connectors would be there but unusable:
    // an allow rule for this run only lets them work. It is not saved to the user's settings.
    args: (s) => ['-p', s.prompt, '--output-format', 'stream-json', '--mode', s.edit ? 'accept-edits' : 'plan', '--settings', JSON.stringify({ permissions: { allow: ['mcp(*)'] } }),
      ...(s.model ? ['--model', s.model] : []), ...(s.session ? ['--conversation', s.session] : [])],
    read: (m, emit, turn) => {
      if (m.event === 'init' && m.conversation_id) emit({ t: 'session', id: m.conversation_id });
      else if (m.event === 'step_update') {
        const u = m.step_update ?? {};
        if (u.step_type === 'agent_response' && typeof u.text_delta === 'string') emit({ t: 'text', text: u.text_delta, block: String(u.step_index) });
        else if (u.step_type === 'tool' && u.state === 'ACTIVE') emit({ t: 'tool', name: u.tool_name ?? 'tool', detail: detailOf(u.tool_info?.parameters) });
      } else if (m.event === 'result') {
        const r = m.result ?? {};
        if (r.conversation_id) emit({ t: 'session', id: r.conversation_id });
        if (r.status && r.status !== 'SUCCESS') turn.failed = r.error ?? r.response ?? r.status;
      }
    },
    status: null,
    login: 'agy',
    install: 'Install Antigravity from antigravity.google, then run its "install" command to put agy on your PATH',
    models: (where, env) => agyModels(where, env),
  },
  cursor: {
    bin: 'cursor-agent',
    // --trust: print mode cannot answer the folder-trust question. --approve-mcps: nor the one about starting the
    // user's MCP servers, which it would otherwise leave off. --force lets it apply edits rather than propose them.
    args: (s) => ['-p', s.prompt, '--output-format', 'stream-json', '--stream-partial-output', '--trust', '--approve-mcps', ...(s.edit ? ['--force'] : []), ...(s.model ? ['--model', s.model] : []), ...(s.session ? ['--resume', s.session] : [])],
    read: (m, emit, turn) => {
      if (m.session_id && (m.type === 'system' || m.type === 'result')) emit({ t: 'session', id: m.session_id });
      if (m.type === 'assistant' && !m.parent_tool_use_id) {
        const text = (m.message?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
        // Pieces carry a timestamp; the whole message is repeated at the end without one.
        const block = 'c' + turn.streamed.size;
        if (m.timestamp_ms) { turn.lastText += text; if (text) emit({ t: 'text', text, block }); return; }
        // The whole message: only shown if its pieces did not come (it replaces what did, in case they differ).
        if (text && text !== turn.lastText) emit({ t: 'text', text, block, whole: true });
        turn.streamed.add(block);
        turn.lastText = '';
      } else if (m.type === 'tool_call' && m.subtype === 'started') {
        const call = m.tool_call ?? {};
        const kind = Object.keys(call)[0] ?? 'tool';
        emit({ t: 'tool', name: kind.replace(/ToolCall$/, '').replace(/^./, (c) => c.toUpperCase()), detail: detailOf(call[kind]?.args) });
      } else if (m.type === 'result' && m.is_error) turn.failed = String(m.result || 'The turn failed');
    },
    status: { args: ['status'], signedIn: (code, out) => (/not (logged|signed) in|log in/i.test(out) ? false : code === 0) },
    login: 'cursor-agent login',
    install: 'curl https://cursor.com/install -fsS | bash',
    models: (where, env) => cursorModels(where, env),
  },
};

/** Runs a program and gives back what it printed, or '' if it failed. */
function outputOf(where: string, args: string[], env: Env): Promise<string> {
  return new Promise((resolve) => {
    execFile(where, args, { env: { ...env.base(), PATH: env.path(), NO_COLOR: '1' }, timeout: 15000, maxBuffer: 8 << 20 }, (err, out) => resolve(err ? '' : String(out)));
  });
}

/** Codex prints its model catalog as JSON with `codex debug models` ({ models: [{ slug, display_name, visibility }] });
 *  if that fails, the cache file it keeps of the same list. Its config may name one more. */
async function codexModels(where: string, env: Env): Promise<Model[]> {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const found: Model[] = [];
  const add = (id: unknown, name?: unknown) => {
    if (typeof id === 'string' && /^[\w.:\-/]+$/.test(id) && !found.some((m) => m.id === id)) found.push({ id, name: typeof name === 'string' && name.trim() ? name.trim() : id });
  };
  const take = (text: string) => {
    const cat = JSON.parse(text);
    const list: any[] = Array.isArray(cat) ? cat : cat?.models ?? cat?.data ?? [];
    for (const m of list) {
      if (!m || typeof m !== 'object' || m.visibility === 'hide' || m.hidden) continue;
      add(m.slug ?? m.id ?? m.model, m.display_name ?? m.name);
      const got = found.find((f) => f.id === (m.slug ?? m.id ?? m.model));
      if (got) {
        const efforts = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map((l: any) => l?.effort).filter((e: unknown) => typeof e === 'string');
        if (efforts.length) { got.efforts = efforts; if (typeof m.default_reasoning_level === 'string') got.defaultEffort = m.default_reasoning_level; }
        // The fast tier is listed as a service tier named "Fast" (id "priority").
        if ((Array.isArray(m.service_tiers) ? m.service_tiers : []).some((t: any) => t?.id === 'priority' || /fast/i.test(t?.name ?? ''))) got.fast = true;
      }
    }
  };
  try { take(await outputOf(where, ['debug', 'models'], env)); } catch { /* older Codex: no such command */ }
  if (!found.length) try { take(fs.readFileSync(path.join(home, 'models_cache.json'), 'utf8')); } catch { /* no cache yet */ }
  try {
    const set = /^\s*model\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(home, 'config.toml'), 'utf8'));
    if (set) add(set[1]);
  } catch {}
  return found;
}

/** Antigravity's `agy models` prints one model per line as "id<TAB>Name", after a "Fetching…" line. */
async function agyModels(where: string, env: Env): Promise<Model[]> {
  const found: Model[] = [];
  for (const raw of (await outputOf(where, ['models'], env)).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n')) {
    const m = /^([a-z0-9][\w.\-]*)\t+(.+?)\s*$/i.exec(raw);
    if (m && !found.some((f) => f.id === m[1])) found.push({ id: m[1], name: m[2] });
  }
  return found;
}

/** Cursor's agent prints its models with --list-models, one per line as "id - Name". */
function cursorModels(where: string, env: Env): Promise<Model[]> {
  return new Promise((resolve) => {
    execFile(where, ['--list-models'], { env: { ...env.base(), PATH: env.path(), NO_COLOR: '1' }, timeout: 15000 }, (err, out) => {
      if (err) return resolve([]);
      const found: Model[] = [];
      for (const raw of String(out).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n')) {
        const m = /^\s*([a-z0-9][\w.\-]*)\s+-\s+(.+?)\s*(\((current|default)[^)]*\))?\s*$/i.exec(raw);
        if (m && m[1] !== 'auto' && !found.some((f) => f.id === m[1])) found.push({ id: m[1], name: m[2] });
      }
      resolve(found);
    });
  });
}

export const providerIds = Object.keys(PROVIDERS) as ProviderId[];
export const isProvider = (p: unknown): p is ProviderId => typeof p === 'string' && p in PROVIDERS;

export interface Env { path: () => string; base: () => NodeJS.ProcessEnv }

/** Where a program is on the user's PATH, or null. */
function which(bin: string, env: Env): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/usr/bin/which', [bin], { env: { ...env.base(), PATH: env.path() }, timeout: 3000 }, (err, out) => resolve(err ? null : String(out).trim() || null));
  });
}

export interface Status { installed: boolean; signedIn: boolean | null; detail?: string; login: string; install: string; models?: Model[] }

/** Whether a provider's program is there and signed in. Signed in is null when the program has no way to say. */
export async function checkProvider(id: ProviderId, env: Env): Promise<Status> {
  const p = PROVIDERS[id];
  const where = await which(p.bin, env);
  if (!where) return { installed: false, signedIn: false, login: p.login, install: p.install };
  // Only real models are offered; the program's own pick (no --model flag) stands in only when it lists none.
  const models = p.models ? p.models(where, env).then((list) => (list.length ? list : [UNLISTED]), () => [UNLISTED]) : Promise.resolve([UNLISTED]);
  if (!p.status) return { installed: true, signedIn: null, login: p.login, install: p.install, models: await models };
  const { args, signedIn } = p.status;
  const status = await new Promise<Status>((resolve) => {
    execFile(where, args, { env: { ...env.base(), PATH: env.path(), NO_COLOR: '1' }, timeout: 15000 }, (err, out, errOut) => {
      const text = `${out ?? ''}\n${errOut ?? ''}`.trim();
      const code = err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0;
      const killed = !!(err as any)?.killed;
      resolve({ installed: true, signedIn: killed ? null : signedIn(code, text), detail: detailOfStatus(text), login: p.login, install: p.install });
    });
  });
  return { ...status, models: await models };
}

/** One line saying who is signed in: the account from a JSON answer, else the first line printed. */
function detailOfStatus(text: string) {
  try {
    const j = JSON.parse(text);
    const who = j.email ?? j.account?.email ?? j.user?.email;
    const plan = j.subscriptionType ?? j.plan ?? j.authMethod;
    return [who, plan].filter((x) => typeof x === 'string').join(', ') || undefined;
  } catch { return text.split('\n').find((l) => l.trim())?.slice(0, 160); }
}

const turns = new Map<string, { child: ChildProcess; wc: WebContents }>();

/** Starts one turn and streams its events to the page that asked, as `agent:event` (turn id, event). */
export function startTurn(wc: WebContents, turnId: string, spec: TurnSpec, env: Env) {
  const p = PROVIDERS[spec.provider];
  const send = (e: AgentEvent) => { if (!wc.isDestroyed()) wc.send('agent:event', turnId, e); };
  const state: TurnState = { streamed: new Set(), lastText: '' };
  let child: ChildProcess;
  try {
    child = spawn(p.bin, p.args(spec), { cwd: spec.cwd, env: { ...env.base(), PATH: env.path(), NO_COLOR: '1', TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    send({ t: 'done', error: String((err as Error).message) });
    return;
  }
  turns.set(turnId, { child, wc });
  let buf = '';
  let errText = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('{')) { if (line) errText = (errText + '\n' + line).slice(-2000); continue; }
      try { p.read(JSON.parse(line), send, state); } catch { /* a line that is not an event */ }
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { errText = (errText + chunk).slice(-2000); });
  let finished = false;
  const finish = (error?: string) => {
    if (finished) return;
    finished = true;
    turns.delete(turnId);
    send({ t: 'done', error });
  };
  child.on('error', (err: any) => finish(err?.code === 'ENOENT' ? `${p.bin} is not installed (or not on your PATH).` : String(err?.message ?? err)));
  child.on('close', (code, signal) => {
    if (signal === 'SIGTERM' || signal === 'SIGKILL') return finish('Stopped.');
    if (state.failed) return finish(state.failed);
    if (code) return finish(lastLines(errText) || `${p.bin} exited with code ${code}.`);
    finish();
  });
}

/** The end of what a program printed on failing: its last few lines, ANSI colours removed. */
function lastLines(text: string) {
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim().split('\n').slice(-6).join('\n');
}

export function stopTurn(turnId: string) {
  const t = turns.get(turnId);
  if (!t) return;
  t.child.kill('SIGTERM');
  setTimeout(() => { if (t.child.exitCode == null && t.child.signalCode == null) t.child.kill('SIGKILL'); }, 3000);
}

/** A window closing takes its turns with it. */
export function stopTurnsOf(wc: WebContents) {
  for (const [id, t] of turns) if (t.wc === wc) stopTurn(id);
}
