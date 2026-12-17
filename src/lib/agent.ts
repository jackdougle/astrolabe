// The AI sidebar's conversation (AgentPanel.tsx draws it; electron/agents.ts runs the agents). One conversation per
// window, kept between launches. Each message goes to the provider chosen at the time; a provider that has not seen
// part of the conversation (because another one answered it) is given that part as context first, so switching from
// Claude Code to Codex mid-conversation carries on rather than starting over.

import { create } from 'zustand';
import { api, dirname, tildify } from './api';
import { resumed } from './handoff';
import { message as passageMessage } from './ask';
import { projectRoot, showing, startDir, useStore } from './store';

export type ProviderId = 'claude' | 'codex' | 'antigravity' | 'cursor';
export const PROVIDERS: { id: ProviderId; name: string; short: string; logo: string }[] = [
  { id: 'claude', name: 'Claude Code', short: 'Claude', logo: 'agentClaude' },
  { id: 'codex', name: 'Codex', short: 'Codex', logo: 'agentCodex' },
  { id: 'antigravity', name: 'Antigravity', short: 'Antigravity', logo: 'agentAntigravity' },
  { id: 'cursor', name: 'Cursor', short: 'Cursor', logo: 'agentCursor' },
];
export const providerName = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)?.name ?? id;

/** A passage of a note a message is about. */
export interface Quote { passage: string; path: string; lines?: [number, number] }
export type Item = { kind: 'text'; text: string; block: string } | { kind: 'tool'; name: string; detail?: string };
export interface Msg {
  id: string; role: 'user' | 'agent'; provider: ProviderId;
  /** What the user typed (user messages). */
  text?: string; quote?: Quote;
  /** What the agent said and did, in order (agent messages). */
  items?: Item[]; error?: string; pending?: boolean;
}
export interface Model { id: string; name: string }
export interface Status { installed: boolean; signedIn: boolean | null; detail?: string; login: string; install: string; models?: Model[]; checking?: boolean; at: number }

interface Chat {
  open: boolean;
  /** In px; null until first opened, then 35% of the editors' width (set again at each opening). */
  width: number | null;
  provider: ProviderId;
  /** The model picked for each provider ('' or none: the program's own default). */
  models: Partial<Record<ProviderId, string>>;
  /** The agent may change files (they show as changes to accept or reject in an open file). */
  edit: boolean;
  messages: Msg[];
  /** Each provider's own session for this conversation, and how many messages it has been given. */
  sessions: Partial<Record<ProviderId, { id: string; seen: number }>>;
  /** The turn running, if any. */
  turn: { id: string; msg: string; provider: ProviderId; session?: string } | null;
  status: Partial<Record<ProviderId, Status>>;
  /** A passage waiting to go with the next message (asked about from a note with the sidebar's box). */
  quote: Quote | null;
}

const KEY = 'astrolabe.agentChat';
/** Until one is chosen here, the agent last started in a terminal (ask.ts keeps track of it). */
function fromLast(): ProviderId {
  let name = '';
  try { name = JSON.parse(localStorage.getItem('astrolabe.lastAgent') ?? 'null')?.name ?? ''; } catch {}
  return ({ codex: 'codex', 'cursor-agent': 'cursor', agy: 'antigravity' } as Record<string, ProviderId>)[name] ?? 'claude';
}

function load(): Chat {
  const base: Chat = { open: false, width: null, provider: fromLast(), models: {}, edit: true, messages: [], sessions: {}, turn: null, status: {}, quote: null };
  try {
    const got = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!got || typeof got !== 'object') return base;
    const chat: Chat = { ...base, ...got, status: {}, quote: null };
    if (!PROVIDERS.some((p) => p.id === chat.provider)) chat.provider = base.provider;
    // A turn still running survives a reload in place (the program keeps going in the main process). After a
    // relaunch it has gone.
    if (chat.turn && !resumed()) {
      chat.messages = chat.messages.map((m) => (m.id === chat.turn!.msg ? { ...m, pending: false, error: m.error ?? 'Interrupted when Astrolabe closed.' } : m));
      chat.turn = null;
    }
    return chat;
  } catch { return base; }
}

export const useChat = create<Chat>(() => load());
const C = () => useChat.getState();
const set = (patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) => useChat.setState(patch as any);

// Saved as it changes (a moment after, so streaming text is not written on every piece).
let saveTimer = 0;
useChat.subscribe((c) => {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const { status, quote, ...keep } = c;
    try { localStorage.setItem(KEY, JSON.stringify({ ...keep, messages: keep.messages.slice(-200) })); } catch { /* full: keep going */ }
  }, 250);
});
window.addEventListener('beforeunload', () => {
  const { status, quote, ...keep } = C();
  try { localStorage.setItem(KEY, JSON.stringify({ ...keep, messages: keep.messages.slice(-200) })); } catch {}
});

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** Where it opens: 35% of the editors' side of the window (of the whole window when no editor shows). */
export function openingWidth() {
  const ed = document.querySelector('.area.is-editors:not(.is-hidden):not(.is-going)') as HTMLElement | null;
  const room = ed && ed.getBoundingClientRect().width > 0 ? ed.getBoundingClientRect().width : window.innerWidth;
  return Math.max(240, Math.round(room * 0.35));
}
export function setOpen(open: boolean) {
  const c = C();
  // Each opening starts at the same share; a width dragged to lasts while it stays open.
  set({ open, width: open && !c.open ? openingWidth() : c.width ?? openingWidth() });
  if (open) void verify(c.provider);
}
export const toggleOpen = () => setOpen(!C().open);
export function setWidth(px: number) { set({ width: Math.round(px) }); }
export function setEdit(edit: boolean) { set({ edit }); }
export function setProvider(provider: ProviderId) { set({ provider }); void verify(provider); }
export function cycleProvider(step = 1) {
  const i = PROVIDERS.findIndex((p) => p.id === C().provider);
  setProvider(PROVIDERS[(i + step + PROVIDERS.length) % PROVIDERS.length].id);
}
/** The models a provider offers (its default first), once it has been checked. */
export function modelsOf(provider: ProviderId): Model[] {
  return C().status[provider]?.models ?? [{ id: '', name: 'Default' }];
}
export function modelName(provider: ProviderId) {
  const id = C().models?.[provider] ?? '';
  return modelsOf(provider).find((m) => m.id === id)?.name ?? (id || 'Default');
}
/** Picks one of the chosen provider's models (from the model menu). */
export function setModel(id: string) {
  const c = C();
  set({ models: { ...c.models, [c.provider]: id } });
}
/** Steps to the provider's next (or previous) model. */
export function cycleModel(step = 1) {
  const c = C();
  const list = modelsOf(c.provider);
  if (list.length < 2) return;
  const at = Math.max(0, list.findIndex((m) => m.id === (c.models?.[c.provider] ?? '')));
  set({ models: { ...c.models, [c.provider]: list[(at + step + list.length) % list.length].id } });
}
export function setQuote(quote: Quote | null) { set({ quote }); }
export function newChat() {
  stop();
  set({ messages: [], sessions: {}, turn: null, quote: null });
}

/** Asks the provider's program whether it is installed and signed in. Answers are kept for five minutes. */
export async function verify(provider: ProviderId, force = false) {
  const was = C().status[provider];
  if (!force && was && (was.checking || Date.now() - was.at < (was.signedIn === false || !was.installed ? 5_000 : 5 * 60_000))) return;
  set((c) => ({ status: { ...c.status, [provider]: { ...(was ?? { installed: true, signedIn: null, login: '', install: '' }), checking: true, at: Date.now() } } }));
  const got = await api.agent?.check(provider).catch(() => null);
  set((c) => ({ status: { ...c.status, [provider]: got ? { ...got, at: Date.now() } : { installed: true, signedIn: null, login: '', install: '', at: Date.now() } } }));
}

/** Where the agent works: the project of the file in front when a terminal works in it, else that file's folder,
 *  else the terminals' project. */
export function workDir() {
  const s = useStore.getState();
  const ed = s.panes[s.editors.active];
  const file = ed?.kind === 'editor' && s.focus === 'editor' ? ed.active : null;
  const root = projectRoot();
  if (file && !file.includes(':')) return root && root !== '/' && file.startsWith(root + '/') ? root : dirname(file);
  return root || startDir();
}
function fileInFront() {
  const s = useStore.getState();
  const ed = s.panes[s.editors.active];
  return ed?.kind === 'editor' && ed.active && !ed.active.includes(':') && showing(s) !== 'terminal' ? ed.active : null;
}

/** The plain words of a message, for handing the conversation to a provider that did not see it. */
function plain(m: Msg) {
  if (m.role === 'user') return m.quote ? passageMessage(m.text ?? '', m.quote.passage, m.quote.path, m.quote.lines) : m.text ?? '';
  return (m.items ?? []).map((i) => (i.kind === 'text' ? i.text : `[used ${i.name}${i.detail ? `: ${i.detail}` : ''}]`)).join('\n').trim() || (m.error ? `[error: ${m.error}]` : '');
}

/** What is sent for a new user message: the conversation this provider has not seen, then the message. */
function promptFor(provider: ProviderId, msg: Msg, before: Msg[]) {
  const seen = C().sessions[provider]?.seen ?? 0;
  const missed = before.slice(seen).filter((m) => plain(m));
  const own = plain(msg);
  const file = fileInFront();
  const where = file && !msg.quote ? `\n\n(Open in the editor: ${tildify(file)})` : '';
  if (!missed.length) return own + where;
  const who = (m: Msg) => (m.role === 'user' ? 'User' : providerName(m.provider));
  return `This conversation started before you joined it; other assistants answered the earlier messages. Here it is so far:\n\n${missed.map((m) => `${who(m)}: ${plain(m)}`).join('\n\n')}\n\n---\n\nThe user's new message:\n\n${own}${where}`;
}

/** Sends a message to the provider chosen. With a passage waiting (or given), the message is about it. */
export async function send(text: string, quote: Quote | null = C().quote) {
  const c = C();
  if (c.turn || !text.trim()) return false;
  if (!api.agent) { useStore.getState().showToast('Relaunch Astrolabe to use the AI sidebar'); return false; }
  const provider = c.provider;
  const user: Msg = { id: newId(), role: 'user', provider, text: text.trim(), quote: quote ?? undefined };
  const reply: Msg = { id: newId(), role: 'agent', provider, items: [], pending: true };
  const prompt = promptFor(provider, user, c.messages);
  const turnId = newId();
  const session = c.sessions[provider]?.id;
  set({ messages: [...c.messages, user, reply], quote: null, turn: { id: turnId, msg: reply.id, provider, session }, open: true });
  const ok = await api.agent.send(turnId, { provider, prompt, cwd: workDir(), session, edit: c.edit, model: c.models?.[provider] || undefined }).catch(() => false);
  if (!ok) finish(turnId, 'Could not start the agent.');
  return true;
}

export function stop() {
  const t = C().turn;
  if (t) api.agent?.stop(t.id);
}

function update(msgId: string, fn: (m: Msg) => Msg) {
  set((c) => ({ messages: c.messages.map((m) => (m.id === msgId ? fn(m) : m)) }));
}

function finish(turnId: string, error?: string) {
  const t = C().turn;
  if (!t || t.id !== turnId) return;
  update(t.msg, (m) => ({ ...m, pending: false, error: error && !(error === 'Stopped.' && m.items?.length) ? error : m.items?.length ? undefined : error }));
  set((c) => {
    const sessions = { ...c.sessions };
    // The provider has now seen everything up to its reply, so the next message needs no catching up.
    if (t.session) sessions[t.provider] = { id: t.session, seen: c.messages.length };
    return { turn: null, sessions };
  });
  if (error && /log ?in|sign ?in|auth|credential|unauthori[sz]ed|401/i.test(error)) void verify(t.provider, true);
}

api.agent?.onEvent((turnId: string, e: any) => {
  const t = C().turn;
  if (!t || t.id !== turnId || !e) return;
  if (e.t === 'session') { if (t.session !== e.id) set({ turn: { ...t, session: e.id } }); return; }
  if (e.t === 'done') { finish(turnId, e.error); return; }
  update(t.msg, (m) => {
    const items = [...(m.items ?? [])];
    if (e.t === 'tool') items.push({ kind: 'tool', name: String(e.name), detail: e.detail });
    else if (e.t === 'text') {
      const at = items.findIndex((i) => i.kind === 'text' && i.block === e.block);
      if (at < 0) items.push({ kind: 'text', text: e.text, block: e.block });
      else items[at] = { ...(items[at] as any), text: e.whole ? e.text : (items[at] as any).text + e.text };
    }
    return { ...m, items };
  });
});
(window as any).__chat = useChat; // for test/drive.mjs
