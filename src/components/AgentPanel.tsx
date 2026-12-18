import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { basename, tildify } from '../lib/api';
import { chosenOf, cycleEffort, cycleModel, effortName, groupsOf, Item, ModelGroup, modelName, modelsOf, Msg, toggleFast, variantChoices, newChat, openingWidth, PROVIDERS, ProviderId, providerName, send, setEdit, setGroup, setOpen, setProvider, setQuote, setWidth, Status, stop, useChat, verify, workDir } from '../lib/agent';
import { runInNewTab } from '../lib/ask';
import { openLink } from '../lib/links';
import { exitDelay, reducedMotion } from '../lib/motion';
import { focusPane } from '../lib/panes';
import { focusedId } from '../lib/store';
import { Icon } from './Icons';
import { tip } from './Tooltip';

// The AI sidebar (⌘R, or ⌃⌘I): a conversation with an agent along the right of the window, beside everything else. It
// opens like the navigator's drawer, from the other side, 35% of the editors' width until dragged to another width.

export function AgentPanel() {
  const visible = useChat((c) => c.open);
  const [mounted, setMounted] = useState(visible);
  const [open, setShown] = useState(visible);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (reducedMotion()) { setShown(true); return; }
      let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), exitDelay() + 120);
    return () => window.clearTimeout(t);
  }, [visible]);
  return mounted ? <Panel open={open} /> : null;
}

/** The panel's width: what was dragged to, but never more than most of the window. */
export function agentWidth(width: number | null) {
  const w = width ?? openingWidth();
  return Math.max(240, Math.min(w, Math.round(window.innerWidth * 0.7)));
}

function Panel({ open }: { open: boolean }) {
  const chat = useChat();
  const width = agentWidth(chat.width);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const stick = useRef(true);
  const status = chat.status[chat.provider];
  const model = modelName(chat.provider);
  void chat.models; // (re-renders when the model changes)
  const busy = !!chat.turn;

  // Opening it puts the keyboard in the box.
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    const go = () => input.current?.focus();
    window.addEventListener('agent:focus', go);
    return () => window.removeEventListener('agent:focus', go);
  }, []);

  // Stays scrolled to the newest words while they stream, unless scrolled up to read.
  useLayoutEffect(() => { const el = log.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [chat.messages]);
  const onScroll = () => { const el = log.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; };

  // The box grows with what is typed, up to a third of the panel.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, Math.max(80, window.innerHeight / 3))}px`;
  }, [draft, width]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => {
      const w = startW - (ev.clientX - startX);
      // Dragged well past its narrowest it closes, like the navigator.
      if (w < 140) { setOpen(false); return; }
      if (!useChat.getState().open) setOpen(true);
      setWidth(Math.max(240, Math.min(w, window.innerWidth * 0.7)));
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('is-resizing'); };
    document.body.classList.add('is-resizing');
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  const submit = async () => {
    if (busy || !draft.trim()) return;
    stick.current = true;
    if (await send(draft)) setDraft('');
  };
  const back = () => { const id = focusedId(); if (id) focusPane(id); };

  return (
    <div className={`agent-slot${open ? ' is-open' : ''}`} style={{ width: open ? width : 0 }}>
      <div className="agent-clip">
        <aside className={`agent-panel tint-${chat.provider}`} style={{ width }}>
          {/* The header and the conversation share a faint grid (its own layer, .agent-upper::before) that fades out
              before the box, so it never runs behind what you type. */}
          <div className="agent-upper">
          <div className="agent-head">
            <div className="agent-providers" role="tablist" aria-label="Agent">
              {PROVIDERS.map((p) => (
                <button key={p.id} role="tab" aria-selected={p.id === chat.provider} className={`agent-provider${p.id === chat.provider ? ' is-on' : ''}`}
                  {...tip(p.name)} onClick={() => { setProvider(p.id); input.current?.focus(); }}>
                  <Icon name={p.logo} size={15} />
                </button>
              ))}
            </div>
            <div className="agent-actions">
              <button className="top-btn" {...tip('New conversation', 'agent.new')} onClick={() => { newChat(); input.current?.focus(); }}><Icon name="plus" size={15} /></button>
              <button className="top-btn" {...tip('Hide the AI sidebar', 'agent.toggle')} onClick={() => { setOpen(false); back(); }}><Icon name="x" size={14} /></button>
            </div>
          </div>
          <div className="agent-log" ref={log} onScroll={onScroll} onClick={onLogClick}>
            {chat.messages.length === 0 && (
              <div className="agent-empty">
                <p>Ask {providerName(chat.provider)} anything.</p>
                <p className="agent-empty-hint">⌥↩ on selected text asks about it</p>
              </div>
            )}
            {chat.messages.map((m, i) => <Message key={m.id} m={m} showName={m.role === 'agent' && chat.messages[i - 2]?.provider !== m.provider} />)}
          </div>
          </div>
          {/* Everything you work with sits down here, by the box: the login note, the passage, the box, and under it the
              agent's settings, the way Claude Code's own panel in VS Code has them. */}
          <div className="agent-compose">
            <Notice provider={chat.provider} status={status} />
            {chat.quote && (
              <div className="agent-chip">
                <span className="agent-chip-text">{where(chat.quote.path, chat.quote.lines)}: {chat.quote.passage.replace(/\s+/g, ' ').slice(0, 80)}</span>
                <button className="agent-chip-x" {...tip('Leave this passage out')} onClick={() => setQuote(null)}><Icon name="x" size={11} /></button>
              </div>
            )}
            <div className={`agent-field${busy ? ' is-busy' : ''}`}>
              <textarea ref={input} className="agent-input" value={draft} rows={1} spellCheck={false}
                placeholder={busy ? `${providerName(chat.provider)} is working…` : chat.quote ? 'Ask about this passage…' : `Message ${providerName(chat.provider)}`}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); void submit(); }
                  else if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); cycleModel(1); }
                  else if (e.key === 'Escape') { e.preventDefault(); if (chat.quote) setQuote(null); else back(); }
                }} />
              <div className="agent-bar">
                <button className={`agent-edit${chat.edit ? ' is-on' : ''}`} aria-pressed={chat.edit}
                  {...tip(chat.edit ? 'The agent can change files (changes to an open file wait for you to accept them). Click for read only' : 'Read only. Click to let the agent change files')}
                  onClick={() => { setEdit(!chat.edit); input.current?.focus(); }}><Icon name="note" size={12} /><span className="agent-word">Edit</span></button>
                <ModelMenu provider={chat.provider} label={model} done={() => input.current?.focus()} />
                <Variants provider={chat.provider} done={() => input.current?.focus()} />
                {busy
                  ? <button className="agent-send is-stop" {...tip('Stop')} onClick={() => stop()}><Icon name="stop" size={12} /></button>
                  : <button className="agent-send" disabled={!draft.trim()} {...tip('Send (↩)')} onClick={() => void submit()}><Icon name="send" size={13} /></button>}
              </div>
            </div>
          </div>
        </aside>
      </div>
      {open && <div className="agent-resize" onMouseDown={startResize} />}
    </div>
  );
}

/** Links in a reply: files open in the editor, web addresses in the browser. */
function onLogClick(e: React.MouseEvent) {
  const a = (e.target as HTMLElement).closest?.('a');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  if (href) void openLink(href, workDir());
}

/** Only when the chosen agent cannot answer yet: how to log in to it (or install it). Logged in, nothing shows. */
function Notice({ provider, status }: { provider: ProviderId; status?: Status }) {
  if (!status || status.checking || (status.installed && status.signedIn !== false)) return null;
  const name = providerName(provider);
  if (!status.installed) {
    const runnable = !/^Install /.test(status.install);
    return (
      <div className="agent-notice">
        <span>{name} isn't installed.</span>
        {runnable ? <button onClick={() => runInNewTab(status.install)}>Install</button> : <span className="agent-notice-how">{status.install}</span>}
        <button onClick={() => void verify(provider, true)}>Check again</button>
      </div>
    );
  }
  return (
    <div className="agent-notice">
      <span>You can log in to {name} to use it here.</span>
      <button {...tip(status.login)} onClick={() => runInNewTab(status.login)}>Log in</button>
      <button onClick={() => void verify(provider, true)}>Check again</button>
    </div>
  );
}

function where(path: string, lines?: [number, number]) {
  const name = basename(path);
  return lines ? `${name}, ${lines[0] === lines[1] ? `line ${lines[0]}` : `lines ${lines[0]}–${lines[1]}`}` : name;
}

function Message({ m, showName }: { m: Msg; showName: boolean }) {
  if (m.role === 'user') {
    return (
      <div className="agent-msg is-user">
        {m.quote && (
          <div className="agent-quote" title={tildify(m.quote.path)}>
            <div className="agent-quote-from">{where(m.quote.path, m.quote.lines)}</div>
            <div className="agent-quote-text">{m.quote.passage.trim()}</div>
          </div>
        )}
        <div className="agent-user-text">{m.text}</div>
      </div>
    );
  }
  const items = m.items ?? [];
  return (
    <div className={`agent-msg is-agent tint-${m.provider}${m.pending ? ' is-pending' : ''}`}>
      {showName && <div className="agent-name">{providerName(m.provider)}</div>}
      {items.map((it, i) => <ItemView key={i} it={it} />)}
      {m.pending && !items.some((i) => i.kind === 'text') && <Thinking provider={m.provider} />}
      {m.error && <div className="agent-error">{m.error}</div>}
    </div>
  );
}

/** While an agent works and has said nothing yet: its logo breathing in its own colours, and a word with a shine
    running across it in the same colours. */
function Thinking({ provider }: { provider: ProviderId }) {
  const logo = PROVIDERS.find((p) => p.id === provider)?.logo ?? 'agent';
  return (
    <div className="agent-thinking" role="status" aria-label="Working">
      <span className="agent-thinking-logo"><Icon name={logo} size={13} /></span>
      <span className="agent-thinking-word">Thinking</span>
    </div>
  );
}

/** The model button opens a list above it of the chosen agent's models (one row per model: its efforts and fast
    mode are the buttons beside it); the chosen one has a tick. Typing narrows the list; a long list shows its first
    SHORT models and a row for the rest. Arrows move, Enter picks, Esc or a click elsewhere closes it. ⇧⇥ in
    the box still steps through the current agent's models without opening it. */
const SHORT = 20;
function ModelMenu({ provider, label, done }: { provider: ProviderId; label: string; done: () => void }) {
  const [open, setOpenMenu] = useState(false);
  const [hot, setHot] = useState(0);
  const [q, setQ] = useState('');
  const [all, setAll] = useState<ProviderId[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const chat = useChat();
  const order = [provider];
  const chosenKey = (p: ProviderId) => chosenOf(p).group.key;
  const chosen = (p: ProviderId, m: ModelGroup) => p === provider && m.key === chosenKey(p);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = order.map((id) => {
    const status = chat.status[id];
    const every = groupsOf(id, status?.models ?? modelsOf(id));
    const name = PROVIDERS.find((p) => p.id === id)!.name.toLowerCase();
    const hits = words.length ? every.filter((m) => words.every((w) => `${m.name} ${m.variants.map((v) => v.id).join(' ')} ${name}`.toLowerCase().includes(w))) : every;
    const cut = !words.length && !all.includes(id) && hits.length > SHORT;
    const shown = cut ? hits.filter((m, i) => i < SHORT || chosen(id, m)) : hits;
    return { id, status, models: shown, more: cut ? hits.length - shown.length : 0 };
  }).filter((g) => !words.length || g.models.length);
  const rows = groups.flatMap((g) => (g.status && !g.status.installed ? [] : g.models.map((m) => ({ provider: g.id, model: m }))));
  const at = Math.max(0, rows.findIndex((r) => chosen(r.provider, r.model)));
  useEffect(() => {
    if (!open) return;
    void verify(provider);
    setHot(at); setQ(''); setAll([]);
    find.current?.focus();
    list.current?.querySelector('.agent-menu-row.is-on')?.scrollIntoView({ block: 'nearest' });
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpenMenu(false); };
    window.addEventListener('mousedown', away, true);
    return () => window.removeEventListener('mousedown', away, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector('.agent-menu-row.is-hot')?.scrollIntoView({ block: 'nearest' }); }, [hot]);
  useEffect(() => { if (q) setHot(0); }, [q]);
  const pick = (r: { provider: ProviderId; model: ModelGroup }) => { setGroup(r.model, r.provider); setOpenMenu(false); done(); };
  let n = -1;
  return (
    <div className="agent-model-wrap" ref={box}>
      <button className={`agent-model${open ? ' is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open}
        {...(open ? {} : tip(`${label}: ${providerName(provider)} model (⇧⇥ for the next)`))}
        onClick={() => { if (open) { setOpenMenu(false); done(); } else setOpenMenu(true); }}>
        <span className="agent-model-name">{label}</span><Icon name="chevron" size={10} />
      </button>
      {open && (
        <div className="agent-menu" role="listbox" tabIndex={-1} ref={list} aria-label="Models"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const d = e.key === 'ArrowDown' ? 1 : -1; setHot((h) => (h + d + rows.length) % rows.length); }
            else if (e.key === 'Enter') { e.preventDefault(); if (rows[hot]) pick(rows[hot]); }
            else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); setOpenMenu(false); done(); }
          }}>
          <input ref={find} className="agent-menu-find" value={q} placeholder="Find a model" spellCheck={false} aria-label="Find a model"
            onChange={(e) => setQ(e.currentTarget.value)} />
          {words.length > 0 && rows.length === 0 && <div className="agent-menu-none">No model matches</div>}
          {groups.map((g) => {
            const p = PROVIDERS.find((x) => x.id === g.id)!;
            const missing = g.status && !g.status.installed;
            return (
              <div key={g.id} className={`agent-menu-group tint-${g.id}`} role="group" aria-label={p.name}>
                <div className="agent-menu-head"><Icon name={p.logo} size={11} />{p.name}{g.status?.checking && !g.status.models ? <span className="agent-menu-note">checking…</span> : missing ? <span className="agent-menu-note">not installed</span> : null}</div>
                {!missing && g.models.map((m) => {
                  const i = ++n;
                  const on = chosen(g.id, m);
                  return (
                    <button key={m.key || 'default'} role="option" aria-selected={on} tabIndex={-1}
                      className={`agent-menu-row${i === hot ? ' is-hot' : ''}${on ? ' is-on' : ''}`}
                      onMouseEnter={() => setHot(i)} onClick={() => pick({ provider: g.id, model: m })}>
                      <span className="agent-menu-name">{m.name}</span>
                      {on && <Icon name="check" size={12} />}
                    </button>
                  );
                })}
                {g.more > 0 && <button className="agent-menu-more" tabIndex={-1} onClick={() => { setAll((a) => [...a, g.id]); find.current?.focus(); }}>Show all {g.models.length + g.more}</button>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Beside the model, when it comes in several efforts or speeds: a button that steps through its efforts
    (right-click goes back) and a Fast button. Each switches to the model id the agent lists for that variant. */
function Variants({ provider, done }: { provider: ProviderId; done: () => void }) {
  useChat((c) => `${c.models?.[provider]}|${c.tune?.[provider]?.effort}|${c.tune?.[provider]?.fast}|${c.status[provider]?.models?.length}`);
  const v = variantChoices(provider);
  return (
    <>
      {v.efforts.length > 1 && (
        <button className="agent-effort" {...tip(`Effort: ${effortName(v.effort)} (of ${v.efforts.map(effortName).join(', ')}). Click for the next, right-click for the one before`)}
          onClick={() => { cycleEffort(1); done(); }} onContextMenu={(e) => { e.preventDefault(); cycleEffort(-1); done(); }}>
          <span className="agent-effort-bars" data-level={Math.max(0, v.efforts.indexOf(v.effort))} data-of={v.efforts.length}>
            {v.efforts.map((e, i) => <i key={e || 'std'} className={i <= v.efforts.indexOf(v.effort) ? 'is-on' : ''} />)}
          </span>
          <span className="agent-word">{effortName(v.effort)}</span>
        </button>
      )}
      {v.canFast && (
        <button className={`agent-fast${v.fast ? ' is-on' : ''}`} aria-pressed={v.fast} {...tip(v.fast ? 'Fast is on. Click for standard speed' : 'Click for the fast version')}
          onClick={() => { toggleFast(); done(); }}><Icon name="bolt" size={11} /><span className="agent-word">Fast</span></button>
      )}
    </>
  );
}

function ItemView({ it }: { it: Item }) {
  if (it.kind === 'tool') {
    return <div className="agent-tool"><span className="agent-tool-name">{it.name}</span>{it.detail && <span className="agent-tool-detail">{tildify(it.detail)}</span>}</div>;
  }
  return <Markdown text={it.text} />;
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, async: false }) as string), [text]);
  return <div className="agent-md" dangerouslySetInnerHTML={{ __html: html }} />;
}
