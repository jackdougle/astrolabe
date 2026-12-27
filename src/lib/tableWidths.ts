// How wide the columns of a note's tables have been dragged (richTables.ts). Markdown has nowhere to write a column's
// width, so the widths are kept here, by the note's path, and the file is left alone. Within a note a table is known
// by the words of its header row (and, among tables with the same ones, by which it is).
const KEY = 'astrolabe.tableWidths';
const MOST = 500; // notes; the ones changed longest ago go first

/** For each table that has been given widths, each column's, in ems of the table's own text (so they follow the notes size). */
export type Widths = Record<string, number[]>;

function all(): Record<string, Widths> {
  try { const got = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return got && typeof got === 'object' && !Array.isArray(got) ? got : {}; } catch { return {}; }
}
function put(notes: Record<string, Widths>) { try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch { /* full: they last until the note is closed */ } }

export function keptWidths(path: string): Widths {
  const note = all()[path];
  return note && typeof note === 'object' ? Object.fromEntries(Object.entries(note).filter(([, w]) => Array.isArray(w) && w.length > 0 && w.every((n) => Number.isFinite(n) && n > 0))) : {};
}

const listeners = new Set<(path: string, here: boolean) => void>();
/** Called when someone has dragged a column of a note, so that every view of the note shows the same: with `here`, in
 *  this window; without it, in another, whose text may not be the same as this one's yet. */
export function onWidths(fn: (path: string, here: boolean) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function tellWidths(path: string) { for (const fn of listeners) fn(path, true); }
window.addEventListener('storage', (e) => { if (e.key === KEY) for (const path of Object.keys(all())) for (const fn of listeners) fn(path, false); });

export function keepWidths(path: string, widths: Widths) {
  const notes = all();
  if (JSON.stringify(notes[path] ?? {}) === JSON.stringify(widths)) return;
  delete notes[path];
  if (Object.keys(widths).length) notes[path] = widths; // last, as the one changed latest
  for (const old of Object.keys(notes).slice(0, Math.max(0, Object.keys(notes).length - MOST))) delete notes[old];
  put(notes);
}

/** A note, or a folder of them, was renamed or moved. */
export function moveWidths(from: string, to: string) {
  const notes = all();
  const moved = Object.keys(notes).filter((path) => path === from || path.startsWith(`${from}/`));
  if (!moved.length) return;
  for (const path of moved) { notes[to + path.slice(from.length)] = notes[path]; delete notes[path]; }
  put(notes);
}
