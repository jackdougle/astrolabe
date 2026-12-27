// The AI sidebar's connection to agents. Each provider is the command-line program its company ships (Claude Code,
// Codex, Antigravity, Cursor), run once per message in its non-interactive mode with machine-readable output, then
// resumed by session id for the next message. So the sidebar uses whatever subscription that program is signed in
// with, and the conversation is the program's own session, which can also be picked up in a terminal later. Each also
// gets the connectors (MCP servers, apps) of the account and config it runs with: nothing here narrows them, and
// where headless mode would block them (Antigravity, Cursor) a flag lets them through. Checked 2026-12-18: Claude Code
// loads its claude.ai connectors and Codex its ChatGPT apps in these modes, and calls to them go through.
//
// Claude Code is also talked to while it runs. Its permission questions (sending an email, a shell command, a site in
// Chrome) come over its output and are answered on its input, so they show in the sidebar as a card instead of being
// refused; and the computer-use tools (computer.ts) are served to it the same way.
//
// Each program's events are read here and turned into a few plain ones for the page: the session's id, text as it
// streams, a tool the agent used, and the end of the turn.

import { ChildProcess, execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, type WebContents } from 'electron';
import { computerBridge } from './computerBridge';
import { computerServer, type Question } from './computer';

export type ProviderId = 'claude' | 'codex' | 'antigravity' | 'cursor';

/** What the page is told while a turn runs. `block` tells separate stretches of text apart (text after a tool call
 *  starts a new paragraph). */
export type AgentEvent =
  | { t: 'session'; id: string }
  | { t: 'text'; text: string; block: string; whole?: boolean }
  | { t: 'tool'; name: string; detail?: string }
  /** What the agent is doing now, as one sentence of its thinking's summary ('' once it starts writing the reply). */
  | { t: 'doing'; text: string }
  /** Text from an attempt a safeguard stopped: every text block whose name starts with `prefix` goes. */
  | { t: 'retract'; prefix: string }
  /** A safeguard flagged the message, so another model (`to`) is answering it instead of `from`. */
  | { t: 'flag'; from: string; to: string }
  /** A safeguard flagged the message and nothing else could answer it; `text` is what Claude Code said. */
  | { t: 'refused'; text: string }
  /** A question that holds the turn until it is answered (`answerAsk`). `rule` is what "for this chat" would allow,
   *  `scope` the same in words. */
  | ({ t: 'ask'; id: string } & Question)
  | { t: 'asked'; id: string; ok: boolean } // (ok also when it was settled elsewhere, so nothing is left to ask)
  | { t: 'done'; error?: string };

export interface TurnSpec { provider: ProviderId; images?: string[]; prompt: string; cwd: string; session?: string; edit: boolean; model?: string; /** Effort level, for agents that take it as a flag (Claude Code, Codex). */ effort?: string; /** Fast mode (Claude Code) or the fast service tier (Codex). */ fast?: boolean; /** What has been allowed for the whole conversation. */ allowed?: string[]; /** Accept everything without asking (Claude Code's bypassPermissions mode). */ all?: boolean }

/** A model the sidebar can pick for a provider; `efforts` and `fast` are what the agent can be asked for alongside it
 *  (as flags, not in the id). An empty id (no flag given) is used only when the program lists no models at all. */
export interface Model { id: string; name: string; efforts?: string[]; defaultEffort?: string; fast?: boolean }
const UNLISTED: Model = { id: '', name: 'Its own model' };

interface Provider {
  bin: string;
  /** Takes the message, and the answers to what it asks, on its input. */
  talks?: boolean;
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

interface TurnState { streamed: Set<string>; lastText: string; failed?: string; /** The message text last streamed from. */ lastMsg?: string; thinking?: string; doing?: string; flagged?: boolean }

/** The sentence of a thinking summary that says what the agent is doing: the newest finished one, or the one being
 *  written until one has finished. Sentences end at . ! or ? followed by a capital, so "Opus 5.6" does not split. */
export function nowDoing(text: string) {
  const parts = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/);
  const last = parts.at(-1) ?? '';
  return parts.length > 1 && !/[.!?]["')\]]?$/.test(last) ? parts.at(-2)! : last;
}
/** What Claude Code says when a safeguard stops a reply (its wordings since 2.1.203, and the older Usage Policy one). */
const REFUSAL = /can['’]t help with this|safeguards flagged|safety measures that flagged|violate our Usage Policy/i;


/** A short description of what a tool was used on: a path, a command, a search. */
function detailOf(input: any): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const v = input.file_path ?? input.path ?? input.Path ?? input.notebook_path ?? input.command ?? input.CommandLine ?? input.pattern ?? input.query ?? input.url ?? input.description;
  return typeof v === 'string' ? v.split('\n')[0].slice(0, 2000) : undefined;
}

/** A tool's name as the sidebar shows it. A connector's tool ("mcp__claude_ai_Gmail__search_threads") becomes the
 *  connector and what it was asked to do ("Gmail", "search threads"). */
export function toolLabel(name: string): { name: string; does?: string } {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return { name };
  const server = m[1] === 'claude-in-chrome' ? 'Chrome' : m[1].replace(/^claude_ai_/, '').replace(/^plugin_.+_(?=[^_]+$)/, '').replace(/_/g, ' ');
  const own = m[1].split('_').pop()!.toLowerCase();
  const does = m[2].replace(/_mcp$/, '').replace(new RegExp(`^${own.replace(/[^a-z0-9]/g, '.')}[-_]`, 'i'), '').replace(/[-_]+/g, ' ');
  return { name: server.replace(/^./, (c) => c.toUpperCase()), does };
}

/** Claude Code's permission mode for the sidebar's buttons. In bypassPermissions it still asks about the few things no
 *  mode approves (deleting the home folder, say), and those still show as cards. */
const modeOf = (s: { edit: boolean; all?: boolean }) => (s.all ? 'bypassPermissions' : s.edit ? 'acceptEdits' : 'default');

const PROVIDERS: Record<ProviderId, Provider> = {
  claude: {
    bin: 'claude',
    talks: true,
    // The browser tools (Claude in Chrome) are off in -p unless asked for. AskUserQuestion is left out: with someone
    // there to answer permission questions it would come on, and the sidebar has no form for it, so Claude asks in words.
    args: (s) => ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-prompt-tool', 'stdio', '--chrome', '--disallowedTools', 'AskUserQuestion', ...(process.platform === 'darwin' ? ['--mcp-config', JSON.stringify({ mcpServers: { computer: { type: 'sdk', name: 'computer' } } })] : []),
      // (The --allow- flag turns nothing on by itself: it lets "Accept all" be switched on while a reply is running.)
      '--allow-dangerously-skip-permissions', '--permission-mode', modeOf(s), ...(s.model ? ['--model', s.model] : []), ...(s.effort ? ['--effort', s.effort] : []),
      // Fast mode is a setting, not a flag; given either way so the sidebar's choice wins over the user's own default.
      // Thinking summaries are the API's own plain summary of the model's thinking (not the model asked to write its
      // reasoning out, which safeguards flag): the sidebar shows their newest sentence while Claude works.
      '--settings', JSON.stringify({ showThinkingSummaries: true, ...(s.fast != null ? { fastMode: !!s.fast } : {}) }), ...(s.session ? ['--resume', s.session] : [])],
    read: (m, emit, turn) => {
      if (m.type === 'system' && m.subtype === 'init' && m.session_id) emit({ t: 'session', id: m.session_id });
      else if (m.type === 'system' && (m.subtype === 'model_refusal_fallback' || m.subtype === 'model_refusal_no_fallback')) {
        // A safeguard stopped the reply. What it had written so far goes; then either another model answers (the
        // attempt runs again on it), or nothing can, and the result says so.
        if (turn.lastMsg != null) emit({ t: 'retract', prefix: `${turn.lastMsg}:` });
        turn.lastMsg = undefined;
        if (turn.doing) emit({ t: 'doing', text: '' });
        turn.doing = turn.thinking = '';
        if (m.subtype === 'model_refusal_fallback' && m.fallback_model) emit({ t: 'flag', from: String(m.original_model ?? ''), to: String(m.fallback_model) });
        else turn.flagged = true;
      } else if (m.type === 'stream_event' && !m.parent_tool_use_id && (m.event?.content_block?.type === 'thinking' || m.event?.delta?.type === 'thinking_delta')) {
        if (m.event.type === 'content_block_start') turn.thinking = '';
        else turn.thinking = (turn.thinking ?? '') + (m.event.delta.thinking ?? '');
        const doing = nowDoing(turn.thinking ?? '');
        if (doing && doing !== turn.doing) emit({ t: 'doing', text: (turn.doing = doing) });
      } else if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta' && !m.parent_tool_use_id) {
        if (turn.doing) { emit({ t: 'doing', text: '' }); turn.doing = ''; }
        turn.lastMsg = m.api_message_id ?? '';
        // Marked by message, not by block: the whole message that follows carries one block per message, so its
        // block numbers don't match the stream's (a thinking block first made the reply show twice).
        turn.streamed.add(`msg:${m.api_message_id ?? '?'}`);
        emit({ t: 'text', text: m.event.delta.text, block: `${m.api_message_id ?? ''}:${m.event.index}` });
      } else if (m.type === 'assistant' && !m.parent_tool_use_id && m.message?.stop_reason !== 'refusal') {
        const id = m.message?.id ?? '';
        const streamed = turn.streamed.has(`msg:${id}`) || turn.streamed.has('msg:?');
        (m.message?.content ?? []).forEach((c: any, i: number) => {
          if (c.type === 'tool_use') {
            const { name, does } = toolLabel(c.name);
            emit({ t: 'tool', name, detail: [does, detailOf(c.input)].filter(Boolean).join(': ') || undefined });
          }
          // Text that did not stream (an older program, or partial messages off) arrives whole.
          else if (c.type === 'text' && c.text && !streamed) emit({ t: 'text', text: c.text, block: `${id}:whole:${i}` });
        });
      } else if (m.type === 'result') {
        if (m.session_id) emit({ t: 'session', id: m.session_id });
        const text = String(m.result || m.subtype || 'The turn failed');
        const bad = m.is_error || (m.subtype && m.subtype !== 'success');
        // A refusal is not an ordinary failure: the page drops the session (which would refuse every later message
        // too) and says what happened.
        if (turn.flagged || (bad && REFUSAL.test(text))) emit({ t: 'refused', text: bad || REFUSAL.test(text) ? text : '' });
        else if (bad) turn.failed = text;
      }
    },
    status: { args: ['auth', 'status'], signedIn: (code, out) => code === 0 && !/not (logged|signed) in|"loggedIn":\s*false/i.test(out) },
    login: 'claude auth login',
    install: 'curl -fsSL https://claude.ai/install.sh | bash',
    models: (where, env) => claudeModels(where, env),
  },
  codex: {
    bin: 'codex',
    // `exec resume` takes no sandbox flag, so the sandbox and approvals are set through config for both. Approvals
    // never: nothing can answer them here, and the sandbox is the limit instead.
    args: (s) => {
      const opts = ['--json', '--skip-git-repo-check', '-c', `sandbox_mode="${s.edit ? 'workspace-write' : 'read-only'}"`, '-c', 'approval_policy="never"', ...(s.model ? ['-c', `model=${JSON.stringify(s.model)}`] : []),
        ...(s.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(s.effort)}`] : []), ...(s.fast ? ['-c', 'service_tier="priority"'] : [])];
      for (const file of s.images ?? []) opts.push('--image', file);
      return s.session ? ['exec', 'resume', ...opts, s.session, s.prompt] : ['exec', ...opts, s.prompt];
    },
    read: (m, emit, turn) => {
      if (m.type === 'thread.started' && m.thread_id) emit({ t: 'session', id: m.thread_id });
      else if (m.type === 'item.started' || m.type === 'item.completed') {
        const it = m.item ?? {};
        if (m.type === 'item.completed' && it.type === 'agent_message' && it.text) emit({ t: 'text', text: it.text, block: it.id ?? String(Math.random()) });
        else if (m.type === 'item.started' && it.type === 'command_execution') emit({ t: 'tool', name: 'Shell', detail: String(it.command ?? '').slice(0, 2000) });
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

/** Claude Code has no command that lists models, but tells a program driving it over stdin which ones the account can use
 *  (the `initialize` request of its stream-json mode). No prompt is sent, so it costs nothing; settings and MCP servers
 *  are left out, so no hooks run. If it does not answer, its family names, which always mean the newest of each. */
function claudeModels(where: string, env: Env): Promise<Model[]> {
  const FAMILIES: Model[] = ['opus', 'fable', 'sonnet', 'haiku'].map((id) => ({ id, name: `Claude ${id[0].toUpperCase()}${id.slice(1)}`, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high' }));
  return new Promise((resolve) => {
    const child = spawn(where, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', ''],
      { cwd: os.tmpdir(), env: { ...env.base(), PATH: env.path(), NO_COLOR: '1', TERM: 'dumb' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const done = (found: Model[]) => { clearTimeout(timer); child.kill(); resolve(found.length ? found : FAMILIES); };
    const timer = setTimeout(() => done([]), 15000);
    child.on('error', () => done([]));
    child.on('close', () => done([]));
    child.stdin.on('error', () => {});
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop()!;
      for (const line of lines) {
        let j: any;
        try { j = JSON.parse(line); } catch { continue; }
        if (j?.type !== 'control_response') continue;
        const found: Model[] = [];
        for (const m of Array.isArray(j.response?.response?.models) ? j.response.response.models : []) {
          // "default" repeats another entry; the full id is kept rather than the family's, so a pick keeps its version.
          const id = m?.resolvedModel ?? m?.value;
          if (m?.value === 'default' || typeof id !== 'string' || !/^[\w.:\-/]+$/.test(id) || found.some((f) => f.id === id)) continue;
          const name = typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
          const efforts = (Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels : []).filter((e: unknown) => typeof e === 'string');
          found.push({ id, name: /^claude/i.test(name) ? name : `Claude ${name}`, ...(efforts.length ? { efforts, defaultEffort: efforts.includes('high') ? 'high' : efforts[0] } : {}), ...(m.supportsFastMode ? { fast: true } : {}) });
        }
        return done(found);
      }
    });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n');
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

interface Turn { bridge?: ReturnType<typeof computerBridge>; child: ChildProcess; wc: WebContents; send: (e: AgentEvent) => void; asks: Map<string, { rule?: string; alwaysAsk?: boolean; settle: (ok: boolean) => void }>; allowed: Set<string>; over: boolean; spec: TurnSpec }
const turns = new Map<string, Turn>();

const HOOK_GRACE = 400; // ms
/** Puts a question to the user in the sidebar and waits for the answer. No if the turn ends first. */
function askUser(turn: Turn, q: Question, id: string = randomUUID()): Promise<boolean> {
  if (turn.over) return Promise.resolve(false);
  if (q.rule && (turn.allowed.has(q.rule) || (turn.spec.all && q.rule.startsWith('computer:')))) return Promise.resolve(true);
  return new Promise((resolve) => {
    turn.asks.set(id, { rule: q.rule, alwaysAsk: q.alwaysAsk, settle: (ok) => { if (turn.asks.delete(id)) { turn.send({ t: 'asked', id, ok }); resolve(ok); } } });
    // Claude Code asks the user's own hooks at the same moment. One that answers straight away should not flash a card.
    setTimeout(() => { if (turn.asks.has(id)) show(); }, q.alwaysAsk || q.rule?.startsWith('computer:') ? 0 : HOOK_GRACE);
  });
  function show() {
    turn.send({ t: 'ask', id, ...q });
    const win = turn.wc.isDestroyed() ? null : BrowserWindow.fromWebContents(turn.wc);
    if (!win || win.isFocused() || process.env.ASTROLABE_TEST) return;
    // While Claude uses other apps this window is behind them, so it comes forward to ask; otherwise the Dock says so.
    if (q.alwaysAsk || q.rule?.startsWith('computer:')) { win.show(); app.focus({ steal: true }); } else app.dock?.bounce('critical');
  }
}

/** The user's answer to a question: just this once, for the whole conversation, or no. */
export function answerAsk(wc: WebContents, turnId: string, askId: string, answer: 'once' | 'chat' | 'no') {
  const turn = turns.get(turnId);
  const ask = turn?.asks.get(askId);
  if (!turn || !ask || turn.wc !== wc) return;
  if (answer === 'chat' && ask.rule) {
    turn.allowed.add(ask.rule);
    for (const other of [...turn.asks.values()]) if (other.rule === ask.rule) other.settle(true);
  }
  ask.settle(answer !== 'no');
}

/** "Accept all" (or Edit) switched while a reply is running: Claude Code changes mode at once, and with everything
 *  accepted the questions already open are answered yes. */
export function setTurnMode(wc: WebContents, turnId: string, mode: { edit: boolean; all: boolean }) {
  const turn = turns.get(turnId);
  if (!turn || turn.wc !== wc || turn.over || turn.spec.provider !== 'claude') return;
  Object.assign(turn.spec, mode);
  if (turn.child.stdin?.writable) turn.child.stdin.write(JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'set_permission_mode', mode: modeOf(mode) } }) + '\n');
  if (mode.all) for (const ask of [...turn.asks.values()]) if (!ask.alwaysAsk) ask.settle(true);
}

function endAsks(turn: Turn) {
  turn.over = true;
  turn.bridge?.close();
  for (const ask of [...turn.asks.values()]) ask.settle(false);
}

const EDIT_TOOLS = /^(Edit|MultiEdit|Write|NotebookEdit)$/;
/** Claude Code's permission request as a question for the sidebar: what it wants to do, and with exactly what. */
export function questionOf(r: any): Question {
  const input = r.input && typeof r.input === 'object' ? r.input : {};
  if (r.tool_name === 'Bash') return { title: 'Claude wants to run a command', detail: String(input.command ?? ''), rule: `Bash:${input.command}`, scope: 'Run this exact command without asking again in this conversation' };
  const { name, does } = toolLabel(String(r.tool_name));
  const words = Object.entries(input).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? v : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(', ') : JSON.stringify(v)}`).join('\n');
  // What "always allow" would cover, as Claude Code itself suggests it: this connector's tool, or this site in Chrome.
  const rules: string[] = (Array.isArray(r.permission_suggestions) ? r.permission_suggestions : []).filter((s: any) => s?.type === 'addRules' && s.behavior === 'allow')
    .flatMap((s: any) => (s.rules ?? []).map((x: any) => (x.ruleContent ? `${x.toolName}(${x.ruleContent})` : String(x.toolName))));
  const site = /^ClaudeInChromeDomain\((.+)\)$/.exec(rules[0] ?? '')?.[1];
  return {
    title: site ? `Claude wants to use ${site} in Chrome` : does ? `Claude wants to use ${name}: ${does}` : EDIT_TOOLS.test(name) ? 'Claude wants to change a file' : `Claude wants to use ${name}`,
    detail: (EDIT_TOOLS.test(name) ? String(input.file_path ?? input.notebook_path ?? '') : site ? [does, words].filter(Boolean).join('\n') : words).slice(0, 20_000) || undefined,
    ...(rules.length ? { rule: rules.sort().join(' '), scope: site ? `Use ${site} without asking again in this conversation` : does ? `Use this ${name} tool without asking again in this conversation` : `Allow ${rules.join(', ')} for the rest of this conversation` } : {}),
  };
}

/** Answers what Claude Code asks for while it runs: permission for a tool, and calls to the computer-use tools. */
function answerer(turn: Turn, spec: TurnSpec, computer: ReturnType<typeof computerServer>) {
  const write = (o: unknown) => { if (turn.child.stdin?.writable) turn.child.stdin.write(JSON.stringify(o) + '\n'); };
  const permit = async (id: string, r: any) => {
    const yes = { behavior: 'allow', updatedInput: r.input ?? {} };
    if (/^mcp__computer__/.test(r.tool_name)) return yes; // these ask for themselves, app by app
    if (r.tool_name === 'WebSearch') return yes; // only reads, and a card for every search would be in the way
    if (!spec.edit && EDIT_TOOLS.test(r.tool_name)) return { behavior: 'deny', message: 'The sidebar is set to read only. The user can turn on Edit under the text box to let you change files.' };
    return (await askUser(turn, questionOf(r), id)) ? yes : { behavior: 'deny', message: 'The user said no to this in the sidebar.' };
  };
  return async (m: any) => {
    // Settled without us: one of the user's own Claude Code hooks approved or refused it first. The card goes, and no
    // answer is sent, since nothing waits for one.
    if (m.type === 'control_cancel_request') { if (turn.asks.delete(m.request_id)) turn.send({ t: 'asked', id: m.request_id, ok: true }); return; }
    const id = m.request_id;
    const r = m.request ?? {};
    try {
      const response = r.subtype === 'can_use_tool' ? await permit(id, r)
        : r.subtype === 'mcp_message' && r.server_name === 'computer' ? { mcp_response: (await computer(r.message)) ?? { jsonrpc: '2.0', result: {}, id: 0 } }
        : null;
      if (!response) throw new Error(`Astrolabe does not answer ${r.subtype}`);
      write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
    } catch (err) { write({ type: 'control_response', response: { subtype: 'error', request_id: id, error: String((err as Error)?.message ?? err) } }); }
  };
}

/** The message, on Claude Code's input, which stays open for answers until the turn's result. Images go as content
 *  blocks: never put the bytes on the command line. */
async function writeMessage(child: ChildProcess, spec: TurnSpec) {
  const content = await Promise.all((spec.images ?? []).map(async (file) => {
    const media_type = 'image/' + path.extname(file).slice(1);
    return { type: 'image', source: { type: 'base64', media_type, data: await fs.promises.readFile(file, 'base64') } };
  }));
  const message = { role: 'user', content: [...content, { type: 'text', text: spec.prompt }] };
  child.stdin!.write(JSON.stringify({ type: 'user', message }) + '\n');
}

/** Starts one turn and streams its events to the page that asked, as `agent:event` (turn id, event). */
export function startTurn(wc: WebContents, turnId: string, spec: TurnSpec, env: Env) {
  const p = PROVIDERS[spec.provider];
  const send = (e: AgentEvent) => { if (!wc.isDestroyed()) wc.send('agent:event', turnId, e); };
  const state: TurnState = { streamed: new Set(), lastText: '' };
  let child: ChildProcess;
  let turn: Turn;
  const provider = spec.provider;
  // Never transfer an app or screen grant to another model provider when the user switches.
  const prefix = provider === 'claude' ? 'computer:' : 'computer:' + provider + ':';
  const computer = computerServer({
    agent: { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' }[provider],
    acceptAll: () => provider === 'claude' && !!turn.spec.all,
    ask: q => askUser(turn, { ...q, rule: q.rule?.replace(/^computer:/,prefix) }),
    allowed: () => [...turn.allowed].filter(rule => rule.startsWith(prefix)).map(rule => 'computer:' + rule.slice(prefix.length)),
    over: () => !turn || turn.over,
  });
  let bridge: Turn['bridge'];
  try {
    const args = p.args(spec);
    if (process.platform === 'darwin' && (provider === 'codex' || provider === 'cursor')) {
      bridge = computerBridge(provider,computer);
      args.unshift(...bridge.flags);
    }
    child = spawn(p.bin, args, { cwd: spec.cwd, env: { ...env.base(), PATH: env.path(), NO_COLOR: '1', TERM: 'dumb' }, stdio: [p.talks ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  } catch (err) {
    bridge?.close();
    send({ t: 'done', error: String((err as Error).message) });
    return;
  }
  turn = { child, bridge, wc, send, asks: new Map(), allowed: new Set(spec.allowed), over: false, spec };
  turns.set(turnId, turn);
  const answer = p.talks ? answerer(turn, spec, computer) : null;
  if (p.talks) {
    child.stdin!.on('error', () => {}); // it went away: 'close' says why
    void writeMessage(child, spec).catch((err: Error) => { state.failed = 'Could not attach image: ' + err.message; child.kill(); });
  }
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
      try {
        const m = JSON.parse(line);
        if (answer && (m.type === 'control_request' || m.type === 'control_cancel_request')) { void answer(m); continue; }
        p.read(m, send, state);
        if (answer && m.type === 'result') { endAsks(turn); child.stdin!.end(); }
      } catch { /* a line that is not an event */ }
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { errText = (errText + chunk).slice(-2000); });
  let finished = false;
  const finish = (error?: string) => {
    if (finished) return;
    finished = true;
    endAsks(turn);
    turns.delete(turnId);
    send({ t: 'done', error });
  };
  child.on('error', (err: any) => finish(err?.code === 'ENOENT' ? `${p.bin} is not installed (or not on your PATH).` : String(err?.message ?? err)));
  child.on('close', (code, signal) => {
    if (state.failed) return finish(state.failed);
    if (signal === 'SIGTERM' || signal === 'SIGKILL') return finish('Stopped.');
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
  endAsks(t);
  t.child.kill('SIGTERM');
  setTimeout(() => { if (t.child.exitCode == null && t.child.signalCode == null) t.child.kill('SIGKILL'); }, 3000);
}

/** A window closing takes its turns with it. */
export function stopTurnsOf(wc: WebContents) {
  for (const [id, t] of turns) if (t.wc === wc) stopTurn(id);
}
