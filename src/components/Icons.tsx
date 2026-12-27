import { ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { LOGOS } from './logos';

const P: Record<string, ReactNode> = {
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  graph: <><circle cx="4" cy="11.6" r="1.6" /><circle cx="12.2" cy="11" r="1.6" /><circle cx="8.4" cy="4.3" r="1.8" /><path d="M4.9 10.2l2.5-4.2M9.3 5.9l2.1 3.6M5.6 11.5l5-.4" /></>,
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  // Two sheets, one over the other: copy.
  copy: <><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" /><path d="M10.5 3.5V3.2c0-.7-.5-1.2-1.2-1.2H4.2C3.5 2 3 2.5 3 3.2v6.6c0 .7.5 1.2 1.2 1.2h.3" /></>,
  pencil: <path d="M10.6 3.2l2.2 2.2-7.3 7.3-2.8.6.6-2.8 7.3-7.3zM9.3 4.5l2.2 2.2" />,
  trash: <path d="M3 4.5h10M6.5 4.5V3.2c0-.4.3-.7.7-.7h1.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.2c0 .5.5.8 1 .8h3.8c.5 0 1-.3 1-.8l.6-8.2M6.9 7v4.2M9.1 7v4.2" />,
  // The AI sidebar: a panel on the right with a four-point spark in it.
  agent: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M9.5 3v10" /><path d="M5.6 5.6c.25 1.2.55 1.5 1.75 1.75-1.2.25-1.5.55-1.75 1.75-.25-1.2-.55-1.5-1.75-1.75 1.2-.25 1.5-.55 1.75-1.75z" /></>,
  send: <path d="M8 13V3.5M4 7.3 8 3.3l4 4" />,
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1.2" />,
  // A page under a magnifier: open a file by its name.
  quickOpen: <><path d="M12 6.6V5.5l-3-3H4.5a.5.5 0 0 0-.5.5v10a.5.5 0 0 0 .5.5h2.2" /><path d="M9 2.5v3h3" /><circle cx="10" cy="10.4" r="2.3" /><path d="M11.7 12.1l1.9 1.9" /></>,
  // A page with a pencil across its corner: a new note.
  note: <><path d="M7.4 2.5H4a.5.5 0 0 0-.5.5v10a.5.5 0 0 0 .5.5h7.5a.5.5 0 0 0 .5-.5V9" /><path d="M11.6 2.3a1.2 1.2 0 0 1 1.7 1.7L8.6 8.7l-2.2.5.5-2.2z" /></>,
  tabs: <path d="M3 4.5h10M3 8h10M3 11.5h10" />,
  files: <><path d="M2.5 4.5a1 1 0 0 1 1-1h3l1.2 1.5h4.8a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" /></>,
  search: <><circle cx="7" cy="7" r="3.8" /><path d="M10 10l3.2 3.2" /></>,
  chevron: <path d="M6 4l4 4-4 4" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  flag: <path d="M4 14V2.5M4 3h7.5l-1.8 2.75L11.5 8.5H4" />,
  bolt: <path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z" />,
  // Lucide "brain" (ISC licence), on a 24 grid scaled to this 16 box: a thinking model.
  brain: <g transform="scale(0.6667)" strokeWidth="2"><path d="M12 18V5" /><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4" /><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5" /><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77" /><path d="M18 18a4 4 0 0 0 2-7.464" /><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517" /><path d="M6 18a4 4 0 0 1-2-7.464" /><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77" /></g>,
  splitRight: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M8 3v10" /></>,
  splitDown: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M2.5 8h11" /></>,
  sidebar: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M6 3v10" /></>,
  command: <path d="M5.5 5.5h5v5h-5zM5.5 5.5H4.2a1.7 1.7 0 1 1 1.3-1.3zM10.5 5.5V4.2a1.7 1.7 0 1 1 1.3 1.3zM10.5 10.5h1.3a1.7 1.7 0 1 1-1.3 1.3zM5.5 10.5v1.3a1.7 1.7 0 1 1-1.3-1.3z" />,
  branch: <><circle cx="5" cy="4" r="1.4" /><circle cx="5" cy="12" r="1.4" /><circle cx="11" cy="5.5" r="1.4" /><path d="M5 5.4v5.2M11 6.9c0 2.2-2.6 2-6 3.2" /></>,
  folder: <path d="M2.5 5a1 1 0 0 1 1-1h2.8l1.2 1.4h5a1 1 0 0 1 1 1V11.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />,
  file: <><path d="M4.5 2.5h4.5l3 3v7.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-10a.5.5 0 0 1 .5-.5z" /><path d="M9 2.5v3h3" /></>,
  refresh: <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" />,
  eye: <><path d="M1.8 8s2.2-4 6.2-4 6.2 4 6.2 4-2.2 4-6.2 4-6.2-4-6.2-4z" /><circle cx="8" cy="8" r="1.7" /></>,
  terminal: <><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.8" /><path d="M4.6 6.2 6.8 8l-2.2 1.8M8.3 10h3" /></>,
  keyboard: <><rect x="1.8" y="4" width="12.4" height="8" rx="1.7" /><path d="M4.4 6.7h.01M6.8 6.7h.01M9.2 6.7h.01M11.6 6.7h.01M4.4 9.3h.01M11.6 9.3h.01M6.7 9.3h2.6" /></>,
  left: <path d="M10 4l-4 4 4 4" />,
  right: <path d="M6 4l4 4-4 4" />,
  expand: <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />,
  collapse: <path d="M13.5 2.5L9.5 6.5M9.5 3v3.5H13M2.5 13.5l4-4M6.5 13V9.5H3" />,
  swap: <path d="M2.5 5.5h11M11 3l2.5 2.5L11 8M13.5 10.5h-11M5 8l-2.5 2.5L5 13" />,
  wrap: <path d="M2.5 4h11M2.5 8h8.5a2 2 0 0 1 0 4H8.5M10 10.5L8.5 12 10 13.5M2.5 12h3" />,
  // Lucide "book-open" and "code" (ISC licence), drawn on a 24 grid and scaled to this 16 box.
  grid: <><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M2 6h12M2 9.75h12M6 6v7.5" /></>,
  book: <g transform="scale(0.6667)" strokeWidth="2"><path d="M12 5v16" /><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z" /></g>,
  code: <g transform="scale(0.6667)" strokeWidth="2"><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></g>,
  // Lucide "settings" (ISC licence), drawn on a 24 grid and scaled to this 16 box.
  gear: <g transform="scale(0.6667)" strokeWidth="2"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" /></g>,
  // Programming-language marks for file tabs (fileIcons.ts). Languages with a logo of their own show it, as a flat
  // shape (logos.ts, drawn by `Icon` below); JSON and shell scripts have none people know, so they keep a drawn sign.
  langJson: <><path d="M6.5 3C5.2 3 5.4 4.8 5.4 6c0 1-.8 1.6-1.4 2 .6.4 1.4 1 1.4 2 0 1.2-.2 3 1.1 3" /><path d="M9.5 3c1.3 0 1.1 1.8 1.1 3 0 1 .8 1.6 1.4 2-.6.4-1.4 1-1.4 2 0 1.2.2 3-1.1 3" /></>,
  langShell: <><path d="M3.5 4.7 7 8l-3.5 3.3M8.2 11.6h4.3" /></>,
  /** A magnifying glass in big square pixels (an 8 × 8 grid), with a glint: web search in the AI sidebar. */
  pixelSearch: <g fill="currentColor" stroke="none" shapeRendering="crispEdges"><path d="M2 0h2v2h-2zM4 0h2v2h-2zM6 0h2v2h-2zM0 2h2v2h-2zM8 2h2v2h-2zM0 4h2v2h-2zM8 4h2v2h-2zM0 6h2v2h-2zM8 6h2v2h-2zM2 8h2v2h-2zM4 8h2v2h-2zM6 8h2v2h-2zM10 10h2v2h-2zM12 12h2v2h-2zM14 12h2v2h-2zM12 14h2v2h-2zM14 14h2v2h-2z" /><path d="M4 2h2v2h-2z" opacity="0.45" /></g>,
};

/** Logos that are a solid square: drawn a little smaller, so they weigh the same as the others in a row of tabs. */
const BLOCK = new Set(['langJs', 'langTs']);
/** Logos with holes cut by overlapping parts of one shape (drawn even-odd). */
const HOLES = new Set(['agentClaude', 'agentCodex', 'agentAntigravity', 'agentCursor']);
/** One of the line icons above, or a language's logo. */
export function Icon({ name, size = 14 }: { name: keyof typeof P | string; size?: number }) {
  return (
    <svg className="ico" viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {LOGOS[name] ? <path d={LOGOS[name]} transform={BLOCK.has(name) ? 'translate(0.8 0.8) scale(0.6)' : 'scale(0.6667)'} fill="currentColor" fillRule={HOLES.has(name) ? 'evenodd' : undefined} stroke="none" /> : P[name]}
    </svg>
  );
}

/** A logo in square pixels, `grid` across: each cell of its 24-unit box is filled when at least half of it falls inside
 *  the logo (sampled at 4 × 4 points). Kept per logo and grid. */
const pixelCache = new Map<string, string>();
function pixelPath(name: string, grid: number) {
  const key = `${name}:${grid}`;
  const hit = pixelCache.get(key);
  if (hit != null) return hit;
  const shape = new Path2D(LOGOS[name]);
  const ctx = document.createElement('canvas').getContext('2d')!;
  const rule: CanvasFillRule = HOLES.has(name) ? 'evenodd' : 'nonzero';
  const cell = 24 / grid;
  let d = '';
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
    let inside = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (ctx.isPointInPath(shape, (x + (sx + 0.5) / 4) * cell, (y + (sy + 0.5) / 4) * cell, rule)) inside++;
    if (inside >= 8) d += `M${x} ${y}h1v1h-1z`;
  }
  pixelCache.set(key, d);
  return d;
}
/** A line icon in square pixels: drawn once, unseen, onto a canvas 4 samples a cell across, and a cell filled where
 *  over a quarter of it is inked (lines are thin, so they need less than a filled logo’s half to stay whole). */
function rasterPixels(svg: SVGSVGElement, grid: number, done: (d: string) => void) {
  const n = grid * 4;
  const markup = new XMLSerializer().serializeToString(svg).replace(/currentColor/g, '#000');
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, n, n);
    const a = ctx.getImageData(0, 0, n, n).data;
    let d = '';
    for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
      let ink = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) ink += a[((y * 4 + sy) * n + x * 4 + sx) * 4 + 3] / 255;
      if (ink >= 16 * 0.25) d += `M${x} ${y}h1v1h-1z`;
    }
    done(d);
  };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}
/** Icons already drawn in pixels, which are kept as they are. */
const ALREADY_PIXELS = new Set(['pixelSearch']);
/** Any icon drawn pixelated, in the text's colour: the marks of the steps an agent took, in the AI sidebar. A logo is
 *  sampled from its shape at once; a line icon shows unseen for a moment while it is drawn and sampled (then kept). */
export function PixelIcon({ name, size = 14, grid = 11 }: { name: string; size?: number; grid?: number }) {
  const key = `${name}:${grid}`;
  const [d, setD] = useState(() => (LOGOS[name] ? pixelPath(name, grid) : pixelCache.get(key)));
  const hold = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (d != null || ALREADY_PIXELS.has(name)) return;
    const svg = hold.current?.querySelector('svg');
    if (!svg) return;
    let live = true;
    rasterPixels(svg, grid, (out) => { pixelCache.set(key, out); if (live) setD(out); });
    return () => { live = false; };
  }, [d, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (ALREADY_PIXELS.has(name)) return <Icon name={name} size={size} />;
  if (d == null) return <span ref={hold} style={{ display: 'inline-flex', visibility: 'hidden' }}><Icon name={name} size={size} /></span>;
  return (
    <svg className="ico" viewBox={`0 0 ${grid} ${grid}`} width={size} height={size} aria-hidden="true">
      <path d={d} fill="currentColor" shapeRendering="crispEdges" />
    </svg>
  );
}
