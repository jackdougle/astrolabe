// What the AI sidebar's box remembers: the draft in it (so closing the sidebar or reloading the window does not lose
// it) and what was written there before, for ↑ and ↓ to step through: prompts that were sent, and drafts that were
// cleared or left for an earlier prompt. Kept across conversations and launches.

const DRAFT = 'astrolabe.agentDraft';
const PAST = 'astrolabe.agentPrompts';
const MOST = 200;

export function savedDraft() { try { return localStorage.getItem(DRAFT) ?? ''; } catch { return ''; } }
export function saveDraft(text: string) {
  try { if (text) localStorage.setItem(DRAFT, text); else localStorage.removeItem(DRAFT); } catch { /* full: keep going */ }
}

/** Earlier prompts and drafts, oldest first. */
export function past(): string[] {
  try {
    const got = JSON.parse(localStorage.getItem(PAST) ?? '[]');
    return Array.isArray(got) ? got.filter((p) => typeof p === 'string') : [];
  } catch { return []; }
}
/** Puts one at the newest end (the same words kept before move there). */
export function remember(text: string) {
  const words = text.trim();
  if (!words) return;
  try { localStorage.setItem(PAST, JSON.stringify([...past().filter((p) => p !== words), words].slice(-MOST))); } catch { /* full */ }
}
/** The first time, starts from what the conversation already holds. */
export function seedPast(sent: string[]) {
  try { if (localStorage.getItem(PAST) == null) for (const text of sent) remember(text); } catch {}
}

/** Steps through them for one box. The text in the box when stepping starts is the newest stop, so ↓ comes back to it,
 *  and changes made to a stop last until the walk ends. */
export function promptWalk() {
  let stops: string[] | null = null;
  let at = 0;
  let shown: string | null = null; // the stop last put in the box
  let fullest = ''; // the most the draft in the box has held
  const walk = {
    /** The text one stop back (-1) or on (1) from `now`, or null when there is none. */
    step(by: -1 | 1, now: string): string | null {
      if (!stops) {
        const before = past().filter((p) => p !== now.trim());
        if (by > 0 || !before.length) return null;
        stops = [...before, now];
        at = before.length;
      }
      if (at + by < 0 || at + by >= stops.length) return null;
      stops[at] = now;
      at += by;
      return (shown = fullest = stops[at]);
    },
    /** Whether the box still holds a stop as it was put there, so the arrows go on stepping from any of its rows. */
    untouched: (now: string) => stops != null && now === shown,
    /** The box was typed in. Emptied, the draft it held is kept (a word or less is not worth a stop, and an earlier
     *  prompt put there and not changed is kept already). */
    typed(now: string, was: string) {
      for (const text of [was, now]) if (text.length > fullest.length) fullest = text;
      if (now) return;
      const earlier = stops != null && at < stops.length - 1 && fullest === shown;
      if (!earlier && /\S\s+\S/.test(fullest)) remember(fullest);
      walk.end();
    },
    /** The walk is over (sent, emptied, or the box is going): a draft left at its end is kept. */
    end() {
      if (stops && at < stops.length - 1) remember(stops[stops.length - 1]);
      stops = shown = null;
      fullest = '';
    },
  };
  return walk;
}
