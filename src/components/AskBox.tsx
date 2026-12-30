import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { askAgent, quoteOf } from '../lib/ask';
import { setQuote } from '../lib/agent';
import type { monaco } from '../lib/monaco';

// Text selected in a note brings up a small box under it for a question about that text. Click it (or press ⌥↩) and
// type; Enter adds the question and the passage to the AI sidebar's conversation, opening the sidebar (src/lib/agent.ts). Esc, or a
// question sent, puts the box away for that selection. While the box has the keyboard the passage stays marked.

/** A selection worth asking about: its text, its lines (raw view), and where it sits on screen. */
interface Picked { passage: string; lines?: [number, number]; range?: Range; left: number; top: number; bottom: number }

const HIGHLIGHT = 'astrolabe-ask';
const BOX_H = 34;
const BOX_W = 320;

export function AskBox({ editor, rich, rendered, loaded, path, active, toNote, linesOf }: {
  editor: React.RefObject<monaco.editor.IStandaloneCodeEditor | null>; rich: React.RefObject<HTMLDivElement | null>;
  rendered: boolean; loaded: number; path: string; /** The editor has the keyboard. */ active: boolean; toNote: () => void;
  /** The file's lines a selection in the rendered view comes from. */
  linesOf: (range: Range) => [number, number] | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [typing, setTyping] = useState(false);
  const [question, setQuestion] = useState('');
  const held = useRef<Picked | null>(null);
  const typingRef = useRef(false);
  typingRef.current = typing;
  /** The passage the box was put away for: it stays away until the selection changes. */
  const dismissed = useRef<string | null>(null);

  const read = (): Picked | null => {
    if (rendered) {
      const sel = document.getSelection();
      const root = rich.current;
      if (!sel || sel.isCollapsed || !sel.rangeCount || !root || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
      const passage = sel.toString();
      if (!passage.trim()) return null;
      const range = sel.getRangeAt(0);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0);
      if (!rects.length) return null;
      const bottom = Math.max(...rects.map((r) => r.bottom));
      const last = rects.filter((r) => r.bottom > bottom - 4);
      return { passage, range, left: Math.min(...last.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)), bottom };
    }
    const ed = editor.current;
    const model = ed?.getModel();
    const sel = ed?.getSelection();
    if (!ed || !model || !sel || sel.isEmpty()) return null;
    const passage = model.getValueInRange(sel);
    if (!passage.trim()) return null;
    // A selection ending at the very start of a line does not take that line in.
    const endLine = sel.endColumn === 1 && sel.endLineNumber > sel.startLineNumber ? sel.endLineNumber - 1 : sel.endLineNumber;
    const end = sel.getEndPosition();
    const from = ed.getScrolledVisiblePosition({ lineNumber: end.lineNumber, column: end.lineNumber === sel.startLineNumber ? sel.startColumn : 1 });
    const to = ed.getScrolledVisiblePosition(end);
    const first = ed.getScrolledVisiblePosition(sel.getStartPosition());
    const dom = ed.getDomNode()?.getBoundingClientRect();
    if (!from || !to || !first || !dom) return null;
    return { passage, lines: [sel.startLineNumber, endLine], left: dom.left + from.left, top: dom.top + first.top, bottom: dom.top + to.top + to.height };
  };

  /** The selection as it goes to the agent. Worked out only when it is taken, not as the box follows it around. */
  const quoted = (p: Picked) => quoteOf(p.passage, path, editor.current?.getModel()?.getLinesContent() ?? [], p.range ? linesOf(p.range) : p.lines, !!p.range);

  /** Puts the box under the selection (over it when there is no room below), or away. */
  const place = () => {
    if (typingRef.current) return;
    const box = ref.current?.parentElement?.getBoundingClientRect();
    const p = active ? read() : null;
    if (!p || !box) { setAt(null); dismissed.current = null; return; }
    if (dismissed.current === p.passage) { setAt(null); return; }
    dismissed.current = null;
    const x = Math.max(8, Math.min(p.left - box.left - 4, box.width - BOX_W - 8));
    let y = p.bottom - box.top + 6;
    if (y + BOX_H > box.height - 8) y = p.top - box.top - BOX_H - 6;
    if (y < 4 || p.bottom < box.top || p.top > box.bottom) { setAt(null); return; }
    setAt((old) => (old && Math.abs(old.x - x) < 0.5 && Math.abs(old.y - y) < 0.5 ? old : { x, y }));
  };
  const placeRef = useRef(place);
  placeRef.current = place;

  useEffect(() => {
    // Not while the mouse is still choosing the text: the box comes up when the button is let go.
    let down = false;
    let timer = 0;
    const later = (ms = 90) => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (!down) placeRef.current(); }, ms); };
    const pane = ref.current?.parentElement;
    const press = (e: MouseEvent) => { if (e.button === 0 && !ref.current?.contains(e.target as Node)) { down = true; if (!typingRef.current) setAt(null); } };
    const release = () => { if (down) { down = false; later(0); } };
    const scrolled = () => later(0);
    const ed = editor.current;
    const carets = rendered ? null : ed?.onDidChangeCursorSelection(() => later());
    const scrolls = rendered ? null : ed?.onDidScrollChange(scrolled);
    if (rendered) document.addEventListener('selectionchange', later as () => void);
    pane?.addEventListener('mousedown', press, true);
    document.addEventListener('mouseup', release, true);
    pane?.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', scrolled);
    later(0);
    return () => {
      window.clearTimeout(timer); carets?.dispose(); scrolls?.dispose();
      document.removeEventListener('selectionchange', later as () => void);
      pane?.removeEventListener('mousedown', press, true);
      document.removeEventListener('mouseup', release, true);
      pane?.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', scrolled);
    };
  }, [rendered, loaded, path]);

  // The editor losing the keyboard (to anything but this box) puts the box away.
  useLayoutEffect(() => { if (!typing) place(); }, [active]);

  /** Takes the keyboard into the box, holding on to the passage and keeping it marked. */
  const start = () => {
    const p = read();
    if (!p) return;
    held.current = p;
    const css = (window as any).CSS;
    if (p.range && css?.highlights && (window as any).Highlight) css.highlights.set(HIGHLIGHT, new (window as any).Highlight(p.range.cloneRange()));
    setTyping(true);
    input.current?.focus();
  };
  const unmark = () => { (window as any).CSS?.highlights?.delete(HIGHLIGHT); };
  useEffect(() => unmark, []);

  /** Back to the note, the selection as it was, and the box away for that selection. */
  const back = () => {
    dismissed.current = held.current?.passage ?? null;
    held.current = null;
    unmark();
    setTyping(false);
    setAt(null);
    toNote();
  };

  // ⌘R (or ⌃⌘I) with text selected in this note takes the passage to the AI sidebar, to ask about it there.
  useEffect(() => {
    const grab = () => {
      if (!active) return;
      const p = read();
      if (p) { setQuote(quoted(p)); dismissed.current = p.passage; setAt(null); }
    };
    window.addEventListener('agent:grab', grab);
    return () => window.removeEventListener('agent:grab', grab);
  }, [active, rendered, path]);

  // ⌥↩ in the note goes to the box.
  useEffect(() => {
    if (!at || typing) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); start(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [at, typing]);

  // Always in the page (hidden when there is nothing to ask about), so it can find its pane.
  return (
    <div className={`ask-box${typing ? ' is-typing' : ''}`} ref={ref} style={at ? { left: at.x, top: at.y } : { display: 'none' }}
      onMouseDown={(e) => { if (!typing) { e.preventDefault(); e.stopPropagation(); start(); } }}>
      <input ref={input} className="ask-input" value={question} spellCheck={false} placeholder="Ask about this…"
        onChange={(e) => setQuestion(e.target.value)}
        onBlur={() => { if (!typingRef.current) return; held.current = null; unmark(); setTyping(false); window.setTimeout(() => placeRef.current(), 0); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); back(); }
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            const p = held.current;
            if (!p || !question.trim()) return;
            askAgent(question, quoted(p));
            setQuestion('');
            back();
          }
        }} />
      {!typing && <span className="ask-key">⌥↩</span>}
    </div>
  );
}
