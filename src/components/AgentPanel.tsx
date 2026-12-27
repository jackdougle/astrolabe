import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, basename, tildify } from '../lib/api';
import { answer, Ask, chosenOf, fallbackOf, modelLabel, Note, cycleEffort, cycleModel, deleteMessage, effortName, groupsOf, Item, ModelGroup, modelName, modelsOf, messageText, resend, shortModelName, Msg, toggleFast, toggleThinking, variantChoices, newChat, openingWidth, PROVIDERS, ProviderId, providerName, send, setAll, setEdit, setGroup, setOpen, setProvider, setQuote, setWidth, Status, stop, useChat, verify, workDir, unqueue } from '../lib/agent';
import { runInNewTab } from '../lib/ask';
import { openLink } from '../lib/links';
import { exitDelay, reducedMotion } from '../lib/motion';
import { focusPane } from '../lib/panes';
import { imagePaste } from '../lib/agentImages';
import { localImageAddress } from '../lib/richImages';
import { focusedId, useStore } from '../lib/store';
import { Icon, PixelIcon } from './Icons';
import { tip } from './Tooltip';
import { glideCaret } from '../lib/textCaret';
import { LineBoxView } from './LineBox';
import type { LineBox } from '../lib/lineBox';
import { promptWalk, savedDraft, saveDraft } from '../lib/prompts';
import { continueList, listLines, nest, tidy } from '../lib/boxLists';
import { fileIconName } from '../lib/fileIcons';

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
  const input = useRef<HTMLDivElement>(null);
  const box = useRef<LineBox | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(savedDraft);
  const [walk] = useState(promptWalk);
  const write = (text: string) => { setDraft(text); saveDraft(text); };
  // The sidebar closing (or the window reloading) while an earlier prompt is in the box: the draft it took over from is kept.
  useEffect(() => { window.addEventListener('beforeunload', walk.end); return () => { window.removeEventListener('beforeunload', walk.end); walk.end(); }; }, [walk]);
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(0);
  const generation = useRef(0);
  const attach = async (files: File[]) => {
    const current = generation.current;
    setSaving((n) => n + 1);
    try {
      const paths: string[] = [];
      for (const file of files) {
        const type = /^image\/(png|jpeg|webp|gif)$/.exec(file.type)?.[1];
        if (!type) throw new Error('Use a PNG, JPEG, WebP or GIF image');
        const result = await api.fs.savePasted('image.' + type, new Uint8Array(await file.arrayBuffer()));
        if (!result.path) throw new Error(result.error ?? 'Could not save image');
        paths.push(result.path);
      }
      if (generation.current === current) setImages((prev) => [...prev, ...paths]);
    } catch (err) {
      useStore.getState().showToast(String((err as Error).message));
    } finally { setSaving((n) => n - 1); }
  };
  useEffect(() => {
    const reset = () => { generation.current++; setImages([]); };
    window.addEventListener('agent:new', reset);
    return () => window.removeEventListener('agent:new', reset);
  }, []);
  const stick = useRef(true);
  const status = chat.status[chat.provider];
  const model = modelName(chat.provider);
  const stand = fallbackOf(chat.provider);
  void chat.fallback; // (re-renders when a safeguard moves it to another model)
  void chat.models; // (re-renders when the model changes)
  const busy = !!chat.turn;

  // The box's caret glides like the editors' (drawn over the browser's own).
  useEffect(() => { const b = box.current; const host = b?.el.parentElement; return b && host ? glideCaret(b, host) : undefined; }, []);

  // Opening it puts the keyboard in the box.
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    const go = () => input.current?.focus();
    window.addEventListener('agent:focus', go);
    return () => window.removeEventListener('agent:focus', go);
  }, []);

  // Stays scrolled to the newest words while they stream, unless scrolled up to read or changing a sent message.
  useLayoutEffect(() => { const el = log.current; if (el && stick.current && !el.querySelector('.agent-edit-input')) el.scrollTop = el.scrollHeight; }, [chat.messages, chat.queued, chat.quote]);
  // The header floats over the top of the conversation: once text runs under it, each of its buttons shows its square.
  const onScroll = () => {
    const el = log.current; if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.closest('.agent-panel')?.classList.toggle('is-under', el.scrollTop > 2);
  };

  // (The box grows with what is typed, up to a third of the window: max-height in styles.css.)

  /** ↑ from the box's first row puts the prompt before this one in it, ↓ from its last row the one after, ending at what
   *  was being written. Its caret goes to the end, and until that text is touched the arrows step on from there. */
  const recall = (by: -1 | 1) => {
    const b = box.current;
    if (!b) return false;
    const [at, end] = b.selection();
    if (at !== end || !((at === b.value.length && walk.untouched(b.value)) || b.onEdgeRow(by))) return false;
    const text = walk.step(by, b.value);
    if (text == null) return false;
    write(text); // (the box puts the caret at its end)
    return true;
  };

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

  const ready = !saving && (!!draft.trim() || images.length > 0);
  const submit = async () => {
    if (!ready) return;
    stick.current = true;
    walk.end();
    if (await send(tidy(draft), chat.quote, images.length ? images : undefined)) {
      write('');
      setImages((current) => current.filter((path) => !images.includes(path)));
    }
  };
  const back = () => { const id = focusedId(); if (id) focusPane(id); };

  return (
    <div className={`agent-slot${open ? ' is-open' : ''}`} style={{ width: open ? width : 0 }}>
      <div className="agent-clip">
        <aside className={`agent-panel tint-${chat.provider}`} style={{ width }}
          onDrop={(e) => {
            const files = [...e.dataTransfer.files];
            if (!files.length) return;
            e.stopPropagation(); e.preventDefault();
            void attach(files);
            input.current?.focus();
          }}>
          {/* The header and the conversation share a faint grid (its own layer, .agent-upper::before) that fades out
              before the box, so it never runs behind what you type. */}
          <div className="agent-upper">
          <div className="agent-head">
            <div className="agent-providers" role="tablist" aria-label="Agent">
              {PROVIDERS.map((p) => (
                <button key={p.id} role="tab" aria-selected={p.id === chat.provider} className={`agent-provider agent-square${p.id === chat.provider ? ' is-on' : ''}`}
                  {...tip(p.name)} onClick={() => { setProvider(p.id); input.current?.focus(); }}>
                  <Icon name={p.logo} size={15} />
                </button>
              ))}
            </div>
            <div className="agent-actions">
              <button className="top-btn agent-square" {...tip('New conversation', 'agent.new')} onClick={() => { newChat(); input.current?.focus(); }}><Icon name="plus" size={15} /></button>
              <button className="top-btn agent-square" {...tip('Hide sidebar', 'agent.toggle')} onClick={() => { setOpen(false); back(); }}><Icon name="x" size={14} /></button>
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
            {/* Sent while the reply above is written: they go, together, when it ends. */}
            {chat.queued?.map((m) => (
              <div key={m.id} className="agent-msg is-user is-queued">
                <Pictures paths={m.images} />
                <UserText text={m.text ?? ''} onClick={() => {}} />
                <div className="agent-queued"><span>Queued</span><button {...tip('Unsend')} aria-label="Unsend" onClick={() => unqueue(m.id)}><Icon name="x" size={11} /></button></div>
              </div>
            ))}
          </div>
          </div>
          {/* Everything you work with sits down here, by the box: the login note, the passage, the box, and under it the
              agent's settings, the way Claude Code's own panel in VS Code has them. */}
          <div className="agent-compose">
            <Notice provider={chat.provider} status={status} />
            <Pictures paths={images} remove={(path) => setImages((prev) => prev.filter((p) => p !== path))} />
            {chat.quote && (
              <div className="agent-chip">
                <span className="agent-chip-text">{where(chat.quote.path, chat.quote.lines)}: {chat.quote.passage.trim()}</span>
                <button className="agent-chip-x" {...tip('Remove')} onClick={() => setQuote(null)}><Icon name="x" size={11} /></button>
              </div>
            )}
            {/* While an agent works, the box speaks for that agent (its name, its colours on the ring and the stop
                button), even after another agent's logo is picked. */}
            <div className={`agent-field${chat.turn ? ` is-busy tint-${chat.turn.provider}` : ''}`}>
              <LineBoxView elRef={input} control={box} className="agent-input" value={draft}
                placeholder={chat.turn ? `Queue a message for ${providerName(chat.turn.provider)}` : chat.quote ? 'Ask about this passage…' : `Message ${providerName(chat.provider)}`}
                onChange={(text) => { write(text); walk.typed(text, draft); }}
                onPaste={(e) => {
                  const files = imagePaste(e.clipboardData);
                  if (!files.length) return;
                  e.preventDefault();
                  void attach(files);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); void submit(); }
                  else if (listKey(e, box.current)) { /* a list item nested, brought out or continued */ }
                  else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                    if (recall(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
                  } else if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); cycleModel(1); }
                  else if (e.key === 'Escape') { e.preventDefault(); if (chat.quote) setQuote(null); else back(); }
                }} />
              <div className="agent-bar">
                <button className={`agent-edit${chat.edit ? ' is-on' : ''}`} aria-pressed={chat.edit}
                  {...tip(chat.edit ? 'Can edit files' : 'Read only')}
                  onClick={() => { setEdit(!chat.edit); input.current?.focus(); }}><Icon name="note" size={12} /><span className="agent-word">Edit</span></button>
                {chat.provider === 'claude' && <button className={`agent-toggle agent-all${chat.all ? ' is-on' : ''}`} aria-pressed={!!chat.all}
                  {...tip(chat.all ? 'Does everything without asking' : 'Asks first')} aria-label="Accept all"
                  onClick={() => { setAll(!chat.all); input.current?.focus(); }}><Icon name="check" size={12} /><span className="agent-word">Accept all</span></button>}
                <ModelMenu provider={chat.provider} label={stand ? modelLabel(stand) : model} done={() => input.current?.focus()}
                  note={stand ? `Safeguards flagged this conversation, so it's on ${modelLabel(stand)}. Pick a model to go back.` : undefined} />
                <Variants provider={chat.provider} done={() => input.current?.focus()} />
                {busy && !ready
                  ? <button className="agent-send is-stop" {...tip('Stop')} onClick={() => stop()}><Icon name="stop" size={12} /></button>
                  : <button className="agent-send" disabled={!ready} {...tip(busy ? 'Queue (↩)' : 'Send (↩)')} onClick={() => void submit()}><Icon name="send" size={13} /></button>}
              </div>
            </div>
          </div>
        </aside>
      </div>
      {open && <div className="agent-resize" onMouseDown={startResize} />}
    </div>
  );
}

/** ⇥, ⇧⇥ and ⇧↩ on a list item in one of the sidebar's boxes (boxLists.ts). True when it was one. */
function listKey(e: React.KeyboardEvent, box: LineBox | null) {
  if (e.altKey || e.metaKey || e.ctrlKey || !box) return false;
  const [start, end] = box.selection();
  const edit = e.key === 'Tab' ? nest(box.value, start, end, e.shiftKey ? -1 : 1)
    : e.key === 'Enter' && e.shiftKey && start === end ? continueList(box.value, start) : null;
  if (!edit) return false;
  e.preventDefault();
  box.edit(edit.text, edit.start, edit.end);
  return true;
}

/** What you wrote, as you wrote it; a list's items hang from their markers, a level in for each level of the list. */
function UserText({ text, onClick }: { text: string; onClick: () => void }) {
  const lines = listLines(text);
  return (
    <div className="agent-user-text" onClick={onClick}>
      {lines ? lines.map((l, i) => (typeof l === 'string'
        ? <div key={i}>{l || '\u200b'}</div>
        : <div key={i} className="agent-li" style={{ '--depth': l.depth } as React.CSSProperties}><span className="agent-li-mark">{l.mark}</span><span className="agent-li-text">{l.text}</span></div>))
        : text}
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

function Pictures({ paths, remove }: { paths?: string[]; remove?: (path: string) => void }) {
  if (!paths?.length) return null;
  return (
    <div className="agent-pictures">
      {paths.map((path, i) => (
        <div key={path}>
          <img src={localImageAddress(path)} alt={`Image ${i + 1}`} width={64} height={52} />
          {remove && <button className="agent-chip-x" aria-label="Remove image"
            onClick={() => remove(path)}><Icon name="x" size={12} /></button>}
        </div>
      ))}
    </div>
  );
}

function Message({ m, showName }: { m: Msg; showName: boolean }) {
  const [editing, setEditing] = useState(false);
  if (m.role === 'user') {
    if (editing) return <EditMessage m={m} done={() => setEditing(false)} />;
    return (
      <div className="agent-msg is-user">
        {m.quote && (
          <div className="agent-quote" title={tildify(m.quote.path)}>
            <div className="agent-quote-from">{where(m.quote.path, m.quote.lines)}</div>
            <div className="agent-quote-text">{m.quote.passage.trim()}</div>
          </div>
        )}
        <Pictures paths={m.images} />
        {/* A click opens it for changing (dragging over it still selects its words). */}
        <UserText text={m.text ?? ''} onClick={() => { if (window.getSelection()?.isCollapsed !== false) setEditing(true); }} />
        <MessageActions m={m} edit={() => setEditing(true)} />
      </div>
    );
  }
  const items = m.items ?? [];
  return (
    <div className={`agent-msg is-agent tint-${m.provider}${m.pending ? ' is-pending' : ''}`}>
      {showName && <div className="agent-name">{providerName(m.provider)}</div>}
      {items.map((it, i) => <ItemView key={i} it={it} live={!!m.pending} provider={m.provider} />)}
      {m.pending && !items.some((i) => i.kind === 'ask' && !i.answer) && (m.doing || !items.some((i) => i.kind === 'text'))
        && <Thinking provider={m.provider} id={m.id} doing={m.doing} />}
      {m.error && <div className="agent-error">{m.error}</div>}
      {m.stopped && <div className="agent-stopped">Response was stopped</div>}
      {!m.pending && <MessageActions m={m} />}
    </div>
  );
}

/** Under a message, shown while the pointer is over it: copy its words, edit it (yours only) and delete it. */
function MessageActions({ m, edit }: { m: Msg; edit?: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = messageText(m);
  return (
    <div className="agent-acts">
      {text && (
        <button className="agent-act" {...tip(copied ? 'Copied' : 'Copy')} onClick={() => {
          api.clipboard.write(text); setCopied(true); window.setTimeout(() => setCopied(false), 1200);
        }}><Icon name={copied ? 'check' : 'copy'} size={12} /></button>
      )}
      {edit && <button className="agent-act" {...tip('Edit')} onClick={edit}><Icon name="pencil" size={12} /></button>}
      <button className="agent-act" {...tip('Delete')} onClick={() => deleteMessage(m.id)}><Icon name="trash" size={12} /></button>
    </div>
  );
}

/** One of your messages being changed in place: ↩ sends it again (everything after it goes, a reply being written
 *  too), ⇧↩ breaks the line, Esc leaves it as it was, and so does clicking elsewhere before changing anything. */
function EditMessage({ m, done }: { m: Msg; done: () => void }) {
  const [text, setText] = useState(m.text ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<LineBox | null>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []); // (the caret goes to the end)
  const leave = () => { done(); window.dispatchEvent(new Event('agent:focus')); };
  const go = async () => { if (text.trim() && await resend(m.id, tidy(text))) window.dispatchEvent(new Event('agent:focus')); };
  return (
    <div className="agent-msg is-user is-editing">
      {m.quote && <div className="agent-quote"><div className="agent-quote-from">{where(m.quote.path, m.quote.lines)}</div></div>}
      <Pictures paths={m.images} />
      <LineBoxView elRef={ref} control={box} className="agent-edit-input" value={text} onChange={setText}
        onBlur={(e) => {
          const el = e.currentTarget;
          if (text === (m.text ?? '') && document.activeElement !== el && !el.parentElement?.contains(e.relatedTarget)) done();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); void go(); }
          else if (listKey(e, box.current)) { /* a list item nested, brought out or continued */ }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); }
        }} />
      <div className="agent-edit-bar">
        <button className="agent-edit-btn" onClick={leave}>Cancel</button>
        <button className="agent-edit-btn is-send" disabled={!text.trim()} onClick={() => void go()}>Send</button>
      </div>
    </div>
  );
}

/** Faces the working word's letters step through: all bundled, so every swap draws at once with no load. */
const MORPH_FACES = [
  { family: '"Instrument Sans Variable"', style: 'normal', weight: 600 },
  { family: '"Literata Variable"', style: 'italic', weight: 500 },
  { family: '"Commit Mono"', style: 'normal', weight: 700 },
  { family: '"IBM Plex Mono"', style: 'italic', weight: 500 },
  { family: '"Literata Variable"', style: 'normal', weight: 800 },
  { family: '"Cutive Mono"', style: 'normal', weight: 400 },
  { family: '"Atkinson Hyperlegible Next Variable"', style: 'normal', weight: 800 },
];
const MORPH_TICK = 170; // ms between steps of the wave
const MORPH_HOLD = 4; // steps a letter keeps its face

/** A word whose letters keep changing font: a wave runs left to right, each letter takes a new face as it passes
 *  (never the face its neighbour has), flashes the agent's colour and settles. Each letter's box eases to the width
 *  of its new face, so the word never jumps. Still, in the interface sans, when motion is reduced. */
function MorphWord({ text }: { text: string }) {
  const [tick, setTick] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  const [widths, setWidths] = useState<number[][] | null>(null);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = window.setInterval(() => setTick((n) => n + 1), MORPH_TICK);
    return () => window.clearInterval(t);
  }, []);
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const el = ref.current; if (!el || !live) return;
      const cs = getComputedStyle(el); const ctx = document.createElement('canvas').getContext('2d'); if (!ctx) return;
      setWidths([...text].map((ch) => MORPH_FACES.map((f) => {
        ctx.font = `${f.style} ${f.weight} ${cs.fontSize} ${f.family}`;
        return ctx.measureText(ch).width;
      })));
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => { live = false; };
  }, [text]);
  const letters = [...text];
  return (
    <span className="agent-thinking-word" ref={ref} aria-label={text}>
      {letters.map((ch, i) => {
        // (Until the new word's letters are measured, after it changes, they show plain.)
        if (!widths || widths.length !== letters.length || reducedMotion()) return <span key={i} className="agent-morph-ch">{ch}</span>;
        const step = Math.floor(Math.max(0, tick - i) / MORPH_HOLD);
        const face = (step * 3 + i * 5) % MORPH_FACES.length;
        const f = MORPH_FACES[face];
        return (
          <span key={i} className="agent-morph-box" style={{ width: widths[i][face] }} aria-hidden>
            <span key={step} className="agent-morph-ch" style={{ fontFamily: f.family, fontStyle: f.style, fontWeight: f.weight }}>{ch}</span>
          </span>
        );
      })}
    </span>
  );
}

/** What the working line says: one of these, picked for each turn (by its reply's id, so it stays put for the whole
    turn, even if the sidebar is closed and opened again). */
const WORKING_WORDS = ['thinking', 'slopping', 'scheming', 'uplifting', 'tokenmaxxing', 'cooking', 'yapping', 'vibing', 'fooming', 'mesa-optimizing', 'paperclipping', 'acausing',
  'goodharting', 'reward-hacking', 'sandbagging', 'wireheading', 'galaxy-braining', 'shoggothing', 'basilisking', 'sharp-left-turning', 'grokking',
  'yak-shaving', 'hallucinating', 'overfitting', 'glazing', 'confabulating', 'doomscrolling'];
function workingWord(id: string) {
  let h = 0;
  for (const ch of id) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return WORKING_WORDS[Math.abs(h) % WORKING_WORDS.length];
}

/** While an agent works, before its reply or while it thinks: its logo beating like a heart in its own colour and the
    turn's word changing font letter by letter, and under them, greyed, the newest sentence of its thinking (each new
    one fades in over the last) with dots that keep going while it does. */
function Thinking({ provider, id, doing }: { provider: ProviderId; id: string; doing?: string }) {
  const logo = PROVIDERS.find((p) => p.id === provider)?.logo ?? 'agent';
  const word = workingWord(id);
  return (
    <div className="agent-working" role="status" aria-live="polite">
      <div className="agent-thinking" aria-label="Working">
        <span className="agent-thinking-logo"><Icon name={logo} size={13} /></span>
        <MorphWord text={word} />
      </div>
      {doing && <DoingLine key={doing} text={doing.replace(/[.…]+$/, '')} />}
    </div>
  );
}

/** The model button opens a list above it of the chosen agent's models (one row per model: its efforts and fast
    mode are the buttons beside it); the chosen one has a tick. Typing narrows the list; a long list shows its first
    SHORT models and a row for the rest. Arrows move, Enter picks, Esc or a click elsewhere closes it. ⇧⇥ in
    the box still steps through the current agent's models without opening it. */
const SHORT = 20;
function ModelMenu({ provider, label, done, note }: { provider: ProviderId; label: string; done: () => void; note?: string }) {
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
    // Kept from scrolling anything outside the menu: focus() and scrollIntoView() would also scroll the sidebar's
    // clipping box sideways to show a menu reaching past its edge, which slid the whole sidebar along.
    find.current?.focus({ preventScroll: true });
    fit(list.current);
    reveal(list.current?.querySelector('.agent-menu-row.is-on'));
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpenMenu(false); };
    window.addEventListener('mousedown', away, true);
    return () => window.removeEventListener('mousedown', away, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reveal(list.current?.querySelector('.agent-menu-row.is-hot')); }, [hot]);
  useEffect(() => { if (q) setHot(0); }, [q]);
  const pick = (r: { provider: ProviderId; model: ModelGroup }) => { setGroup(r.model, r.provider); setOpenMenu(false); done(); };
  let n = -1;
  return (
    <div className="agent-model-wrap" ref={box}>
      <button className={`agent-model${open ? ' is-open' : ''}${note ? ' is-fallback' : ''}`} aria-haspopup="listbox" aria-expanded={open}
        {...(open ? {} : tip(note ?? `Model (⇧⇥ next)`))}
        onClick={() => { if (open) { setOpenMenu(false); done(); } else setOpenMenu(true); }}>
        <span className="agent-model-name">{shortModelName(label)}</span><Icon name="chevron" size={10} />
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

/** Beside the model, when it comes in several efforts, speeds or with and without thinking: a button that steps
    through its efforts (right-click goes back), a Fast button and a Thinking button. Each switches to the model id the agent lists for that variant. */
function Variants({ provider, done }: { provider: ProviderId; done: () => void }) {
  useChat((c) => `${c.models?.[provider]}|${c.tune?.[provider]?.effort}|${c.tune?.[provider]?.fast}|${c.status[provider]?.models?.length}`);
  const v = variantChoices(provider);
  return (
    <>
      {v.efforts.length > 1 && (
        <button className="agent-effort" {...tip(`Effort: ${effortName(v.effort)}`)}
          onClick={() => { cycleEffort(1); done(); }} onContextMenu={(e) => { e.preventDefault(); cycleEffort(-1); done(); }}>
          <span className="agent-effort-bars" data-level={Math.max(0, v.efforts.indexOf(v.effort))} data-of={v.efforts.length}>
            {v.efforts.map((e, i) => <i key={e || 'std'} className={i <= v.efforts.indexOf(v.effort) ? 'is-on' : ''} />)}
          </span>
          <span className="agent-word">{effortName(v.effort)}</span>
        </button>
      )}
      {v.canFast && (
        <button className={`agent-fast${v.fast ? ' is-on' : ''}`} aria-pressed={v.fast} {...tip(v.fast ? 'Fast on' : 'Fast off')}
          onClick={() => { toggleFast(); done(); }}><Icon name="bolt" size={13} /><span className="agent-word">Fast</span></button>
      )}
      {v.canThink && (
        <button className={`agent-fast agent-think${v.thinking ? ' is-on' : ''}`} aria-pressed={v.thinking} {...tip(v.thinking ? 'Thinking on' : 'Thinking off')}
          onClick={() => { toggleThinking(); done(); }}><Icon name="brain" size={12} /><span className="agent-word">Thinking</span></button>
      )}
    </>
  );
}

// Tools that work on one file (their detail is its path), that run a shell command, and that hand work to a subagent.
const FILE_TOOLS = /^(read|edit|multiedit|write|create|delete|notebookedit|view_file|replace_file_content|write_to_file|edit_file|read_file|delete_file|readtoolcall|edittoolcall)$/i;
const SHELL_TOOLS = /^(bash|shell|run_command|run_terminal_cmd|terminal|exec|command)$/i;
const SEARCH_TOOLS = /^(web_?search|search_?web|google_?web_?search|websearchtoolcall)$/i;
const SUBAGENT_TOOLS = /^(task|agent|subagent|spawn_?agent|delegate|browser_subagent)$/i;

/** A tool step: a greyed mark for what it worked on (the file's language, or the shell for a command), its name and
 *  what it was used on. A subagent shows only the agent's logo and what it was asked to do. */
function ToolView({ it, provider }: { it: Extract<Item, { kind: 'tool' }>; provider: ProviderId }) {
  const sub = SUBAGENT_TOOLS.test(it.name);
  const mark = sub ? PROVIDERS.find((p) => p.id === provider)?.logo ?? 'agent'
    : SHELL_TOOLS.test(it.name) ? 'langShell'
    : SEARCH_TOOLS.test(it.name) ? 'pixelSearch'
    : FILE_TOOLS.test(it.name) && it.detail ? fileIconName(it.detail)
    : null;
  return (
    <div className={`agent-tool${sub ? ' is-sub' : ''}`}>
      <span className="agent-tool-mark">{mark && <PixelIcon name={mark} size={12} />}</span>
      {!sub && <span className="agent-tool-name">{it.name}</span>}
      {it.detail && <span className="agent-tool-detail">{FILE_TOOLS.test(it.name) ? tildify(it.detail) : it.detail}</span>}
    </div>
  );
}

/** The newest sentence of the agent's thinking, in grey italics, with a slow wave running through it letter by letter
 *  (dots included) for as long as it thinks: the letter at the crest is bold in the text's colour, the ones either side
 *  semibold and greyer. Letters thicken by an outline, not a heavier weight, so the line never shifts. The wave moves
 *  one letter every STEP ms and rests a moment between passes, so a longer line takes longer to cross. */
const STEP = 85;
function DoingLine({ text }: { text: string }) {
  const letters = [...text];
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cs = getComputedStyle(el);
    const faint = cs.color;
    const ink = cs.getPropertyValue('--text').trim() || faint;
    const mid = `color-mix(in srgb, ${ink} 45%, ${faint})`;
    const waves = [...el.querySelectorAll<HTMLElement>('.agent-wave')];
    const duration = (waves.length + 4) * STEP + 700;
    const at = (steps: number) => (steps * STEP) / duration;
    const frames: Keyframe[] = [
      { offset: 0, color: faint, webkitTextStrokeWidth: '0px' },
      { offset: at(1), color: mid, webkitTextStrokeWidth: '0.28px' },
      { offset: at(2), color: ink, webkitTextStrokeWidth: '0.6px' },
      { offset: at(3), color: mid, webkitTextStrokeWidth: '0.28px' },
      { offset: at(4), color: faint, webkitTextStrokeWidth: '0px' },
      { offset: 1, color: faint, webkitTextStrokeWidth: '0px' },
    ] as Keyframe[];
    const runs = waves.map((w, i) => w.animate(frames, { duration, delay: i * STEP, iterations: Infinity, easing: 'linear' }));
    return () => runs.forEach((r) => r.cancel());
  }, [text]);
  return (
    <div className="agent-doing" ref={line}>
      <span className="agent-doing-text" aria-label={text}>{letters.map((c, i) => <span key={i} className="agent-wave">{c}</span>)}</span>
      <span className="agent-dots" aria-hidden>{[0, 1, 2].map((i) => <i key={i} className="agent-wave">.</i>)}</span>
    </div>
  );
}

/** A question the agent is waiting on, with exactly what it wants to do. Once allowed it goes (the step it was for is
 *  already listed above it); a no stays, as one line. */
function AskView({ it }: { it: Ask }) {
  if (it.answer === 'no') return <div className="agent-tool is-no"><span className="agent-tool-mark"><PixelIcon name="x" size={11} /></span><span className="agent-tool-name">Not allowed</span><span className="agent-tool-detail">{it.title}</span></div>;
  if (it.answer) return null;
  return (
    <div className="agent-ask" role="group" aria-label={it.title}>
      <div className="agent-ask-title">{it.title}</div>
      {it.detail && <div className="agent-ask-detail">{it.detail}</div>}
      <div className="agent-edit-bar">
        <button className="agent-edit-btn" onClick={() => answer(it, 'no')}>No</button>
        {it.rule && <button className="agent-edit-btn" {...tip(it.scope && it.scope.length < 160 ? it.scope : 'Do not ask again in this conversation')} aria-label="Allow for this chat" onClick={() => answer(it, 'chat')}>Allow for this chat</button>}
        <button className="agent-edit-btn is-send" onClick={() => answer(it, 'once')}>Allow</button>
      </div>
    </div>
  );
}

/** What happened to the reply: a safeguard flagged it. Says which model answered, or that none could and what the
 *  next message does, with a way to start again. */
function NoteView({ it }: { it: Note }) {
  return (
    <div className="agent-note" role="note">
      <span className="agent-note-mark"><Icon name="flag" size={12} /></span>
      <div>
        <div>{it.text}</div>
        {it.detail && <div className="agent-note-detail"><Markdown text={it.detail} /></div>}
        {it.fresh && <button className="agent-edit-btn agent-note-go" onClick={() => newChat()}>New conversation</button>}
      </div>
    </div>
  );
}

function ItemView({ it, live, provider }: { it: Item; live: boolean; provider: ProviderId }) {
  if (it.kind === 'ask') return <AskView it={it} />;
  if (it.kind === 'note') return <NoteView it={it} />;
  if (it.kind === 'tool') return <ToolView it={it} provider={provider} />;
  return <Markdown text={it.text} live={live} />;
}

const CHAR_STEP = 3; // ms between one character's fade and the next's
const CHAR_FADE = 140; // ms one character takes to come in (.agent-w in styles.css)
const CHAR_LAG = 160; // the most the characters may fall behind the text that has arrived

/** A reply's text, its characters coming in one after another, very fast, while it streams. Each character keeps
 *  the moment it was first shown (`births`, by its place in the text), so when more text arrives and the HTML is
 *  built again, a character still coming in carries on from where it was (a negative animation delay) instead of
 *  starting over or popping in. A reply that was already finished when it was first shown appears all at once. */
function Markdown({ text, live = false }: { text: string; live?: boolean }) {
  const births = useRef<number[]>([]);
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, async: false }) as string), [text]);
  const out = useMemo(() => (live || births.current.length) && !reducedMotion() ? fadeChars(html, births.current) : html, [html, live]);
  return <div className="agent-md" dangerouslySetInnerHTML={{ __html: out }} />;
}

function fadeChars(html: string, births: number[]) {
  const root = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild as HTMLElement;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  const now = performance.now();
  let last = births.length ? births[births.length - 1] : 0;
  let i = 0;
  for (const node of texts) {
    const frag = document.createDocumentFragment();
    let plain = '';
    for (const ch of node.data) {
      if (/\s/.test(ch)) { plain += ch; continue; }
      if (births[i] === undefined) { last = Math.max(now, Math.min(last + CHAR_STEP, now + CHAR_LAG)); births[i] = last; }
      const age = now - births[i++];
      if (age >= CHAR_FADE) { plain += ch; continue; }
      if (plain) { frag.append(plain); plain = ''; }
      const c = document.createElement('span');
      c.className = 'agent-w';
      c.style.animationDelay = `${Math.round(-age)}ms`;
      c.textContent = ch;
      frag.append(c);
    }
    if (plain) frag.append(plain);
    node.replaceWith(frag);
  }
  return root.innerHTML;
}

/** Scrolls only the menu's own list so `row` shows (unlike scrollIntoView, which scrolls every box around it). */
function reveal(row: Element | null | undefined) {
  if (!(row instanceof HTMLElement)) return;
  let box = row.parentElement;
  while (box && !box.classList.contains('agent-menu') && box.scrollHeight <= box.clientHeight) box = box.parentElement;
  if (!box) return;
  const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top < b.top) box.scrollTop -= b.top - r.top;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
}

/** Slides a menu left so it ends inside the sidebar rather than running past its right edge. */
function fit(menu: HTMLElement | null) {
  if (!menu) return;
  menu.style.translate = '';
  const edge = menu.closest('.agent-panel')?.getBoundingClientRect().right;
  if (edge == null) return;
  const over = menu.getBoundingClientRect().right - (edge - 8);
  if (over > 0) menu.style.translate = `${-Math.round(over)}px 0`;
}
