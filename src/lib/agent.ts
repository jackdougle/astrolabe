// The AI sidebar's conversation (AgentPanel.tsx draws it; electron/agents.ts runs the agents). One conversation per
// window, kept between launches. Each message goes to the provider chosen at the time; a provider that has not seen
// part of the conversation (because another one answered it) is given that part as context first, so switching from
// Claude Code to Codex mid-conversation carries on rather than starting over.

import { create } from 'zustand';
import { api, dirname, tildify } from './api';
import { resumed } from './handoff';
import { message as passageMessage } from './ask';
import { remember, seedPast } from './prompts';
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
export interface Quote { passage: string; path: string; lines?: [number, number]; context?: { text: string; from: number; to: number } }
/** A question the agent is waiting on (Claude Code's permission questions, and computer use's). `rule` is what "for this
 *  chat" allows, `scope` the same in words. */
export interface Ask { kind: 'ask'; id: string; title: string; detail?: string; rule?: string; scope?: string; answer?: 'once' | 'chat' | 'no' }
/** Something that happened to the reply rather than in it: a safeguard flagged it. `detail` is Markdown; `fresh`
 *  offers a new conversation. */
export interface Note { kind: 'note'; text: string; detail?: string; fresh?: boolean }
export type Item = { kind: 'text'; text: string; block: string } | { kind: 'tool'; name: string; detail?: string } | Ask | Note;
export interface Msg {
  id: string; role: 'user' | 'agent'; provider: ProviderId;
  /** What the user typed (user messages). */
  text?: string; quote?: Quote; images?: string[];
  /** What the agent said and did, in order (agent messages). */
  items?: Item[]; error?: string; pending?: boolean;
  /** You stopped it before it was done. */
  stopped?: boolean;
  /** While it works: what the agent is doing, from its thinking. */
  doing?: string;
  /** A safeguard refused this exchange, so it is left out when the conversation is handed to an agent again. */
  flagged?: boolean;
}
export interface Model { id: string; name: string; efforts?: string[]; defaultEffort?: string; fast?: boolean }
export interface Status { installed: boolean; signedIn: boolean | null; detail?: string; login: string; install: string; models?: Model[]; checking?: boolean; at: number }

interface Chat {
  open: boolean;
  /** In px; null until first opened, then 35% of the editors' width (set again at each opening). */
  width: number | null;
  provider: ProviderId;
  /** The model picked for each provider (none yet: its first listed model). */
  models: Partial<Record<ProviderId, string>>;
  /** Effort and fast mode chosen per agent, for agents that take them as flags (Claude Code, Codex). */
  tune?: Partial<Record<ProviderId, { effort: string; fast: boolean }>>;
  /** The agent may change files (they show as changes to accept or reject in an open file). */
  edit: boolean;
  /** Claude Code does everything without asking (its bypassPermissions mode), changing files included. */
  all?: boolean;
  messages: Msg[];
  /** What has been allowed for the whole conversation (the rules of questions answered so). */
  allowed?: string[];
  /** A safeguard moved Claude from one model to another: it stays on `to` while `from` is the one picked, until a
   *  model is picked or the conversation starts again (as Claude Code itself does). */
  fallback?: { from: string; to: string };
  /** Each provider's own session for this conversation, and how many messages it has been given. */
  sessions: Partial<Record<ProviderId, { id: string; seen: number }>>;
  /** The turn running, if any. */
  /** The reply being written. `stale`: a message was deleted or edited meanwhile, so its session must not be kept. */
  turn: { id: string; msg: string; provider: ProviderId; session?: string; stale?: boolean; model?: string; refused?: boolean; /** Stop was pressed. */ stopped?: boolean } | null;
  status: Partial<Record<ProviderId, Status>>;
  /** A passage waiting to go with the next message (asked about from a note with the sidebar's box). */
  quote: Quote | null;
  /** Messages sent while a reply was being written. They wait under it and go together, as one turn, when it ends. */
  queued?: Msg[];
}

const KEY = 'astrolabe.agentChat';
/** A reply's items once nothing can answer its questions any more: those left open count as no. */
const closed = (items?: Item[]) => items?.map((i) => (i.kind === 'ask' && !i.answer ? { ...i, answer: 'no' as const } : i));
/** How a reply that was stopped can end: killed by the signal, or (Claude Code) exiting on it with 128 + 15. */
const STOPPED = /^(Stopped\.|\S+ exited with code 143\.)$/;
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
    // Claude Code's models were once kept by family alias; they are full ids now, which carry their version.
    const was = chat.models?.claude;
    const full: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
    if (was && full[was]) chat.models = { ...chat.models, claude: full[was] };
    // Stopped replies were once kept as errors.
    chat.messages = chat.messages.map((m) => (m.error && STOPPED.test(m.error) ? { ...m, error: undefined, stopped: true } : m));
    // A turn still running survives a reload in place (the program keeps going in the main process). After a
    // relaunch it has gone.
    if (chat.turn && !resumed()) {
      chat.messages = chat.messages.map((m) => (m.id === chat.turn!.msg ? { ...m, pending: false, doing: undefined, items: closed(m.items), error: m.error ?? 'Interrupted when Astrolabe closed.' } : m));
      chat.turn = null;
    }
    // Messages that were waiting on that turn go now.
    if (!chat.turn && chat.queued?.length) setTimeout(() => { const q = C().queued ?? []; if (!C().turn && q.length) { set({ queued: [] }); void start(q); } }, 0);
    return chat;
  } catch { return base; }
}

export const useChat = create<Chat>(() => load());
const C = () => useChat.getState();
seedPast(C().messages.flatMap((m) => (m.role === 'user' && m.text ? [m.text] : [])));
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
/** Read only and "Accept all" cannot both hold, so each switches the other off. */
export function setEdit(edit: boolean) { set((c) => ({ edit, all: edit && !!c.all })); tellMode(); }
export function setAll(all: boolean) { set((c) => ({ all, edit: all || c.edit })); tellMode(); }
/** A reply already running is told too, so it stops (or starts) asking from there. */
function tellMode() {
  const { turn, edit, all } = C();
  if (turn?.provider === 'claude') api.agent?.mode?.(turn.id, { edit, all: !!all });
}
export function setProvider(provider: ProviderId) { set({ provider }); void verify(provider); }
export function cycleProvider(step = 1) {
  const i = PROVIDERS.findIndex((p) => p.id === C().provider);
  setProvider(PROVIDERS[(i + step + PROVIDERS.length) % PROVIDERS.length].id);
}
/** The models a provider offers. Until it has been checked this session, those it offered last time (kept here), so
 *  the menu names a model from the start; on a first run ever, its newest by family or its own default. */
const LISTED = 'astrolabe.agentModels';
const EFFORT_SET = ['low', 'medium', 'high', 'xhigh', 'max'];
const FIRST_RUN: Record<ProviderId, Model[]> = {
  claude: ['opus', 'fable', 'sonnet', 'haiku'].map((id) => ({ id, name: `Claude ${id[0].toUpperCase()}${id.slice(1)}`, efforts: EFFORT_SET, defaultEffort: 'high' })),
  codex: [{ id: '', name: 'Default' }],
  cursor: [{ id: 'auto', name: 'Auto' }],
  antigravity: [{ id: '', name: 'Default' }],
};
let listed: Partial<Record<ProviderId, Model[]>> = {};
try { listed = JSON.parse(localStorage.getItem(LISTED) ?? '{}') ?? {}; } catch { /* none kept */ }
function keepListed(provider: ProviderId, models?: Model[]) {
  // Only a real list: not the program's own pick standing in for one it could not give.
  if (!models?.length || models.every((m) => !m.id)) return;
  listed = { ...listed, [provider]: models };
  try { localStorage.setItem(LISTED, JSON.stringify(listed)); } catch { /* full */ }
}
export function modelsOf(provider: ProviderId): Model[] {
  const now = C().status[provider]?.models;
  return now?.length ? now : listed[provider]?.length ? listed[provider]! : FIRST_RUN[provider] ?? [];
}

// ---------- models, their efforts, fast mode and thinking ----------
// Each model is one row in the model menu. Its variants (effort levels, fast or not, thinking or not) are chosen with
// the effort, Fast and Thinking buttons beside it. Cursor and Antigravity list each variant as its own model id
// ("gpt-6.2-sol-low-fast", "claude-opus-5-thinking-high"), so those ids are folded into one model and the buttons
// switch between them. Claude Code and
// Codex take effort and fast as flags, so their models say which they offer and the choice travels with each message.
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_NAMES: Record<string, string> = { '': 'Standard', none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
export const effortName = (e: string) => EFFORT_NAMES[e] ?? e;
const IN_ID: ProviderId[] = ['cursor', 'antigravity'];
export interface Variant { id: string; effort: string; fast: boolean; thinking?: boolean }
export interface ModelGroup { key: string; name: string; variants: Variant[] }

function splitId(id: string) {
  const parts = id.split('-');
  const effort = parts.find((t) => EFFORTS.includes(t)) ?? '';
  const fast = parts.includes('fast');
  const thinking = parts.includes('thinking');
  return { key: parts.filter((t) => t !== effort && t !== 'fast' && t !== 'thinking').join('-'), effort, fast, thinking };
}
/** A listed name without its context-window size ("Claude Opus 5.5 1M"), "(current)", Cursor's "(NO ZDR)" or stray zero-width spaces. */
const cleanName = (name: string) => name.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\b\d+(\.\d+)?\s?[KM]\b/g, '').replace(/\((current|default|no zdr)\)/gi, '')
  .replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
const plainName = (name: string) => cleanName(name.replace(/\b(None|Minimal|Low|Medium|High|Extra High|XHigh|Max|Fast|Thinking)\b/g, ''));
const byEffort = (x: Variant, y: Variant) => EFFORTS.indexOf(x.effort) - EFFORTS.indexOf(y.effort) || Number(x.fast) - Number(y.fast) || Number(!!x.thinking) - Number(!!y.thinking);
const groupCache = new WeakMap<Model[], ModelGroup[]>();

/** A provider's models as groups, in the order the provider lists them. */
export function groupsOf(provider: ProviderId, models = modelsOf(provider)): ModelGroup[] {
  const hit = groupCache.get(models);
  if (hit) return hit;
  const out: ModelGroup[] = [];
  if (!IN_ID.includes(provider)) {
    for (const m of models) {
      const efforts = m.efforts?.length ? m.efforts : [''];
      const variants = efforts.flatMap((effort) => (m.fast ? [false, true] : [false]).map((fast) => ({ id: m.id, effort, fast })));
      out.push({ key: m.id, name: m.name, variants });
    }
  } else {
    const byKey = new Map<string, ModelGroup>();
    for (const m of models) {
      if (!m.id) { out.push({ key: '', name: m.name, variants: [{ id: '', effort: '', fast: false }] }); continue; }
      const { key, effort, fast, thinking } = splitId(m.id);
      let g = byKey.get(key);
      if (!g) { g = { key, name: plainName(m.name) || cleanName(m.name) || m.name, variants: [] }; byKey.set(key, g); out.push(g); }
      if (!effort && !fast && !thinking) g.name = cleanName(m.name) || m.name; // the plain variant's own name is the model's name
      g.variants.push({ id: m.id, effort, fast, thinking });
    }
    for (const g of out) g.variants.sort(byEffort);
  }
  groupCache.set(models, out);
  return out;
}
/** The group and variant a provider's chosen model belongs to. */
export function chosenOf(provider: ProviderId) {
  const c = C();
  const id = c.models?.[provider] ?? '';
  const groups = groupsOf(provider);
  const g = groups.find((x) => x.variants.some((v) => v.id === id));
  // Nothing picked yet (or a pick no longer listed): the first model, at its own effort.
  if (!g && !groups.length) return { group: { key: id, name: id || 'Default', variants: [{ id, effort: '', fast: false }] }, variant: { id, effort: '', fast: false } };
  const group = g ?? groups[0];
  if (IN_ID.includes(provider)) return { group, variant: group.variants.find((v) => v.id === id) ?? variantFor(group, '', false, false) };
  const model = modelsOf(provider).find((m) => m.id === group.key);
  const tune = g ? c.tune?.[provider] : undefined;
  return { group, variant: variantFor(group, tune?.effort ?? model?.defaultEffort ?? '', !!tune?.fast) };
}
/** The variant of a group to use: the effort, speed and thinking asked for if it has them, else as near as it has
 *  (keeping thinking first, then speed, then effort). */
function variantFor(g: ModelGroup, effort: string, fast: boolean, thinking = false): Variant {
  const has = (e: string, f: boolean, t: boolean) => g.variants.find((v) => v.effort === e && v.fast === f && !!v.thinking === t);
  const efforts = [effort, '', 'medium', 'high', 'low', ...EFFORTS];
  for (const t of [thinking, !thinking]) for (const f of [fast, !fast]) for (const e of efforts) { const v = has(e, f, t); if (v) return v; }
  return g.variants[0];
}
function setVariant(provider: ProviderId, v: Variant) {
  if (provider !== C().provider) setProvider(provider);
  set((c) => ({ models: { ...c.models, [provider]: v.id }, tune: { ...c.tune, [provider]: { effort: v.effort, fast: v.fast } } }));
}
/** What goes with a message besides the model: the effort and fast mode, for agents that take them as flags. */
function flagsFor(provider: ProviderId): { effort?: string; fast?: boolean } {
  if (IN_ID.includes(provider)) return {};
  const { group, variant } = chosenOf(provider);
  const offersFast = group.variants.some((v) => v.fast);
  return { effort: variant.effort || undefined, fast: offersFast ? variant.fast : undefined };
}
/** Picks a model group (from the menu), keeping the effort and speed in use where it can. */
export function setGroup(group: ModelGroup, provider: ProviderId = C().provider) {
  if (provider === 'claude') set({ fallback: undefined });
  const now: Variant = provider === C().provider ? chosenOf(provider).variant : { id: '', effort: '', fast: false };
  setVariant(provider, variantFor(group, now.effort, now.fast, !!now.thinking));
}
/** The efforts the chosen model comes in (with thinking as it is now), and whether it comes both fast and not and
 *  both thinking and not. */
export function variantChoices(provider: ProviderId) {
  const { group, variant } = chosenOf(provider);
  const same = group.variants.filter((v) => !!v.thinking === !!variant.thinking);
  const efforts = [...new Set(same.map((v) => v.effort))].sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
  const speeds = new Set(group.variants.map((v) => v.fast));
  const minds = new Set(group.variants.map((v) => !!v.thinking));
  return { efforts, effort: variant.effort, canFast: speeds.size > 1, fast: variant.fast, canThink: minds.size > 1, thinking: !!variant.thinking };
}
/** Steps the chosen model to its next (or previous) effort. */
export function cycleEffort(step = 1) {
  const p = C().provider;
  const { group, variant } = chosenOf(p);
  const { efforts } = variantChoices(p);
  if (efforts.length < 2) return;
  const next = efforts[(efforts.indexOf(variant.effort) + step + efforts.length) % efforts.length];
  setVariant(p, variantFor(group, next, variant.fast, !!variant.thinking));
}
/** Switches the chosen model between its fast and its standard speed. */
export function toggleFast() {
  const p = C().provider;
  const { group, variant } = chosenOf(p);
  const v = variantFor(group, variant.effort, !variant.fast, !!variant.thinking);
  if (v.fast !== variant.fast) setVariant(p, v);
}
/** Switches the chosen model between its thinking and its plain version (Cursor's Claude models). */
export function toggleThinking() {
  const p = C().provider;
  const { group, variant } = chosenOf(p);
  const v = variantFor(group, variant.effort, variant.fast, !variant.thinking);
  if (!!v.thinking !== !!variant.thinking) setVariant(p, v);
}
/** A model's full name ("Claude Opus 5.5"), as the model menu lists it. */
export function modelName(provider: ProviderId) {
  return chosenOf(provider).group.name;
}
/** The same without the maker's name, for the button under the box: "Claude Opus 5.5" is "Opus 5.5", "Gemini 4 Neon"
 *  is "4 Neon", "GPT-6.3-Astra" is "6.3 Astra". Names without a maker in front ("Codex 5.3", "Auto") stay whole. */
export function shortModelName(name: string) {
  const m = /^(Claude|Gemini|GPT|OpenAI)[\s-]+(?=\S)/i.exec(name);
  if (!m) return name;
  const rest = name.slice(m[0].length);
  return /^gpt/i.test(m[1]) ? rest.replace(/-/g, ' ') : rest;
}
/** Picks a model from the model menu, switching to its agent if it is another one's. */
export function setModel(id: string, provider: ProviderId = C().provider) {
  if (provider === 'claude') set({ fallback: undefined });
  if (provider !== C().provider) setProvider(provider);
  set((c) => ({ models: { ...c.models, [provider]: id } }));
}
/** Steps to the provider's next (or previous) model, keeping the effort and speed in use where it can. */
export function cycleModel(step = 1) {
  const p = C().provider;
  void verify(p); // so a model that came out while the sidebar stood open joins the list
  const groups = groupsOf(p);
  if (groups.length < 2) return;
  const at = Math.max(0, groups.indexOf(chosenOf(p).group));
  setGroup(groups[(at + step + groups.length) % groups.length], p);
}
export function setQuote(quote: Quote | null) { set({ quote }); }
export function newChat() {
  window.dispatchEvent(new Event('agent:new'));
  stop();
  set({ messages: [], sessions: {}, turn: null, quote: null, allowed: [], fallback: undefined, queued: [] });
}

/** Asks the provider's program whether it is installed and signed in. Answers are kept for five minutes. */
export async function verify(provider: ProviderId, force = false) {
  const was = C().status[provider];
  if (!force && was && (was.checking || Date.now() - was.at < (was.signedIn === false || !was.installed ? 5_000 : 5 * 60_000))) return;
  set((c) => ({ status: { ...c.status, [provider]: { ...(was ?? { installed: true, signedIn: null, login: '', install: '' }), checking: true, at: Date.now() } } }));
  const got = await api.agent?.check(provider).catch(() => null);
  keepListed(provider, got?.models);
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
  if (m.flagged) return '';
  if (m.role === 'user') return m.quote ? passageMessage(m.text ?? '', m.quote) : m.text ?? '';
  return (m.items ?? []).map((i) => (i.kind === 'text' ? i.text : i.kind === 'ask' ? (i.answer === 'no' ? `[not allowed: ${i.title}]` : '') : i.kind === 'note' ? '' : `[used ${i.name}${i.detail ? `: ${i.detail}` : ''}]`)).concat(m.stopped ? '[the user stopped this reply here]' : []).join('\n').trim() || (m.error ? `[error: ${m.error}]` : '');
}

/** What is sent for a new user message: the conversation this provider has not seen, then the message. */
function promptFor(provider: ProviderId, msg: Msg, before: Msg[]) {
  const seen = C().sessions[provider]?.seen ?? 0;
  const missed = before.slice(seen).filter((m) => plain(m));
  const own = plain(msg) || (msg.images?.length === 1 ? 'Image attached.' : 'Images attached.');
  const file = fileInFront();
  const where = file && !msg.quote ? `\n\n(Open in the editor: ${tildify(file)})` : '';
  if (!missed.length) return own + where;
  const who = (m: Msg) => (m.role === 'user' ? 'User' : providerName(m.provider));
  return `Here is this conversation so far (some answers may be from other assistants, or from an earlier session of yours):\n\n${missed.map((m) => `${who(m)}: ${plain(m)}`).join('\n\n')}\n\n---\n\nThe user's new message:\n\n${own}${where}`;
}

/** A model's short name ("Opus 5.6") from its id, as the model menu lists it or else read from the id itself. */
export function modelLabel(id: string) {
  const known = modelsOf('claude').find((m) => m.id === id);
  if (known) return shortModelName(known.name);
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)*)/i.exec(id.replace(/\[.*\]$/, ''));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].split('-').filter((p) => p.length < 8).join('.')}` : id || 'another model';
}
/** The model a safeguard moved Claude to, while it stands in for the one picked; else null. */
export function fallbackOf(provider: ProviderId) {
  const fb = C().fallback;
  return provider === 'claude' && fb && chosenOf('claude').variant.id === fb.from ? fb.to : null;
}

function canSendImages(images?: string[]) {
  if (!images?.length || ['claude', 'codex'].includes(C().provider)) return true;
  useStore.getState().showToast('Choose Claude or Codex to send images');
  return false;
}

/** Sends a message. While a reply is being written it waits under it (`queued`) and goes when that reply ends. */
export async function send(text: string, quote: Quote | null = C().quote, images?: string[]) {
  const c = C();
  if ((!text.trim() && !images?.length) || !canSendImages(images)) return false;
  if (!api.agent) { useStore.getState().showToast('Relaunch Astrolabe to use the AI sidebar'); return false; }
  remember(text);
  const user: Msg = { id: newId(), role: 'user', provider: c.provider, text: text.trim(), images, quote: quote ?? undefined };
  if (c.turn) { set({ queued: [...(c.queued ?? []), user], quote: null, open: true }); return true; }
  return start([user]);
}
/** Takes a waiting message back out, unsent. */
export function unqueue(id: string) { set((c) => ({ queued: (c.queued ?? []).filter((m) => m.id !== id) })); }

/** Starts a turn for one message, or for several that waited on the last reply: each shows as its own, and the agent
 *  is given them as one message, in order. They go to the agent picked now. */
async function start(users: Msg[]) {
  const c = C();
  const provider = c.provider;
  users = users.map((u) => ({ ...u, provider }));
  const pictures = users.flatMap((u) => u.images ?? []);
  const user: Msg = users.length === 1 ? users[0]
    : { ...users[0], text: users.map((u) => u.text).filter(Boolean).join('\n\n'), images: pictures.length ? pictures : undefined, quote: users.find((u) => u.quote)?.quote };
  const reply: Msg = { id: newId(), role: 'agent', provider, items: [], pending: true };
  const prompt = promptFor(provider, user, c.messages);
  const turnId = newId();
  const session = c.sessions[provider]?.id;
  const stand = fallbackOf(provider);
  const model = stand ?? (chosenOf(provider).variant.id || undefined);
  set({ messages: [...c.messages, ...users, reply], turn: { id: turnId, msg: reply.id, provider, session, model }, open: true });
  const images = user.images;
  // On a stand-in model, no fast mode: it may not have one.
  const ok = await api.agent!.send(turnId, { provider, prompt, images, cwd: workDir(), session, edit: c.edit, model, ...flagsFor(provider), ...(stand ? { fast: false } : {}), allowed: c.allowed ?? [], all: provider === 'claude' && !!c.all }).catch(() => false);
  if (!ok) finish(turnId, images?.length ? 'Could not start the agent with these images. Check that they are still available.' : 'Could not start the agent.');
  return true;
}

/** A message's own words, as copied: what you wrote, or the text of a reply (its tool steps left out). */
export function messageText(m: Msg) {
  if (m.role === 'user') return m.text ?? '';
  return (m.items ?? []).flatMap((i) => (i.kind === 'text' ? [i.text] : [])).join('\n\n').trim();
}

/** Every agent forgets the conversation and starts afresh with its next message, handed what is left (promptFor), so
 *  none remembers a message that was deleted or edited. A reply being written keeps going but its session is dropped. */
function forget() {
  set((c) => ({ sessions: {}, fallback: undefined, turn: c.turn ? { ...c.turn, stale: true } : null }));
}

/** Takes one message out of the conversation (a reply still being written is stopped first). */
export function deleteMessage(id: string) {
  if (C().turn?.msg === id) stop();
  forget();
  set((c) => ({ messages: c.messages.filter((m) => m.id !== id) }));
}

/** Sends an earlier message of yours again, changed: it and everything after it go, and the new words are sent in
 *  its place (with its passage, if it had one) to the agent picked now. A reply being written is one of those after
 *  it, so it is stopped. */
export async function resend(id: string, text: string) {
  const c = C();
  const at = c.messages.findIndex((m) => m.id === id);
  if (at < 0 || !text.trim()) return false;
  const { images, quote } = c.messages[at];
  if (!canSendImages(images)) return false;
  stop();
  forget();
  set({ messages: c.messages.slice(0, at), turn: null });
  return send(text, quote ?? null, images);
}

/** Answers a question the agent is waiting on. */
export function answer(ask: Ask, how: 'once' | 'chat' | 'no') {
  const t = C().turn;
  if (!t || ask.answer) return;
  if (how === 'chat' && ask.rule) set((c) => ({ allowed: [...new Set([...(c.allowed ?? []), ask.rule!])] }));
  settle(t.msg, ask.id, how);
  api.agent?.answer?.(t.id, ask.id, how);
}
function settle(msg: string, id: string, how: Ask['answer']) {
  update(msg, (m) => ({ ...m, items: m.items?.map((i) => (i.kind === 'ask' && i.id === id && !i.answer ? { ...i, answer: how } : i)) }));
}

export function stop() {
  const t = C().turn;
  if (!t) return;
  set({ turn: { ...t, stopped: true } });
  api.agent?.stop(t.id);
}

function note(msgId: string, n: Note) {
  update(msgId, (m) => ({ ...m, doing: undefined, items: [...(m.items ?? []), n] }));
}

function update(msgId: string, fn: (m: Msg) => Msg) {
  set((c) => ({ messages: c.messages.map((m) => (m.id === msgId ? fn(m) : m)) }));
}

function finish(turnId: string, error?: string) {
  const t = C().turn;
  if (!t || t.id !== turnId) return;
  // Stopped: whatever its program said on the way out is not an error.
  const stopped = t.stopped || STOPPED.test(error ?? '') || undefined;
  if (stopped) error = undefined;
  // A reply that ends with nothing in it says so, rather than leaving an empty space.
  update(t.msg, (m) => ({ ...m, pending: false, doing: undefined, items: closed(m.items), stopped,
    error: error ?? (stopped || m.items?.length ? undefined : `${providerName(m.provider)} stopped without replying.`) }));
  set((c) => {
    const sessions = { ...c.sessions };
    // The provider has now seen everything up to its reply, so the next message needs no catching up.
    if (t.session && !t.stale && !t.refused) sessions[t.provider] = { id: t.session, seen: c.messages.length };
    // Refused: the session keeps what was flagged, and resuming it would be refused again, so the next message starts
    // a new one, handed the conversation without the flagged exchange.
    if (t.refused) delete sessions[t.provider];
    return { turn: null, sessions };
  });
  // What was sent meanwhile goes now (also after Stop: stopping a reply is how to have them answered at once).
  const waiting = C().queued ?? [];
  if (waiting.length) { set({ queued: [] }); void start(waiting); }
  if (error && /log ?in|sign ?in|auth|credential|unauthori[sz]ed|401/i.test(error)) void verify(t.provider, true);
}

api.agent?.onEvent((turnId: string, e: any) => {
  const t = C().turn;
  if (!t || t.id !== turnId || !e) return;
  if (e.t === 'session') { if (t.session !== e.id) set({ turn: { ...t, session: e.id } }); return; }
  if (e.t === 'done') { finish(turnId, e.error); return; }
  if (e.t === 'asked') { settle(t.msg, e.id, e.ok ? 'once' : 'no'); return; }
  if (e.t === 'doing') { update(t.msg, (m) => ({ ...m, doing: e.text || undefined })); return; }
  if (e.t === 'retract') { update(t.msg, (m) => ({ ...m, items: m.items?.filter((i) => !(i.kind === 'text' && i.block.startsWith(e.prefix))) })); return; }
  if (e.t === 'flag') {
    const from = t.model ?? e.from;
    if (C().fallback?.to !== e.to) set({ fallback: { from: C().fallback?.from ?? from, to: e.to } });
    const [was, now] = [modelLabel(e.from || from), modelLabel(e.to)];
    note(t.msg, { kind: 'note', text: `Safeguards flagged this, so ${now} is answering instead of ${was}. The conversation stays on ${now} until you pick another model.` });
    return;
  }
  if (e.t === 'refused') {
    set({ turn: { ...t, refused: true } });
    const at = C().messages.findIndex((m) => m.id === t.msg);
    set((c) => ({ messages: c.messages.map((m, i) => (i === at || i === at - 1 ? { ...m, flagged: true } : m)) }));
    const who = /^API Error: (.+?)(?:'s| can['’]t)/.exec(e.text)?.[1];
    const kind = /Details: `\[(\w+)\]`/.exec(e.text)?.[1];
    const link = /https?:\/\/\S+[\w/]/.exec(e.text)?.[0];
    note(t.msg, { kind: 'note', fresh: true, text: `Safeguards flagged this, and ${who && who !== 'Claude' ? who : 'Claude'} can't answer it${kind ? ` (${kind.replace(/_/g, ' ')})` : ''}.`,
      detail: `Your next message starts Claude afresh, without this exchange. If it's refused again, start a new conversation.${link ? ` [Learn more](${link})` : ''}` });
    return;
  }
  if (e.t === 'ask' && !C().open) setOpen(true); // the turn waits on it, so it has to be seen
  update(t.msg, (m) => {
    const items = [...(m.items ?? [])];
    if (e.t === 'ask') items.push({ kind: 'ask', id: String(e.id), title: String(e.title), detail: e.detail, rule: e.rule, scope: e.scope });
    else if (e.t === 'tool') items.push({ kind: 'tool', name: String(e.name), detail: e.detail });
    else if (e.t === 'text') {
      const at = items.findIndex((i) => i.kind === 'text' && i.block === e.block);
      if (at < 0) items.push({ kind: 'text', text: e.text, block: e.block });
      else items[at] = { ...(items[at] as any), text: e.whole ? e.text : (items[at] as any).text + e.text };
    }
    return { ...m, items };
  });
});
(window as any).__chat = useChat; // for test/drive.mjs
