// Footnotes in the raw view go with their numbers, as they do rendered (richFootnotes.ts): deleting a footnote
// ("[^1]: words", with any lines indented under it) deletes its numbers in the text, and deleting the last number
// deletes its footnote. The second deletion joins the first in the undo history, so one ⌘Z brings both back.
// Only a deletion that takes a whole number or a footnote's "[^1]:" at once counts (a selection, a line deleted or
// cut, a word deleted), so changing a label one character at a time never deletes anything.
import type * as monacoNs from 'monaco-editor';

type Editor = monacoNs.editor.IStandaloneCodeEditor;
const DEF = /^ {0,3}\[\^([^\]\s]+)\]:/;
const same = (l: string) => l.toLowerCase();

function labelsIn(text: string) {
  const refs = new Map<string, number>();
  const defs = new Set<string>();
  for (const line of text.split('\n')) {
    const d = DEF.exec(line);
    if (d) defs.add(same(d[1]));
    for (const m of line.slice(d ? d[0].length : 0).matchAll(/(?<!\\)\[\^([^\]\s]+)\](?!:)/g)) refs.set(same(m[1]), (refs.get(same(m[1])) ?? 0) + 1);
  }
  return { refs, defs };
}

export function attachRawFootnotes(editor: Editor, active: () => boolean, busy: () => boolean): () => void {
  let prev = editor.getModel()?.getValue() ?? '';
  // Some deletions (a line deleted with ⇧⌘K, a cut) close their own undo step, so the deletion made here would be a
  // step of its own. ⌘Z and ⇧⌘Z then take both steps at once: `pair` is the text's version before and after it.
  let pair: { model: monacoNs.editor.ITextModel; before: number; after: number; undone?: number } | null = null;
  const subs = [
    editor.onKeyDown((e) => {
      const model = editor.getModel();
      if (!pair || pair.model !== model || !e.metaKey || e.ctrlKey || e.altKey || e.keyCode !== 56 /* KeyZ */) return;
      const v = model.getAlternativeVersionId();
      if (!e.shiftKey && v === pair.after) {
        e.preventDefault(); e.stopPropagation();
        void model.undo();
        if (model.getAlternativeVersionId() === pair.before) void model.undo();
        pair.undone = model.getAlternativeVersionId();
      } else if (e.shiftKey && v === pair.undone) {
        e.preventDefault(); e.stopPropagation();
        void model.redo();
        if (model.getAlternativeVersionId() === pair.before) void model.redo();
        pair.undone = undefined;
        pair.after = model.getAlternativeVersionId();
      }
    }),
    editor.onDidChangeModel(() => { prev = editor.getModel()?.getValue() ?? ''; }),
    editor.onDidChangeModelContent((e) => {
      const model = editor.getModel();
      if (!model) return;
      const was = prev;
      prev = model.getValue();
      if (e.isUndoing || e.isRedoing || e.isFlush || !active() || busy() || model.getLanguageId() !== 'markdown' || !editor.hasTextFocus()) return;
      const cut = e.changes.map((c) => was.slice(c.rangeOffset, c.rangeOffset + c.rangeLength)).join('\n');
      if (!cut.includes('[^')) return;
      const a = labelsIn(was);
      const b = labelsIn(prev);
      const whole = (l: string) => new RegExp(`\\[\\^${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'i').test(cut);
      const lostRefs = [...a.refs.keys()].filter((l) => !b.refs.has(l) && b.defs.has(l) && whole(l));
      const lostDefs = [...a.defs].filter((l) => !b.defs.has(l) && b.refs.has(l) && whole(l));
      if (!lostRefs.length && !lostDefs.length) return;
      const lines = model.getLinesContent();
      const ops: monacoNs.editor.IIdentifiedSingleEditOperation[] = [];
      for (let i = 0; i < lines.length; i++) {
        const d = DEF.exec(lines[i]);
        if (d && lostRefs.includes(same(d[1]))) {
          // The footnote, the lines indented under it, and one blank line beside it.
          let end = i;
          while (end + 1 < lines.length && (/^(\t| {4})/.test(lines[end + 1]) || (!lines[end + 1].trim() && end + 2 < lines.length && /^(\t| {4})/.test(lines[end + 2])))) end++;
          let start = i;
          if (end + 1 < lines.length && !lines[end + 1].trim()) end++;
          else if (start > 0 && !lines[start - 1].trim()) start--;
          ops.push(end + 1 < lines.length
            ? { range: { startLineNumber: start + 1, startColumn: 1, endLineNumber: end + 2, endColumn: 1 }, text: '' }
            : { range: { startLineNumber: Math.max(1, start), startColumn: start > 0 ? lines[start - 1].length + 1 : 1, endLineNumber: end + 1, endColumn: lines[end].length + 1 }, text: '' });
          i = end;
          continue;
        }
        const from = d ? d[0].length : 0;
        for (const m of lines[i].slice(from).matchAll(/(?<!\\)\[\^([^\]\s]+)\](?!:)/g)) {
          if (!lostDefs.includes(same(m[1]))) continue;
          const col = from + m.index! + 1;
          ops.push({ range: { startLineNumber: i + 1, startColumn: col, endLineNumber: i + 1, endColumn: col + m[0].length }, text: '' });
        }
      }
      if (!ops.length) return;
      // Straight after, with no stop between, so it joins the deletion that caused it in one undo step.
      queueMicrotask(() => {
        if (editor.getModel() !== model || model.isDisposed()) return;
        const before = model.getAlternativeVersionId();
        model.pushEditOperations(editor.getSelections(), ops, () => null);
        pair = { model, before, after: model.getAlternativeVersionId() };
      });
    }),
  ];
  return () => subs.forEach((s) => s.dispose());
}
