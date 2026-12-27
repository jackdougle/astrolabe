import { Terminal, IMarker } from '@xterm/xterm';
import type { FontWeight } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { SerializeAddon } from '@xterm/addon-serialize';
import { api, appInfo, formatDuration, joinPath, tildify } from './api';
import { carried, carry } from './handoff';
import { monoFont, pushHistory, refreshFiles } from './monaco';
import { bus } from './panes';
import { boldWeight, outputWeight, scrollSpeed, useStore } from './store';
import { findColor, getTheme, mix as mixHex, xtermTheme, termContrast } from './themes';
import { seedOf } from './find';
import type { Finder, Found } from './find';
import { fileTarget, openLink } from './links';
import { findMentions, projectIndex, spacedPaths } from './termFiles';

export interface Block {
  id: number;
  head: IMarker;            // first row of the block: our header row, or the top of your own prompt
  headPartial: boolean;     // the row at head still held the tail of earlier output, so the block starts one lower
  native: boolean;          // drawn under your own prompt, so no header row of ours
  out: IMarker;             // first row of output
  end: IMarker | null;      // row after the last output row; null while running
  endInclusive: boolean;    // output ended mid-line, so the end row still belongs to it
  command: string; cwd: string; branch: string | null;
  start: number; duration: number | null; exit: number | null;
  el: HTMLDivElement | null;
}

type Listener = (ev: 'prompt' | 'running' | 'blocks') => void;

/** A terminal as its page leaves it when the window reloads in place: enough for the next page to draw the
 *  same screen and carry on with the same shell. Rows are counted from the top of the scrollback. */
interface TermSnap {
  cols: number; rows: number;
  /** The scrollback and screen, then (apart, so block rows can be marked in between) the alternate screen and modes. */
  normal: string; rest: string;
  viewportY: number; atBottom: boolean;
  state: TermSession['state']; native: boolean; booted: boolean; promptSeen: boolean; awaitingPrompt: boolean; submitted: boolean; agentBusy: boolean;
  early: string; earlyEnter: boolean; input: string;
  /** The shell's secret (see `nonce` below). */
  nonce?: string | null;
  pendingHead: number | null; pendingPartial: boolean; blockSeq: number;
  blocks: (Pick<Block, 'id' | 'headPartial' | 'native' | 'endInclusive' | 'command' | 'cwd' | 'branch' | 'start' | 'duration' | 'exit'> & { head: number; out: number; end: number | null; running: boolean })[];
}

const sessions = new Map<string, TermSession>();
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  api.pty.onData((id, data) => sessions.get(id)?.term.write(data));
  api.pty.onExit((id) => sessions.get(id)?.handleExit());
}
export function getSession(id: string) { return sessions.get(id); }
/** The terminal a pane left behind when it moved to another tab (see `park`), for the pane drawn in its place. */
export function takeParked(id: string) {
  const s = sessions.get(id);
  return s?.unpark() ? s : null;
}
(window as any).__sessions = sessions;
export function allSessions() { return [...sessions.values()]; }

/** Text on its way to a program as a paste, without the characters that would act as keys there. An escape
 *  character is the one that matters: a pasted "end of paste" mark would let whatever follows it be typed, and run. */
const pasteSafe = (text: string) => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x80-\x9f]/g, '');
const UNSAFE_PASTE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x80-\x9f]/;
/** How long to wait after the last size change before telling the shell. Longer than the pane glide (--enter is
 *  0.22s): a fit mid-glide, then another when it settles, makes agent TUIs reprint onto an already-rewrapped
 *  screen and leave old characters behind. */
const REFIT_MS = 280;

function b64(s: string) {
  try { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); } catch { return ''; }
}

const ICON = {
  copy: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
  out: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 4h10M3 8h10M3 12h6"/></svg>',
  rerun: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3"/></svg>',
};

export class TermSession {
  readonly term: Terminal;
  readonly host: HTMLDivElement;
  private fit = new FitAddon();
  private search = new SearchAddon();
  private finding = false; // ⌘F's bar is open on this terminal
  private serializer = new SerializeAddon();
  /** Settles once the terminal is ready to show: at once, or when a reloaded window's screen is back in place. */
  ready: Promise<void> = Promise.resolve();
  /** Set by the pane: what is typed in the command input. */
  inputText: (() => string) | null = null;
  /** Text the command input held when the window reloaded, for the pane to put back. */
  resumedInput = '';
  private uncarry: () => void = () => {};
  private layer: HTMLDivElement;
  private opened = false;
  /** The screen another page left is still being drawn, at the size it had there. */
  private resuming = false;
  private spawned = false;
  /** Settles when the main process has answered for the shell just started; null once it has. */
  private spawning: Promise<void> | null = null;
  private disposed = false;
  private ro: ResizeObserver;
  private raf = 0;
  private listeners = new Set<Listener>();
  private blockSeq = 0;
  private awaitingPrompt = false;
  private submitted = false;
  private inputEl: HTMLElement | null = null;
  /** Typing the shell cannot take yet (it is still starting, or a command has just ended and the next prompt
   *  is not up), held back so it lands in the command input instead of being echoed into the shell's own
   *  line (where it stuck, uneditable, under the input, and ran with the next command). */
  private early = '';
  private earlyEnter = false;
  private booted = false;
  /** The secret this terminal's shell was started with. The shell puts it on every mark it sends (where its
   *  prompt is, what command started, what was typed ahead), and a mark without it is ignored: otherwise
   *  anything printed here, a file shown with cat or a web page fetched with curl, could pose as the shell and
   *  have a command of its choosing run. Null only under a main process from before shells had one. */
  private nonce: string | null = null;
  /** The shell has reported a prompt at least once, so after each command it will again. */
  private promptSeen = false;
  /** Set by the pane: adds held-back typing to the command input, and runs it if Enter was pressed. */
  onEarlyInput: ((text: string, enter: boolean) => void) | null = null;
  /** Set by the pane: moves keyboard focus to the command input. */
  wantInput: (() => void) | null = null;
  private pendingHead: IMarker | null = null;
  private pendingPartial = false;
  /** True when the shell keeps its own prompt (Powerlevel10k etc.) and the input sits at its cursor. */
  native = false;
  private current: Block | null = null;
  /** The agent in this terminal has shown its working spinner since it last waited for you. */
  private agentBusy = false;
  private tick: number | undefined;
  private settle: number | undefined;
  private parked: number | undefined;
  /** Ignores late `provideLinks` replies after the pointer has moved to another row. */
  private linkGen = 0;
  /** GPU renderer while this terminal is on screen. Hidden tabs drop it so opening another terminal does not
   *  blow Chromium's WebGL context budget and leave ghost frames on the terminals that lost theirs. */
  private webgl: WebglAddon | null = null;
  private wantGpu = false;
  blocks: Block[] = [];
  selected: Block | null = null;
  state: 'boot' | 'prompt' | 'running' = 'boot';

  constructor(readonly id: string, private startCwd: string) {
    wire();
    const st = useStore.getState();
    const snap = carried<TermSnap>(`term:${id}`);
    this.host = document.createElement('div');
    this.host.className = 'term-host';
    this.layer = document.createElement('div');
    this.layer.className = 'blk-layer';
    this.term = new Terminal({
      ...(snap ? { cols: snap.cols, rows: snap.rows } : {}),
      allowProposedApi: true,
      fontFamily: monoFont(), fontSize: st.settings.fontSize, lineHeight: 1.32,
      // Output keeps the weights its program asks for: plain text (a setting: regular, medium or semibold), and bold where marked.
      fontWeight: outputWeight(st.settings) as FontWeight, fontWeightBold: boldWeight(st.settings) as FontWeight,
      cursorBlink: true, cursorStyle: 'bar', cursorWidth: 2, cursorInactiveStyle: 'none', allowTransparency: true,
      scrollback: 20000, scrollSensitivity: scrollSpeed(st.settings), fastScrollSensitivity: scrollSpeed(st.settings) * 4, macOptionClickForcesSelection: true, drawBoldTextInBrightColors: false,
      theme: xtermTheme(getTheme(st.settings.theme)), minimumContrastRatio: termContrast(getTheme(st.settings.theme)),
      // Links a program marks itself (OSC 8): Claude Code sends files as file:// links with a #L line.
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (ev, uri) => {
          if (ev.metaKey) void openLink(uri, this.cwd());
          else useStore.getState().showToast(`Hold ⌘ and click to open the ${fileTarget(uri, '/') ? 'file' : 'link'}`);
        },
        // The terminal underlines the piece under the pointer. The link's pieces on other rows are underlined with it.
        hover: (_ev, _uri, range) => this.hoverOsc(range.start.x - 1, range.start.y - 1, range.end.x),
        leave: () => this.underline([]),
      },
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(this.serializer);
    const unicode = new Unicode11Addon();
    this.term.loadAddon(unicode);
    this.term.unicode.activeVersion = '11';
    // A mark that gets here before the shell's secret does waits for it (the terminal holds what follows meanwhile).
    this.term.parser.registerOscHandler(7777, (data) => {
      if (this.spawning) return this.spawning.then(() => { this.handleOsc(data); return true; });
      this.handleOsc(data);
      return true;
    });
    this.term.onTitleChange((title) => this.handleTitle(title));
    this.term.attachCustomKeyEventHandler((ev) => this.handleKey(ev));
    this.term.onData((d) => this.fromTerminal(d));
    this.term.onBinary((d) => api.pty.write(this.id, d));
    this.term.onResize(({ cols, rows }) => { if (this.spawned) api.pty.resize(this.id, cols, rows); this.schedule(); });
    this.term.onLineFeed(() => {
      // Some agents forget to close an anonymous OSC 8 span. End it at an explicit line feed, not a
      // soft wrap. Use xterm's parsed state so split PTY writes and unrelated escapes are left alone.
      const core = (this.term as any)._core;
      const input = core._inputHandler;
      const id = input?._getCurrentLinkId?.();
      const link = id && core._oscLinkService.getLinkData(id);
      if (link && !link.id) input.setHyperlink(';');
    });
    this.term.onScroll(() => {
      // xterm rechecks a hovered link on repaint only if its row is still in the rendered
      // range. Scrolling it below the viewport otherwise leaves the GPU underline in place.
      const linkifier = (this.term as any)._core.linkifier;
      const row = linkifier?.currentLink?.link.range.start.y;
      if (row > this.term.buffer.active.viewportY + this.term.rows) linkifier._clearCurrentLink?.();
      this.underline([]);
      this.schedule();
    });
    this.term.onRender(({ start, end }) => {
      // xterm watches the row under the pointer. Recheck the rest of a wrapped OSC link
      // when a program redraws a continuation without touching that row.
      if (this.oscAnchor && this.linkLines.length) {
        const { x, y, right, first, last } = this.oscAnchor;
        const top = this.term.buffer.active.viewportY;
        const row = y - top;
        if ((end < row || start > row) && end + top >= first && start + top <= last) this.hoverOsc(x, y, right);
      }
      this.schedule();
    });
    this.term.onWriteParsed(() => this.schedule());
    this.term.registerLinkProvider({
      provideLinks: (y, cb) => {
        const gen = ++this.linkGen;
        this.provideLinks(y).then(
          (links) => { if (gen === this.linkGen) cb(links); },
          () => { if (gen === this.linkGen) cb(undefined); },
        );
      },
    });
    // Text pasted straight into the terminal: xterm would send it as it is, control characters and all.
    this.host.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!UNSAFE_PASTE.test(text)) return;
      e.preventDefault(); e.stopPropagation();
      this.paste(text);
    }, true);
    this.layer.addEventListener('click', (e) => this.handleLayerClick(e));
    this.host.addEventListener('mouseup', (e) => this.handleMouseUp(e));
    // Resize once the pane has stopped changing size, not on every frame of a drag. A shell (or a program
    // like Claude) repaints after each resize; if resizes outrun those repaints, each repaint lands on
    // text already rewrapped for a newer width and everything creeps down the screen.
    this.ro = new ResizeObserver(() => {
      if (!this.spawned) { this.refit(); return; }
      window.clearTimeout(this.settle);
      this.settle = window.setTimeout(() => this.refit(), REFIT_MS);
    });
    sessions.set(id, this);
    this.uncarry = carry(`term:${id}`, () => this.snapshot());
    if (snap) this.ready = this.resume(snap);
  }

  // ---------- carrying on through a window reload ----------

  private async snapshot(): Promise<TermSnap | null> {
    if (!this.spawned || this.disposed) return null;
    // Output already on its way in is part of the picture.
    await new Promise<void>((done) => this.term.write('', done));
    const normal = this.serializer.serialize({ excludeAltBuffer: true, excludeModes: true });
    let full = this.serializer.serialize();
    // Two things the terminal is in the middle of that the serializer leaves out.
    const core = (this.term as any)._core;
    try { if (core.coreService.isCursorHidden) full += '\x1b[?25l'; } catch {}
    try { const enc = core.coreMouseService.activeEncoding; if (enc === 'SGR') full += '\x1b[?1006h'; else if (enc === 'SGR_PIXELS') full += '\x1b[?1016h'; } catch {}
    const apart = full.startsWith(normal);
    const row = (m: IMarker | null) => (m && !m.isDisposed && m.line >= 0 ? m.line : null);
    const buf = this.term.buffer.active;
    return {
      cols: this.term.cols, rows: this.term.rows,
      normal: apart ? normal : full, rest: apart ? full.slice(normal.length) : '',
      viewportY: buf.viewportY, atBottom: buf.viewportY >= buf.baseY,
      state: this.state, native: this.native, booted: this.booted, promptSeen: this.promptSeen, awaitingPrompt: this.awaitingPrompt, submitted: this.submitted, agentBusy: this.agentBusy,
      early: this.early, earlyEnter: this.earlyEnter, input: this.inputText?.() ?? '', nonce: this.nonce,
      pendingHead: row(this.pendingHead), pendingPartial: this.pendingPartial, blockSeq: this.blockSeq,
      blocks: this.blocks.flatMap((b) => {
        const head = row(b.head); const out = row(b.out);
        if (head === null || out === null) return [];
        return [{ id: b.id, head, out, end: row(b.end), running: !b.end, headPartial: b.headPartial, native: b.native, endInclusive: b.endInclusive, command: b.command, cwd: b.cwd, branch: b.branch, start: b.start, duration: b.duration, exit: b.exit }];
      }),
    };
  }

  /** Draws the screen the last page left and takes its shell back, which never stopped. */
  private resume(snap: TermSnap) {
    this.spawned = true;
    // The screen was written down at the old size, so it is drawn at that size and only then fitted to the room
    // here (a tab moved to another window can land in a narrower pane). Fitted first, its rows would wrap into
    // each other until the program drew them again.
    this.resuming = true;
    this.native = snap.native; this.state = snap.state; this.booted = snap.booted; this.promptSeen = snap.promptSeen;
    this.awaitingPrompt = snap.awaitingPrompt; this.submitted = snap.submitted; this.agentBusy = snap.agentBusy;
    this.early = snap.early; this.earlyEnter = snap.earlyEnter; this.resumedInput = snap.input; this.nonce = snap.nonce ?? null;
    this.pendingPartial = snap.pendingPartial; this.blockSeq = snap.blockSeq;
    return new Promise<void>((done) => {
      this.term.write(snap.normal, () => {
        // The rows are where they were, so the blocks can be pinned to them again.
        const buf = this.term.buffer.normal;
        const at = (line: number) => this.term.registerMarker(line - (buf.baseY + buf.cursorY));
        if (snap.pendingHead !== null) this.pendingHead = at(snap.pendingHead);
        for (const b of snap.blocks) {
          const { head, out, end, running, ...rest } = b;
          const block: Block = { ...rest, head: at(head), out: at(out), end: running || end === null ? null : at(end), el: null };
          if (running) { block.end = null; this.current = block; } else if (!block.end) continue;
          this.blocks.push(block);
        }
      });
      if (snap.rest) this.term.write(snap.rest);
      this.term.write('', () => {
        this.resuming = false;
        if (this.disposed) { done(); return; }
        this.refit();
        if (!snap.atBottom) this.term.scrollToLine(snap.viewportY);
        if (this.current) this.tick = window.setInterval(() => this.schedule(), 1000);
        this.emit('blocks');
        this.schedule();
        // From here the shell's output flows again, starting with what it printed while there was no page.
        api.pty.attach(this.id).then((alive) => { if (!alive) this.handleExit(); }, () => {}).finally(done);
      });
    });
  }

  on(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit(ev: 'prompt' | 'running' | 'blocks') { for (const fn of this.listeners) fn(ev); }

  private cwd() {
    const pane = useStore.getState().panes[this.id];
    return pane?.kind === 'terminal' ? pane.cwd : this.startCwd;
  }

  mount(container: HTMLElement) {
    container.appendChild(this.host);
    if (!this.opened) {
      this.opened = true;
      this.term.open(this.host);
      this.host.appendChild(this.layer);
      // The GPU renderer can leave the terminal's own caret painted after focus moves to the command input,
      // which showed as a second caret stuck at the start of the line. Repaint when the terminal lets go.
      this.term.textarea?.addEventListener('blur', () => this.repaintCaret());
      this.ro.observe(this.host);
    }
    this.refit();
  }

  /** Use the GPU renderer only while this terminal is actually on screen. Every tab kept a live WebGL
   *  context before; past Chromium's limit (often ~8–16), an older terminal lost its context and could
   *  show uncleared frames — the intermittent "ghost text" when opening another terminal. */
  setGpu(on: boolean) {
    this.wantGpu = on;
    if (!this.opened || this.disposed) return;
    if (!on) {
      this.underline([]);
      this.dropGpu();
      return;
    }
    if (!this.webgl) {
      const gl = new WebglAddon();
      gl.onContextLoss(() => {
        // Stay on the DOM renderer for this visit if the context cannot be restored.
        if (this.webgl === gl) this.dropGpu();
      });
      this.webgl = gl;
      try { this.term.loadAddon(gl); } catch { this.dropGpu(); }
    }
    this.term.refresh(0, this.term.rows - 1);
  }

  private dropGpu() {
    if (!this.webgl) return;
    const addon = this.webgl;
    this.webgl = null;
    const context = (addon as unknown as { _renderer?: { _gl?: WebGL2RenderingContext } })._renderer?._gl;
    try { addon.dispose(); } finally {
      // Detaching the canvas alone leaves the context live until GC, so rapid switching can still evict
      // a context in use. Release it after xterm removes its own context-loss listener.
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.term.refresh(0, this.term.rows - 1);
  }

  refit() {
    if (this.disposed || this.resuming || !this.opened || this.host.offsetWidth < 8 || this.host.offsetHeight < 8) return;
    const next = this.fit.proposeDimensions();
    if (!next) return;
    // Same size: still refresh so a new pane's WebGL layer cannot leave a previous frame painted over this one.
    if (this.spawned && next.cols === this.term.cols && next.rows === this.term.rows) {
      this.term.refresh(0, this.term.rows - 1);
      this.schedule();
      return;
    }
    if (this.native && this.spawned && this.state === 'prompt' && next.cols !== this.term.cols) {
      // Your prompt is on screen and the width is about to change. A full-width prompt line would wrap
      // and be left behind when the shell redraws it, so wipe the prompt first and let the shell repaint.
      const buf = this.term.buffer.normal;
      const row = buf.baseY + buf.cursorY;
      const head = this.pendingHead && !this.pendingHead.isDisposed && this.pendingHead.line >= 0 ? this.pendingHead.line + (this.pendingPartial ? 1 : 0) : row;
      const up = Math.max(0, Math.min(row - head, buf.cursorY));
      this.term.write(`\x1b7${up ? `\x1b[${up}A` : ''}\r\x1b[0J\x1b8`, () => {
        try { this.fit.fit(); } catch {}
        this.term.refresh(0, this.term.rows - 1);
        this.schedule();
      });
      return;
    }
    try { this.fit.fit(); } catch {}
    this.term.refresh(0, this.term.rows - 1);
    if (!this.spawned) {
      this.spawned = true;
      this.native = useStore.getState().settings.prompt !== 'astrolabe';
      const spawning: Promise<{ integrated: boolean; nonce?: string }> = api.pty.spawn(this.id, { cwd: this.startCwd, cols: this.term.cols, rows: this.term.rows, prompt: this.native ? 'native' : 'own' });
      this.spawning = spawning.then((res) => { this.nonce = res.nonce ?? null; }, () => {}).then(() => { this.spawning = null; });
      spawning.then((res) => {
        if (!res.integrated) { this.state = 'running'; useStore.getState().patchPane(this.id, { integrated: false, atPrompt: false }); this.boot(false); }
      });
      // A shell that never reports its prompt still gets what you typed, once it has had time to start.
      window.setTimeout(() => this.boot(false), 6000);
    }
    this.schedule();
  }

  focus() { this.term.focus(); }

  private repaintCaret() {
    requestAnimationFrame(() => { if (!this.disposed && this.opened) this.term.refresh(0, this.term.rows - 1); });
  }

  /** The terminal's colours. While ⌘F's bar is open the selection is drawn in the colour of the current match: the
   *  search keeps the match it is on selected, and the selection is painted over the marks. */
  private colours(themeId?: string) {
    const t = getTheme(themeId ?? useStore.getState().settings.theme);
    const now = mixHex(findColor(t), t.bg, t.dark ? 0.4 : 0.15);
    return this.finding ? { ...xtermTheme(t), selectionBackground: now, selectionInactiveBackground: now } : xtermTheme(t);
  }

  applyAppearance(themeId?: string) {
    const st = useStore.getState();
    this.term.options.theme = this.colours(themeId);
    this.term.options.minimumContrastRatio = termContrast(getTheme(themeId ?? st.settings.theme));
    this.term.options.fontSize = st.settings.fontSize;
    this.term.options.fontWeight = outputWeight(st.settings) as FontWeight;
    this.term.options.fontWeightBold = boldWeight(st.settings) as FontWeight;
    this.term.options.scrollSensitivity = scrollSpeed(st.settings);
    this.term.options.fastScrollSensitivity = scrollSpeed(st.settings) * 4;
    const family = monoFont();
    // Assigning the same family is a no-op, so bounce it to make xterm measure a newly loaded font.
    if (this.term.options.fontFamily === family) this.term.options.fontFamily = 'monospace';
    this.term.options.fontFamily = family;
    this.refit();
  }

  // ---------- shell integration ----------

  private handleOsc(data: string) {
    const parts = data.split(';');
    // The shell's marks end with its secret. Anything else that prints one does not know it.
    if (this.nonce && parts.pop() !== this.nonce) return;
    const [kind, a, b] = parts;
    const store = useStore.getState();
    if (kind === 'precmd') {
      const exit = Number(a) || 0;
      const cwd = b64(b) || this.startCwd;
      if (this.current) this.finishBlock(exit);
      else store.patchPane(this.id, { lastExit: exit });
      this.awaitingPrompt = true;
      this.state = 'boot';
      if (this.native) {
        // Your prompt is about to be drawn from here down; remember where it starts.
        if (this.pendingHead) this.pendingHead.dispose();
        this.pendingPartial = this.term.buffer.normal.cursorX > 0;
        this.pendingHead = this.term.registerMarker(0);
      }
      this.agentBusy = false;
      store.patchPane(this.id, { cwd, running: false, waiting: false, command: null, integrated: true });
      bus.emit('fs.changed');
      api.git.info(cwd).then((g: { root: string; branch: string; dirty: number } | null) => {
        useStore.getState().patchPane(this.id, { branch: g?.branch ?? null, dirty: g?.dirty ?? 0, gitRoot: g?.root ?? null });
      });
      refreshFiles();
    } else if (kind === 'input') {
      // The shell's line editor is ready (also fires for continuation lines such as an open quote).
      if (this.current || !this.native) return;
      // The input was hidden (first prompt, or a command that turned out to need more typing), so it lost focus.
      const reshow = this.awaitingPrompt || this.submitted;
      this.awaitingPrompt = false;
      this.submitted = false;
      this.state = 'prompt';
      store.patchPane(this.id, { atPrompt: true, integrated: true });
      this.schedule();
      if (reshow) this.emit('prompt');
      this.boot(true);
    } else if (kind === 'typed') {
      // Keys that were waiting for the shell when its line editor started (typed while the last command ran).
      // The shell hands them over instead of taking them into its own line.
      if (this.current) return;
      const raw = b64(a).replace(/\x1b(?:\[[0-9;?]*[ -\/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|O.|.)/g, '').replace(/\r\n?/g, '\n');
      const nl = raw.indexOf('\n');
      this.stash((nl < 0 ? raw : raw.slice(0, nl)).replace(/[\x00-\x1f\x7f]/g, ''), nl >= 0);
      if (this.state === 'prompt') this.boot(true);
    } else if (kind === 'prompt') {
      // Fires on every prompt draw, including redraws after a resize, so the anchor row stays right.
      if (this.current || this.native) return;
      if (this.pendingHead) this.pendingHead.dispose();
      this.pendingPartial = false;
      this.pendingHead = this.term.registerMarker(-1);
      this.submitted = false;
      this.state = 'prompt';
      store.patchPane(this.id, { atPrompt: true, integrated: true });
      if (this.awaitingPrompt) { this.awaitingPrompt = false; this.emit('prompt'); }
      this.schedule();
      this.boot(true);
    } else if (kind === 'preexec') {
      const command = b64(a);
      const pane = store.panes[this.id];
      // No anchor means the shell drew a prompt that is not ours (a theme won the fight).
      // Fall back to a plain terminal for this command rather than drawing blocks in the wrong place.
      if (!this.pendingHead || this.pendingHead.isDisposed) {
        this.state = 'running';
        this.agentBusy = false;
        store.patchPane(this.id, { running: true, waiting: false, atPrompt: false, command });
        this.emit('running');
        return;
      }
      const head = this.pendingHead;
      this.pendingHead = null;
      const block: Block = {
        id: ++this.blockSeq, head, headPartial: this.pendingPartial, native: this.native,
        out: this.term.registerMarker(0), end: null, endInclusive: false,
        command, cwd: pane?.kind === 'terminal' ? pane.cwd : this.startCwd,
        branch: pane?.kind === 'terminal' ? pane.branch : null,
        start: Date.now(), duration: null, exit: null, el: null,
      };
      this.blocks.push(block);
      this.current = block;
      this.state = 'running';
      this.select(null);
      this.agentBusy = false;
      store.patchPane(this.id, { running: true, waiting: false, atPrompt: false, command });
      window.clearInterval(this.tick);
      this.tick = window.setInterval(() => this.schedule(), 1000);
      this.emit('running');
      this.emit('blocks');
    }
  }

  /** Agents put their state in the window title. Claude Code leads it with ✳ while it waits for you and
   *  with a spinner glyph while it works; the tab only pulses for the second. When a turn ends on a tab
   *  you are not looking at, the tab flashes as if a command had finished. */
  private handleTitle(title: string) {
    if (this.state !== 'running') return;
    const glyph = [...title.trimStart()][0] ?? '';
    const store = useStore.getState();
    if (glyph === '✳') {
      store.patchPane(this.id, { waiting: true });
      if (this.agentBusy) { this.agentBusy = false; store.commandFinished(this.id, 0); }
    } else if (glyph && /[\u2800-\u28ff\u25d0-\u25d3\u25f4-\u25f7\u2722-\u273d\u00b7\u23fa]/.test(glyph)) {
      this.agentBusy = true;
      store.patchPane(this.id, { waiting: false });
    }
  }

  private finishBlock(exit: number) {
    const block = this.current!;
    const buf = this.term.buffer.normal;
    block.endInclusive = buf.cursorX > 0;
    block.end = this.term.registerMarker(0);
    block.exit = exit;
    block.duration = Date.now() - block.start;
    this.current = null;
    window.clearInterval(this.tick);
    useStore.getState().patchPane(this.id, { lastExit: exit });
    useStore.getState().commandFinished(this.id, exit);
    this.emit('blocks');
  }

  handleExit() {
    window.clearInterval(this.tick);
    useStore.getState().patchPane(this.id, { exited: true, running: false, waiting: false });
  }

  // ---------- input ----------

  run(text: string) {
    // Sent as a paste, so the line is taken whole; an escape character in it could end the paste early.
    const cmd = text.replace(/\x1b/g, '');
    if (!cmd.trim()) return;
    pushHistory(cmd.trim());
    this.select(null);
    this.term.clearSelection();
    this.term.scrollToBottom();
    this.submitted = true;
    this.schedule();
    // If no command starts (an unfinished quote, say), bring the input back.
    window.setTimeout(() => { if (this.submitted) { this.submitted = false; this.schedule(); this.emit('prompt'); } }, 1500);
    api.pty.write(this.id, `\x1b[200~${cmd}\x1b[201~\r`);
  }

  setInputElement(el: HTMLElement | null) { this.inputEl = el; this.schedule(); }

  send(data: string) { api.pty.write(this.id, data); }
  /** Hands text to the running program the way a paste would. */
  paste(text: string) { this.term.paste(pasteSafe(text)); }

  /** Typing has nowhere to go yet: the shell is starting, or is between a finished command and its next prompt. */
  private holding() { return !this.booted || (this.state === 'boot' && this.promptSeen); }

  private stash(text: string, enter = false) {
    if (this.earlyEnter) return;
    this.early += text;
    if (enter && this.early.trim()) this.earlyEnter = true;
  }

  /** Everything xterm sends the shell passes through here: keys, but also pastes and text that comes with no
   *  key event (dictation, the emoji picker, an input method), which the key handler never sees. While the
   *  command input owns typing, such text goes to it. Sent on, it would sit in the shell's own line under
   *  the input, out of reach of Backspace, and run with the next command. */
  private fromTerminal(data: string) {
    // A paste comes whole, between the marks the program asked for. Its text is cleaned here as well as in
    // `paste`, since this is the one door everything goes through.
    const pasted = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data);
    if (pasted) data = `\x1b[200~${pasteSafe(pasted[1])}\x1b[201~`;
    const atInput = this.state === 'prompt' && !this.submitted;
    if (atInput || this.holding()) {
      const text = data.replace(/\x1b\[20[01]~/g, '').replace(/\r\n?/g, '\n');
      // Text only: control keys and the terminal's own replies to the shell's queries still go through.
      if (/[^\x00-\x1f\x7f]/.test(text) && !/[\x00-\x08\x0b-\x1f\x7f]/.test(text)) {
        if (atInput) bus.emit('input.insert', { pane: this.id, text }); else this.stash(text);
        return;
      }
    }
    api.pty.write(this.id, data);
  }

  /** The shell is ready for input: hand over anything typed while it was not. */
  private boot(atPrompt: boolean) {
    if (this.booted && !atPrompt) return; // the fallbacks only count before the first prompt
    this.booted = true;
    if (atPrompt) this.promptSeen = true;
    const text = this.early; const enter = this.earlyEnter;
    this.early = ''; this.earlyEnter = false;
    if (!text && !enter) return;
    if (atPrompt && this.onEarlyInput) this.onEarlyInput(text, enter);
    else api.pty.write(this.id, text + (enter ? '\r' : ''));
  }

  private handleKey(ev: KeyboardEvent): boolean {
    if (this.holding() && !ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key.length === 1 || ev.key === 'Backspace' || ev.key === 'Enter')) {
      ev.preventDefault();
      if (ev.type === 'keydown') {
        if (ev.key === 'Backspace') { if (!this.earlyEnter) this.early = this.early.slice(0, -1); }
        else this.stash(ev.key === 'Enter' ? '' : ev.key, ev.key === 'Enter');
      }
      return false;
    }
    if (ev.type !== 'keydown') return true;
    if (this.state === 'prompt' && !this.submitted && !ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key.length === 1 || ev.key === 'Backspace' || ev.key === 'Enter')) {
      this.wantInput?.(); // typing belongs in the command input, not the hidden shell line
      return false;
    }
    const send = (s: string) => { ev.preventDefault(); api.pty.write(this.id, s); return false; };
    if (ev.key === 'Enter' && ev.shiftKey && !ev.metaKey && !ev.ctrlKey) return send('\x1b\r');
    if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
      if (ev.key === 'ArrowLeft') return send('\x1bb');
      if (ev.key === 'ArrowRight') return send('\x1bf');
    }
    if (ev.metaKey && !ev.altKey && !ev.ctrlKey && !ev.shiftKey) {
      if (ev.key === 'ArrowLeft') return send('\x01');
      if (ev.key === 'ArrowRight') return send('\x05');
      if (ev.key === 'Backspace') return send('\x15');
    }
    return true;
  }

  clear() {
    this.term.clear();
    if (this.state === 'prompt') {
      if (this.pendingHead) this.pendingHead.dispose();
      this.pendingPartial = false;
      if (this.native) this.pendingHead = this.term.registerMarker(0);
      else this.term.write('\n\n', () => { this.pendingHead = this.term.registerMarker(-1); this.schedule(); });
    }
    for (const b of this.blocks) if (b !== this.current) { b.el?.remove(); b.head.dispose(); b.out.dispose(); b.end?.dispose(); }
    this.blocks = this.current ? [this.current] : [];
    this.selected = null;
    this.schedule();
    this.emit('blocks');
  }

  // ---------- blocks ----------

  private schedule() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.renderBlocks(); });
  }

  /** The smallest the pane can be and still show one row of two columns. */
  minSize() {
    const screen = this.host.querySelector('.xterm-screen') as HTMLElement | null;
    const el = this.host.querySelector('.xterm') as HTMLElement | null;
    const ch = this.cellHeight() || Math.ceil(this.term.options.fontSize! * 1.32 + 1);
    const cw = screen && this.term.cols ? screen.clientWidth / this.term.cols : ch * 0.6;
    const cs = el ? getComputedStyle(el) : null;
    const padY = cs ? parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) : 8;
    const padX = cs ? parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) : 22;
    return { w: Math.ceil(padX + cw * 2 + 1), h: Math.ceil(padY + ch + 1) };
  }

  private cellHeight() {
    const screen = this.host.querySelector('.xterm-screen') as HTMLElement | null;
    return screen && this.term.rows ? screen.clientHeight / this.term.rows : 0;
  }

  private blockRange(b: Block): [number, number] {
    const buf = this.term.buffer.normal;
    const end = b.end ? b.end.line + (b.endInclusive ? 1 : 0) : buf.baseY + buf.cursorY + 1;
    const start = b.head.line + (b.headPartial ? 1 : 0);
    return [start, Math.max(end, start + 1)];
  }

  private renderBlocks() {
    const screen = this.host.querySelector('.xterm-screen') as HTMLElement | null;
    const ch = this.cellHeight();
    if (!screen || !ch) return;
    const alt = this.term.buffer.active.type === 'alternate';
    this.layer.style.display = alt ? 'none' : '';
    if (alt) return;
    const hostRect = this.host.getBoundingClientRect();
    const rect = screen.getBoundingClientRect();
    this.layer.style.top = `${rect.top - hostRect.top}px`;
    this.layer.style.height = `${rect.height}px`;
    this.layer.style.setProperty('--row', `${ch}px`);
    this.layer.style.setProperty('--gutter', `${rect.left - hostRect.left}px`);
    const top = this.term.buffer.active.viewportY;
    const rows = this.term.rows;
    if (this.inputEl) {
      const el = this.inputEl;
      const show = this.state === 'prompt' && !this.submitted;
      if (show && el.classList.contains('is-hidden')) this.repaintCaret();
      el.classList.toggle('is-hidden', !show);
      el.classList.toggle('is-native', this.native);
      if (show) {
        const buf = this.term.buffer.normal;
        const offsetY = rect.top - hostRect.top;
        const offsetX = rect.left - hostRect.left;
        el.style.setProperty('--row', `${ch}px`);
        el.style.setProperty('--gutter', `${offsetX}px`);
        let x = 0; let wanted: number;
        if (this.native) {
          // Sit exactly where the shell's cursor is, and stop short of a right-hand prompt on the same row.
          const cw = rect.width / this.term.cols;
          const row = buf.baseY + buf.cursorY;
          const line = buf.getLine(row);
          let endCol = this.term.cols;
          if (line) for (let c = buf.cursorX + 2; c < this.term.cols; c++) { if (line.getCell(c)?.getChars().trim()) { endCol = c - 1; break; } }
          x = offsetX + buf.cursorX * cw;
          wanted = offsetY + (row - top) * ch;
          el.style.width = `${Math.max(cw * 8, (endCol - buf.cursorX) * cw - 2)}px`;
        } else {
          const headLine = this.pendingHead && !this.pendingHead.isDisposed && this.pendingHead.line >= 0 ? this.pendingHead.line : buf.baseY + buf.cursorY - 1;
          wanted = offsetY + (headLine - 1 - top) * ch;
          el.style.width = '';
        }
        const y = Math.max(0, Math.min(wanted, hostRect.height - el.offsetHeight));
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        // Off its natural spot (scrolled away, or grown past the bottom) it covers output, so it needs a backdrop.
        el.classList.toggle('is-floating', Math.abs(y - wanted) > 1 || (!this.native && el.offsetHeight > ch * 3 + 2));
      }
    }
    this.blocks = this.blocks.filter((b) => { if (b.head.isDisposed || b.head.line < 0) { b.el?.remove(); return false; } return true; });
    for (const b of this.blocks) {
      const [start, end] = this.blockRange(b);
      if (end <= top || start >= top + rows) { if (b.el?.isConnected) b.el.remove(); continue; }
      const el = b.el ?? (b.el = this.buildBlock(b));
      if (!el.isConnected) this.layer.appendChild(el);
      const y = (start - top) * ch;
      const h = (end - start) * ch;
      el.style.transform = `translateY(${y}px)`;
      el.style.height = `${h}px`;
      const pinned = y < 0 && y + h > ch * 2;
      const head = el.firstElementChild as HTMLElement;
      head.style.transform = pinned ? `translateY(${-y}px)` : '';
      el.classList.toggle('is-pinned', pinned);
      el.classList.toggle('is-running', b.exit === null);
      el.classList.toggle('is-failed', !!b.exit);
      el.classList.toggle('is-selected', this.selected === b);
      const meta = el.querySelector('.blk-meta') as HTMLElement;
      const text = b.exit === null
        ? formatDuration(Date.now() - b.start)
        : `${b.exit ? `exit ${b.exit}, ` : ''}${formatDuration(b.duration ?? 0)}`;
      if (meta.textContent !== text) meta.textContent = text;
    }
  }

  private buildBlock(b: Block) {
    const el = document.createElement('div');
    el.className = b.native ? 'blk is-native' : 'blk';
    el.dataset.block = String(b.id);
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    el.innerHTML = `<div class="blk-head">
      <span class="blk-cwd">${esc(tildify(b.cwd))}</span>${b.branch ? `<span class="blk-branch">${esc(b.branch)}</span>` : ''}
      <span class="blk-cmd">${esc(b.command.split('\n')[0])}</span>
      <span class="blk-meta"></span>
      <span class="blk-actions">
        <button data-act="copy-cmd" title="Copy command">${ICON.copy}</button>
        <button data-act="copy-out" title="Copy output">${ICON.out}</button>
        <button data-act="rerun" title="Run again">${ICON.rerun}</button>
      </span>
    </div><div class="blk-stripe"></div>`;
    return el;
  }

  private blockFromEvent(e: Event) {
    const el = (e.target as HTMLElement).closest('.blk') as HTMLElement | null;
    return el ? this.blocks.find((b) => String(b.id) === el.dataset.block) ?? null : null;
  }

  private handleLayerClick(e: MouseEvent) {
    const btn = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    const block = this.blockFromEvent(e);
    if (!block) return;
    if (!btn) { this.select(block); return; }
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'copy-cmd') this.copy(block, 'command');
    else if (act === 'copy-out') this.copy(block, 'output');
    else if (act === 'rerun' && this.state === 'prompt') this.run(block.command);
  }

  private handleMouseUp(e: MouseEvent) {
    if (this.state !== 'prompt' || e.button !== 0) return;
    if (this.term.hasSelection()) return;
    this.wantInput?.();
    if ((e.target as HTMLElement).closest('.blk-head')) return;
    const screen = this.host.querySelector('.xterm-screen') as HTMLElement | null;
    const ch = this.cellHeight();
    if (!screen || !ch) return;
    const line = this.term.buffer.active.viewportY + Math.floor((e.clientY - screen.getBoundingClientRect().top) / ch);
    const hit = this.blocks.find((b) => { const [s, en] = this.blockRange(b); return line >= s && line < en; }) ?? null;
    this.select(hit === this.selected ? null : hit);
  }

  select(b: Block | null) {
    if (this.selected === b) return;
    this.selected = b;
    this.schedule();
    this.emit('blocks');
  }

  selectRelative(delta: number) {
    const done = this.blocks.filter((b) => b.end);
    if (!done.length) return;
    const i = this.selected ? done.indexOf(this.selected) : done.length;
    const next = done[Math.min(done.length - 1, Math.max(0, i + delta))];
    if (delta > 0 && this.selected === done[done.length - 1]) { this.select(null); this.term.scrollToBottom(); return; }
    this.select(next);
    const [start, end] = this.blockRange(next);
    const top = this.term.buffer.active.viewportY;
    // Away from the bottom, the command input covers the last three rows, so keep the block clear of them.
    const usable = this.term.rows - 3;
    if (start < top) this.term.scrollToLine(Math.max(0, start));
    else if (end > top + usable) this.term.scrollToLine(Math.max(0, Math.min(start, end - usable)));
  }

  blockText(b: Block, what: 'command' | 'output' | 'both') {
    if (what === 'command') return b.command;
    const buf = this.term.buffer.normal;
    const [, end] = this.blockRange(b);
    let out = '';
    for (let y = b.out.line; y < end; y++) {
      const line = buf.getLine(y);
      if (!line) continue;
      if (y > b.out.line && !line.isWrapped) out += '\n';
      out += line.translateToString(!buf.getLine(y + 1)?.isWrapped);
    }
    out = out.replace(/\s+$/, '');
    return what === 'output' ? out : `${b.command}\n${out}`;
  }

  copy(b: Block, what: 'command' | 'output' | 'both') {
    api.clipboard.write(this.blockText(b, what));
    useStore.getState().showToast(what === 'command' ? 'Copied command' : what === 'output' ? 'Copied output' : 'Copied command and output');
  }

  // ---------- find ----------

  /** ⌘F's searcher for this terminal (find.ts): every match in the screen and the scrollback is marked, and the
   *  search starts from the newest line and goes up. */
  finder(report: (f: Found) => void): Finder {
    let query = '';
    const marks = () => {
      const t = getTheme(useStore.getState().settings.theme);
      const amber = findColor(t);
      return { decorations: { matchBackground: mixHex(amber, t.bg, 0.72), matchOverviewRuler: amber, activeMatchBackground: mixHex(amber, t.bg, t.dark ? 0.4 : 0.15), activeMatchColorOverviewRuler: amber } };
    };
    const sub = this.search.onDidChangeResults((r) => report({ count: r.resultCount, at: r.resultIndex + 1 }));
    const go = (dir: 1 | -1) => (dir === 1 ? this.search.findNext(query, marks()) : this.search.findPrevious(query, marks()));
    this.finding = true;
    this.term.options.theme = this.colours();
    return {
      find: (q) => {
        query = q;
        this.term.clearSelection(); // so the search starts again from the newest line
        if (!q) { this.search.clearDecorations(); report({ count: 0, at: 0 }); return; }
        if (!go(-1)) report({ count: 0, at: 0 });
      },
      step: (dir) => { if (query) go(dir); },
      place: () => {},
      end: () => {
        sub.dispose(); this.finding = false;
        if (this.disposed) return;
        this.search.clearDecorations(); this.term.clearSelection(); this.term.options.theme = this.colours();
      },
      selection: () => seedOf(this.term.getSelection()),
    };
  }

  // ---------- links ----------

  private linkLines: HTMLElement[] = [];
  private oscAnchor?: { x: number; y: number; right: number; first: number; last: number };
  private hoverOsc(x: number, y: number, right: number) {
    const pieces = this.oscPieces(x, y, right);
    this.underline(pieces);
    const rows = pieces.map((p) => p.row);
    if (rows.length) this.oscAnchor = { x, y, right, first: Math.min(...rows), last: Math.max(...rows) };
  }

  /** Draws a link's underline along pieces of it the terminal does not underline itself: a link that runs over
   *  several rows is only underlined, by the terminal, on the row the pointer is on. `row` counts from the top of
   *  the scrollback, `x` from the first column, both from 0. An empty list takes the lines away. */
  private underline(pieces: { row: number; x: number; w: number }[]) {
    this.oscAnchor = undefined;
    for (const el of this.linkLines) el.remove();
    this.linkLines = [];
    const screen = pieces.length ? this.term.element?.querySelector<HTMLElement>('.xterm-screen') : null;
    const cell = (this.term as any)._core?._renderService?.dimensions?.css?.cell as { width: number; height: number } | undefined;
    if (!screen || !cell?.width || !cell.height) return;
    const top = this.term.buffer.active.viewportY;
    for (const p of pieces) {
      const y = p.row - top;
      if (y < 0 || y >= this.term.rows || p.w <= 0) continue;
      const el = document.createElement('div');
      el.className = 'term-link-line';
      // Where the terminal draws its own: one device pixel above the bottom of the row, in the text's colour.
      el.style.cssText = `left:${p.x * cell.width}px;top:${(y + 1) * cell.height - 1 - 1 / (window.devicePixelRatio || 1)}px;width:${p.w * cell.width}px;background:${this.term.options.theme?.foreground ?? 'currentColor'}`;
      screen.appendChild(el);
      this.linkLines.push(el);
    }
  }

  /** Follow a marked link across a soft wrap only. The same destination on the next hard line is a
   *  separate link, not evidence that this label continues there. */
  private oscPieces(x: number, y: number, right: number) {
    const out: { row: number; x: number; w: number }[] = [];
    const buf = this.term.buffer.active;
    const cols = this.term.cols;
    // xterm keeps old entries in _extendedAttrs when a program paints plain text over a link.
    // Load each live cell and check its attribute flag before reading the reused cell's link id.
    const cell = buf.getNullCell() as any;
    const mark = (row: number, col: number) => {
      const current = buf.getLine(row)?.getCell(col, cell);
      return current && cell.hasExtendedAttrs() ? cell.extended.urlId : 0;
    };
    const id = mark(y, x);
    if (!id) return out;
    // A soft wrap preserves the OSC id. Even a full line followed by the same destination can
    // be a different link when the program starts another line explicitly.
    for (let row = y + 1; right === cols && row <= y + 12 && buf.getLine(row)?.isWrapped; row++) {
      if (mark(row - 1, cols - 1) !== id) break;
      let w = 0;
      while (w < cols && mark(row, w) === id) w++;
      if (!w) break;
      out.push({ row, x: 0, w });
      if (w < cols) break;
    }
    for (let row = y - 1; x === 0 && row >= 0 && row >= y - 12 && buf.getLine(row + 1)?.isWrapped; row--) {
      if (mark(row + 1, 0) !== id) break;
      let start = cols;
      while (start > 0 && mark(row, start - 1) === id) start--;
      if (start === cols) break;
      out.push({ row, x: start, w: cols - start });
      if (start > 0) break;
    }
    return out;
  }

  private async provideLinks(y: number) {
    // A link can run over several rows: wrapped by the terminal, or broken at the right edge by a program
    // such as Claude Code (which goes on, indented, on the next row). Read the rows it spans as one string,
    // remembering which cell each character came from, so every piece of the link opens all of it.
    const buf = this.term.buffer.active;
    const cols = this.term.cols;
    const rowText = (r: number) => buf.getLine(r)?.translateToString(true) ?? '';
    const continues = (r: number) => {
      const next = buf.getLine(r + 1);
      if (!next) return false;
      if (next.isWrapped) return true;
      const t = rowText(r);
      return t.length >= cols - 2 && /[\w\/.\-~%#@+=&?:]$/.test(t) && /^\s*[\w\/.\-~%#@+=&?]/.test(rowText(r + 1));
    };
    let first = y - 1; let last = y - 1;
    while (first > 0 && y - 1 - first < 8 && continues(first - 1)) first--;
    while (last - (y - 1) < 8 && continues(last)) last++;
    let text = '';
    const cells: { x: number; y: number }[] = [];
    // Where a row a program broke itself was joined to the one above. That is a guess: the row may as well
    // have ended between two words, so file names are looked for both ways (see `apart` below).
    const guessed: number[] = [];
    for (let r = first; r <= last; r++) {
      const line = buf.getLine(r);
      if (!line) break;
      const soft = !!buf.getLine(r + 1)?.isWrapped && r < last;
      const t = line.translateToString(!soft);
      const from = r > first && !line.isWrapped ? t.length - t.trimStart().length : 0; // drop the indent of a broken line
      if (r > first && !line.isWrapped) guessed.push(text.length);
      for (let i = from; i < t.length; i++) { text += t[i]; cells.push({ x: i + 1, y: r + 1 }); }
    }
    if (!text.trim()) return undefined;
    // The part of a link on the hovered row; null if the link does not touch it.
    const onRow = (i: number, len: number) => {
      let a = -1; let b = -1;
      for (let k = i; k < i + len; k++) if (cells[k]?.y === y) { if (a < 0) a = k; b = k; }
      return a < 0 ? null : { start: { x: cells[a].x, y }, end: { x: cells[b].x, y } };
    };
    // Its parts on the other rows, underlined along with it while the pointer is on it.
    const elsewhere = (i: number, len: number) => {
      const rows = new Map<number, { a: number; b: number }>();
      for (let k = i; k < i + len; k++) {
        const c = cells[k];
        if (!c || c.y === y) continue;
        const r = rows.get(c.y);
        if (r) { r.a = Math.min(r.a, c.x); r.b = Math.max(r.b, c.x); } else rows.set(c.y, { a: c.x, b: c.x });
      }
      const pieces = [...rows].map(([row, r]) => ({ row: row - 1, x: r.a - 1, w: r.b - r.a + 1 }));
      return { hover: () => this.underline(pieces), leave: () => this.underline([]) };
    };
    const links: any[] = [];
    const url = /https?:\/\/[^\s"'<>)\]]+/g;
    // Only file lookup can validate a guessed join. URLs must stop at real line breaks, both for hover
    // and for the destination ⌘-click opens.
    const boundaries = [0, ...guessed, text.length];
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const start = boundaries[i];
      for (const m of text.slice(start, boundaries[i + 1]).matchAll(url)) {
        const href = m[0].replace(/[.,;:]+$/, '');
        const at = start + m.index;
        const range = onRow(at, href.length);
        if (!range) continue;
        links.push({
          range, text: href, ...elsewhere(at, href.length),
          activate: (ev: MouseEvent) => { if (ev.metaKey) api.app.openExternal(href); else useStore.getState().showToast('Hold ⌘ and click to open the link'); },
        });
      }
    }
    const cwd = this.cwd();
    const SUFFIX = String.raw`(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)?`;
    const pathRe = new RegExp(String.raw`(?:file:\/\/)?(?:~|\.{1,2})?(?:\/[\w.@+\-%]+)+${SUFFIX}|[\w.@+\-]+(?:\/[\w.@+\-]+)+${SUFFIX}|[\w@+\-][\w.@+\-]*\.[A-Za-z]\w{0,7}${SUFFIX}`, 'g');
    // What resolves from this folder, or is written out in full, is looked for on disk. The rest of what an agent
    // writes (a path from some other folder of the project, a bare name, a name with spaces) is found in the list of
    // the project's files (termFiles.ts). Where two readings overlap, the longer one is the file that was meant.
    const pane = useStore.getState().panes[this.id];
    const index = await projectIndex((pane?.kind === 'terminal' && pane.gitRoot) || cwd).catch(() => null);
    type Found = { at: number; len: number; path: string; line?: number; col?: number };
    /** The files `text` names, by where in it they are named. */
    const filesIn = async (text: string): Promise<Found[]> => {
      const candidates: { raw: string; at: number; path: string; line?: number; col?: number }[] = [];
      let m: RegExpExecArray | null;
      pathRe.lastIndex = 0;
      while ((m = pathRe.exec(text)) && candidates.length < 12) {
        if (/^https?:?$/.test(m[0]) || text.slice(Math.max(0, m.index - 3), m.index).includes('://') && !m[0].startsWith('file:')) continue;
        const t = fileTarget(m[0], cwd);
        if (t) candidates.push({ raw: m[0], at: m.index, ...t });
      }
      const spaced = spacedPaths(text).map((sp) => ({ at: sp.at, raw: sp.raw, path: joinPath(cwd, sp.raw) }));
      const mentions = index ? findMentions(text, index, appInfo.home) : [];
      const [stats, spacedStats, there] = await Promise.all([
        Promise.all(candidates.map((c) => api.fs.stat(c.path))),
        Promise.all(spaced.map((sp) => api.fs.stat(sp.path))),
        Promise.all(mentions.map((mention) => api.fs.stat(mention.path))),
      ]);
      const found: Found[] = [];
      candidates.forEach((c, i) => { if (stats[i].exists && !stats[i].dir) found.push({ at: c.at, len: c.raw.length, path: c.path, line: c.line, col: c.col }); });
      spaced.forEach((sp, i) => { if (spacedStats[i].exists && !spacedStats[i].dir) found.push({ at: sp.at, len: sp.raw.length, path: sp.path }); });
      mentions.forEach((mention, i) => { if (there[i].exists && !there[i].dir) found.push(mention); });
      return found;
    };
    const files = await filesIn(text);
    if (guessed.length) {
      // The other way to read rows a program broke: each as a line of its own, so a name that ends one row is not
      // run into the word that starts the next ("notes/plan.md" + "and"). A name found this way lies within one
      // row, and its place in the joined text is the same less the line breaks put in before it.
      let apart = '';
      guessed.forEach((at, i) => { apart += `${text.slice(i ? guessed[i - 1] : 0, at)}\n`; });
      apart += text.slice(guessed[guessed.length - 1]);
      for (const f of await filesIn(apart)) {
        const before = apart.slice(0, f.at).split('\n').length - 1;
        if (!apart.slice(f.at, f.at + f.len).includes('\n')) files.push({ ...f, at: f.at - before });
      }
    }
    const taken: { at: number; len: number }[] = [];
    for (const f of files.sort((a, b) => b.len - a.len)) {
      if (taken.some((t) => f.at < t.at + t.len && t.at < f.at + f.len)) continue;
      const range = onRow(f.at, f.len);
      if (!range) continue;
      taken.push(f);
      links.push({
        range, text: text.slice(f.at, f.at + f.len), ...elsewhere(f.at, f.len),
        activate: (ev: MouseEvent) => {
          if (ev.metaKey) useStore.getState().openFile(f.path, f.line ? { line: f.line, col: f.col } : undefined);
          else useStore.getState().showToast('Hold ⌘ and click to open the file');
        },
      });
    }
    return links.length ? links : undefined;
  }

  /** The pane is going but the terminal is not: it is on its way to another tab, where a new pane takes it up
   *  (`takeParked`). Its shell and its screen carry on meanwhile. `input` is what the command input held. */
  park(input: string) {
    if (this.disposed) return;
    this.setGpu(false);
    this.resumedInput = input;
    this.inputText = null; this.onEarlyInput = null; this.wantInput = null; this.inputEl = null;
    // A pane that never comes for it leaves nothing running unseen.
    this.parked = window.setTimeout(() => this.dispose(), 3000);
  }
  unpark() {
    if (this.disposed || this.parked === undefined) return false;
    window.clearTimeout(this.parked);
    this.parked = undefined;
    return true;
  }

  dispose() {
    if (this.disposed) return;
    this.setGpu(false);
    this.disposed = true;
    this.linkGen++;
    window.clearTimeout(this.parked);
    this.underline([]);
    window.clearInterval(this.tick);
    window.clearTimeout(this.settle);
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.uncarry();
    sessions.delete(this.id);
    api.pty.kill(this.id);
    this.term.dispose();
    this.host.remove();
  }
}
