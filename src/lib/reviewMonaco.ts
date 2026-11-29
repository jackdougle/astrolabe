// Draws the changes waiting to be looked at (review.ts) in the raw view and in code: added lines tinted green,
// the lines they replaced in red above them, and Keep / Undo at the top right of each change.
import type * as monacoNs from 'monaco-editor';
import { monaco } from './monaco';
import { keep, spans, subscribe, undo } from './review';
import type { Span } from './review';

type Editor = monacoNs.editor.IStandaloneCodeEditor;

/** The room above each change that its Keep and Undo sit in. */
const HEAD = 32;

export function attachReview(editor: Editor): () => void {
  const marks = editor.createDecorationsCollection();
  let zones: string[] = [];
  let pills: { widget: monacoNs.editor.IOverlayWidget; node: HTMLElement; span: Span; above: number; room: boolean }[] = [];
  let drawn = '';

  /** A block of lines that are not in the text: the old ones, in red. They are set and wrapped as the editor's own
   *  lines are (same font, same width in characters, same places a line may break, continuation lines indented as
   *  far as the line's start), so the words an old and a new line share end their rows at the same places. */
  const block = (lines: string[], cls: string) => {
    const node = document.createElement('div');
    node.className = `rv-zone ${cls}`;
    editor.applyFontInfo(node);
    const columns = editor.getLayoutInfo().wrappingColumn;
    const tab = editor.getModel()?.getOptions().tabSize ?? 4;
    const after = editor.getOption(monaco.editor.EditorOption.wordWrapBreakAfterCharacters);
    const before = editor.getOption(monaco.editor.EditorOption.wordWrapBreakBeforeCharacters);
    for (const line of lines) {
      const row = document.createElement('div');
      let indent = 0;
      for (const ch of /^[ \t]*/.exec(line)![0]) indent += ch === '\t' ? tab - (indent % tab) : 1;
      // In characters (ch): the editor counts its wrapping width in characters, and a character's real width can differ
      // a little from the one it reports. The editor counts the space a row breaks at as part of the row; the browser
      // lets it hang past the edge, so the row is one character narrower.
      row.style.cssText = `max-width:${columns > 1 ? `calc(${columns - 1}ch + 0.2px)` : 'none'};padding-left:${indent}ch;text-indent:-${indent}ch`;
      let run = '';
      const flush = () => { if (run) { row.append(run); run = ''; } };
      for (const ch of line || ' ') {
        if (before.includes(ch) && run) { flush(); row.append(document.createElement('wbr')); }
        // The browser would break after a hyphen; the editor does not.
        run += ch === '-' ? '-\u2060' : ch;
        if (after.includes(ch) && ch !== ' ' && ch !== '\t') { flush(); row.append(document.createElement('wbr')); }
      }
      flush();
      node.append(row);
    }
    return node;
  };
  /** How tall it will be at the editor's width, lines wrapped as the editor wraps them. */
  const heightOf = (node: HTMLElement) => {
    const info = editor.getLayoutInfo();
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;visibility:hidden;left:-9999px;top:0;width:${Math.max(40, info.contentWidth)}px`;
    editor.applyFontInfo(probe);
    probe.append(node);
    editor.getDomNode()?.append(probe);
    const h = node.offsetHeight;
    probe.remove();
    return h;
  };
  const button = (label: string, cls: string, run: () => void) => {
    const el = document.createElement('button');
    el.className = cls; el.textContent = label; el.type = 'button';
    el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); run(); editor.focus(); });
    return el;
  };

  const place = () => {
    const height = editor.getLayoutInfo().height;
    const scroll = editor.getScrollTop();
    const model = editor.getModel();
    for (const p of pills) {
      const last = model?.getLineCount() ?? 1;
      const line = Math.min(p.span.start, last);
      // Below the last line when the change sits past the end of the file.
      const top = (p.span.start > last ? editor.getBottomForLineNumber(last) : editor.getTopForLineNumber(line) - p.above) - scroll;
      // In the strip made for it, or else just over the end of the line above.
      p.node.style.top = `${p.room ? top + 3 : top - p.node.offsetHeight - 2}px`;
      p.node.style.display = top < -4 || top > height - 12 ? 'none' : '';
    }
  };

  const clear = () => {
    marks.clear();
    if (zones.length) editor.changeViewZones((acc) => { zones.forEach((id) => acc.removeZone(id)); });
    zones = [];
    pills.forEach((p) => editor.removeOverlayWidget(p.widget));
    pills = [];
    drawn = '';
  };

  const draw = () => {
    const model = editor.getModel();
    const list = model ? spans(model) : [];
    const width = editor.getLayoutInfo().contentWidth;
    // The buttons sit over the end of the line above a change when its words stop short of them, and only otherwise
    // get a strip of their own, so the text keeps its spacing.
    const info = editor.getLayoutInfo();
    const lh = editor.getOption(monaco.editor.EditorOption.lineHeight);
    let pillWidth = 130;
    if (model && list.length) {
      const probe = document.createElement('div');
      probe.className = 'rv-actions rv-pill';
      probe.style.visibility = 'hidden';
      probe.append(button('Accept', 'rv-keep', () => {}), button('Reject', 'rv-undo', () => {}));
      editor.getDomNode()?.append(probe);
      pillWidth = probe.offsetWidth || pillWidth;
      probe.remove();
    }
    const left = info.width - 14 - pillWidth - 10;
    const endOf = (line: number) => info.contentLeft + editor.getOffsetForColumn(line, model!.getLineMaxColumn(line));
    const rows = (line: number) => Math.round((editor.getBottomForLineNumber(line) - editor.getTopForLineNumber(line)) / lh);
    const needsRoom = (s: Span) => {
      const line = Math.min(s.start - 1, model!.getLineCount());
      if (line < 1) return true;
      // The buttons are a little taller than a line: the last row of the line above, and the row above that.
      if (endOf(line) > left || rows(line) > 1) return true;
      return line > 1 && endOf(line - 1) > left;
    };
    const rooms = list.map((s) => (model ? needsRoom(s) : true));
    const sig = list.map((s, i) => `${s.id}:${s.start}-${s.end}:${s.old.length}:${rooms[i] ? 1 : 0}`).join(';') + `|${model?.uri.toString() ?? ''}|${width}`;
    if (sig === drawn) { place(); return; }
    clear();
    if (!model || !list.length) return;
    drawn = sig;
    const last = model.getLineCount();
    marks.set(list.filter((s) => s.end >= s.start).map((s) => ({
      range: { startLineNumber: s.start, startColumn: 1, endLineNumber: s.end, endColumn: 1 },
      options: { isWholeLine: true, className: 'rv-add', linesDecorationsClassName: 'rv-add-bar', overviewRuler: { color: '#3fb95088', position: monaco.editor.OverviewRulerLane.Full } },
    })));
    const above = new Map<string, number>();
    editor.changeViewZones((acc) => {
      for (const [i, s] of list.entries()) {
        const head = rooms[i] ? HEAD : 0;
        const before = Math.min(last, s.start - 1);
        // Above each change, a strip for its buttons, and under that the old lines.
        const top = document.createElement('div');
        const old = s.old.length ? block(s.old, 'rv-old') : null;
        const oldHeight = old ? heightOf(old) : 0;
        if (old) { old.style.marginTop = `${head}px`; old.style.height = `${oldHeight}px`; top.append(old); }
        const margin = document.createElement('div');
        if (old) {
          const bar = document.createElement('div');
          bar.className = 'rv-old-bar';
          bar.style.cssText = `left:${editor.getLayoutInfo().decorationsLeft}px;top:${head}px;height:${oldHeight}px`;
          margin.append(bar);
        }
        if (head + oldHeight) zones.push(acc.addZone({ afterLineNumber: before, heightInPx: head + oldHeight, domNode: top, marginDomNode: margin, suppressMouseDown: true }));
        above.set(s.id, head + oldHeight);
      }
    });
    for (const [i, s] of list.entries()) {
      const node = document.createElement('div');
      node.className = 'rv-actions rv-pill';
      node.dataset.change = s.id;
      node.append(button('Accept', 'rv-keep', () => keep(model, s.id)), button('Reject', 'rv-undo', () => undo(model, s.id)));
      const widget: monacoNs.editor.IOverlayWidget = { getId: () => `astrolabe.review.${s.id}`, getDomNode: () => node, getPosition: () => null };
      editor.addOverlayWidget(widget);
      pills.push({ widget, node, span: s, above: above.get(s.id) ?? 0, room: rooms[i] });
    }
    place();
  };

  let frame = 0;
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };
  const subs = [
    editor.onDidChangeModel(later), editor.onDidScrollChange(place), editor.onDidLayoutChange(later), editor.onDidContentSizeChange(place),
  ];
  const off = subscribe(later);
  later();
  return () => { off(); subs.forEach((s) => s.dispose()); cancelAnimationFrame(frame); clear(); };
}

/** Scrolls to the next change after the caret (or the first), and puts the caret on it. */
export function revealNext(editor: Editor, back = false) {
  const model = editor.getModel();
  const list = model ? spans(model) : [];
  if (!model || !list.length) return;
  const line = editor.getPosition()?.lineNumber ?? 1;
  const next = back ? [...list].reverse().find((s) => s.start < line) ?? list[list.length - 1] : list.find((s) => s.start > line) ?? list[0];
  const at = Math.min(next.start, model.getLineCount());
  editor.setPosition({ lineNumber: at, column: 1 });
  editor.revealLineInCenterIfOutsideViewport(at);
}
