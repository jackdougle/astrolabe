import { api } from './api';

export interface FontInfo { family: string; category: string }
let catalogue: Promise<FontInfo[]> | null = null;
export function googleFonts() { return (catalogue ??= api.fonts.list().then(trimFonts)); }

// The full Google Fonts catalogue is about 2,000 families, a quarter of them another family's variant under its own
// name: "Roboto Condensed", "Playfair Display SC", "Noto Sans Bengali", "Rubik Beastly", "Kalnia Glaze". A family
// whose name is another family's plus more words is left out, unless what follows is a different kind of face (Mono,
// Sans, Serif, Slab, Display, Text, Code), as in "Roboto Mono" or "IBM Plex Serif". Barcodes and icon sets go too.
const DISTINCT = new Set(['Mono', 'Sans', 'Serif', 'Slab', 'Display', 'Text', 'Code', 'Coding', 'Garamond', 'Next']);
const UNUSABLE = /Barcode|Material Icons|Material Symbols|Emoji|Linefont|Redacted|^Flow (Block|Circular|Rounded)$|^Wavefont$|\bIcons\b/;
function trimFonts(list: FontInfo[]): FontInfo[] {
  const names = new Set(list.map((f) => f.family));
  return list.filter((f) => {
    if (BUNDLED[f.family]) return true;
    if (UNUSABLE.test(f.family)) return false;
    const words = f.family.split(' ');
    for (let i = words.length - 1; i > 0; i--) if (names.has(words.slice(0, i).join(' '))) return DISTINCT.has(words[i]);
    return true;
  });
}

/** Which font picker: notes text, note headings, or the terminal and code. */
export type FontSlot = 'notes' | 'headings' | 'code' | 'agent';
const RECENT_KEY = 'astrolabe.recentFonts';
/** The fonts last chosen for a picker, latest first ('' is the built-in one). */
export function recentFonts(slot: FontSlot): string[] {
  try { const all = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}'); return Array.isArray(all[slot]) ? all[slot].filter((f: unknown) => typeof f === 'string') : []; } catch { return []; }
}
export function noteRecentFont(slot: FontSlot, family: string) {
  try {
    const all = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}');
    all[slot] = [family, ...recentFonts(slot).filter((f) => f !== family)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(all));
  } catch { /* nothing kept */ }
}

/** Families that ship with the app, by the name the catalogue knows them under, and the bundled face each one is drawn in.
 *  These work offline and are never fetched. */
export const BUNDLED: Record<string, string> = { 'Atkinson Hyperlegible Next': 'Atkinson Hyperlegible Next Variable' };
/** The CSS family a chosen font is drawn in. */
export const faceOf = (family: string) => BUNDLED[family] ?? family;

const loaded = new Map<string, Promise<boolean>>();
/** Fetches a Google Fonts family (regular, bold and their italics where the family has them). A bundled family only has its file read. */
export function loadGoogleFont(family: string): Promise<boolean> {
  let p = loaded.get(family);
  if (!p && BUNDLED[family]) {
    const face = BUNDLED[family];
    p = Promise.all([document.fonts.load(`500 14px "${face}"`), document.fonts.load(`italic 500 14px "${face}"`)]).then(() => document.fonts.check(`500 14px "${face}"`), () => false);
    loaded.set(family, p);
  }
  if (!p) {
    p = new Promise<boolean>((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(family).replace(/%20/g, '+')}:400,400i,500,500i,600,600i,700,700i,800,800i&display=swap`;
      link.onload = () => {
        Promise.all([document.fonts.load(`400 14px "${family}"`), document.fonts.load(`500 14px "${family}"`), document.fonts.load(`700 14px "${family}"`)])
          .then(() => resolve(document.fonts.check(`400 14px "${family}"`)), () => resolve(false));
      };
      link.onerror = () => { loaded.delete(family); resolve(false); };
      document.head.appendChild(link);
    });
    loaded.set(family, p);
  }
  return p;
}

export const SYSTEM = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
/** Text of rendered notes: SF Pro unless a family was chosen. */
export function applyNotesFont(family: string) {
  document.documentElement.style.setProperty('--notes', family ? `"${faceOf(family)}", ${SYSTEM}` : SYSTEM);
}
/** The AI sidebar's text: the interface's sans unless a family was chosen. */
export const UI_SANS = '"Instrument Sans Variable", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
export function applyAgentFont(family: string) {
  document.documentElement.style.setProperty('--agent', family ? `"${faceOf(family)}", ${UI_SANS}` : UI_SANS);
}
/** Headings of rendered notes: Literata unless a family was chosen. */
export function applyHeadingFont(family: string) {
  document.documentElement.style.setProperty('--notes-heading', family ? `"${faceOf(family)}", "Literata Variable", Georgia, serif` : '"Literata Variable", Georgia, serif');
}
