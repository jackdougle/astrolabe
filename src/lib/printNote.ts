// ⌘P in a note: the note laid out as a page, in the fonts it is rendered in, set the way a Google Doc prints (US
// Letter, one-inch margins, 11pt text, headings at Docs' sizes), made into a PDF that opens in a preview window of its
// own (electron/main.ts), with print and save buttons. Black on white unless the `printInTheme` setting is on.
// The note is rendered afresh, out of sight, so it prints the same from the raw view and with every toggle open.
import { basename } from './api';
import { api } from './api';
import { loadFile, monaco } from './monaco';
import { useStore } from './store';
import { mountRich } from './richMarkdown';

let busy = false;

export async function printNote(path: string) {
  if (busy) return;
  busy = true;
  let done = () => { busy = false; };
  try {
    const entry = await loadFile(path);
    if ('error' in entry) return;
    const sheet = document.createElement('div');
    sheet.className = `print-sheet${useStore.getState().settings.printInTheme ? ' is-themed' : ''}`;
    const themed = useStore.getState().settings.printInTheme;
    document.documentElement.classList.toggle('print-themed', themed);
    // In the theme the ground reaches the paper's edge: no page margin, the sheet carries the inch on every page instead.
    const pageRule = themed ? Object.assign(document.createElement('style'), { textContent: '@page { margin: 0; }' }) : null;
    if (pageRule) document.head.append(pageRule);
    const title = document.createElement('h1');
    title.className = 'print-title';
    title.textContent = basename(path).replace(/\.(md|markdown|mdx|txt)$/i, '');
    const root = document.createElement('div');
    sheet.append(title, root);
    document.body.append(sheet);
    // A copy of the text, so putting the footnotes in order for the page leaves the file as it is.
    const copy = monaco.editor.createModel(entry.model.getValue(), 'markdown', entry.model.uri.with({ query: `print${Date.now()}` }));
    const note = await mountRich(root, copy, () => {});
    note.sortFootnotes();
    done = () => { note.destroy(); copy.dispose(); sheet.remove(); pageRule?.remove(); document.documentElement.classList.remove('print-themed'); document.body.classList.remove('is-printing'); busy = false; };
    root.querySelector<HTMLElement>('.rich')?.setAttribute('contenteditable', 'false');
    // Pictures and fonts are in before the page is laid out.
    const pictures = [...sheet.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((ok) => { img.addEventListener('load', ok); img.addEventListener('error', ok); })));
    await Promise.race([Promise.all([document.fonts.ready, ...pictures]), new Promise((ok) => setTimeout(ok, 3000))]);
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    document.body.classList.add('is-printing');
    const w = window as unknown as { __printHold?: boolean; __printDone?: () => void };
    const name = title.textContent ?? 'Note';
    const res = api.app.printPreview ? await api.app.printPreview(name).catch((e) => ({ ok: false, error: String(e) })) : { ok: false, error: 'no preview' };
    // A main process from before the preview window (until the app is relaunched) has no handler: the system's print window, then.
    if (!res.ok) window.print(); // waits while the print window is open
    if (w.__printHold) { w.__printDone = done; done = () => {}; } // a test reads the page first (test/scenarios/print.mjs)
  } finally { done(); }
}
