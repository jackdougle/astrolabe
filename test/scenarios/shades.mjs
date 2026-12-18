// The editors and the navigator are the editors' shade (a step off the terminals'), the terminals and the tab row the
// terminals' shade, and only the terminals (and their row) have stars. Both shades are equally see-through: the
// lift is a backdrop filter that changes colour, not opacity. Run with SETTINGS='{"opacityFocused":1}' to compare
// against the theme's colours exactly.
import fs from 'node:fs';
import zlib from 'node:zlib';
export const settings = { opacityFocused: 0.45, opacityUnfocused: 0.4 };

// A minimal PNG reader (8-bit RGBA or RGB, no interlace), enough for Playwright's screenshots.
function readPng(buf) {
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; }
    if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(w * h * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = v & 255;
    }
  }
  return { w, h, bpp, px: (x, y) => { const i = (y * w + x) * bpp; return [out[i], out[i + 1], out[i + 2]]; }, raw: (x, y) => { const i = (y * w + x) * bpp; return [...out.subarray(i, i + bpp)]; } };
}

export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+o'); await at(1500); await page.keyboard.type('plan'); await at(800); await page.keyboard.press('Enter'); await at(1500);
  if (!(await page.$('.sidebar-slot.is-open'))) { await page.keyboard.press('Meta+l'); await at(700); }
  await page.mouse.move(5, 700); await at(800);
  const dir = process.env.SHOTS || 'test/shots';
  await shot('shades');
  const png = readPng(fs.readFileSync(`${dir}/shades.png`));
  const geo = await page.evaluate(() => {
    const r = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    return { scale: window.devicePixelRatio, term: r('.area.is-terminals'), edit: r('.area.is-editors'), nav: r('.sidebar-slot'), bar: r('.topbar'),
      folder: r('.toptab.filetab.is-active, .toptab.filetab.is-shown'), clip: document.querySelector('.ground-term')?.style.clipPath.slice(0, 80) };
  });
  console.log(JSON.stringify(geo));
  const s = png.w / (await page.evaluate(() => window.innerWidth));
  // Every pixel of a box: its most common colour is the ground; how many pixels differ from it are stars (or text).
  const ground = (b, inset = 6) => {
    const counts = new Map(); let n = 0;
    for (let y = Math.ceil((b.t + inset) * s); y < Math.floor((b.b - inset) * s); y += 1) for (let x = Math.ceil((b.l + inset) * s); x < Math.floor((b.r - inset) * s); x += 1) {
      const k = png.raw(x, y).join(','); counts.set(k, (counts.get(k) || 0) + 1); n++;
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const top = sorted[0][0].split(',').map(Number);
    // Stars barely touch the opacity; text and chips are far more opaque, so they don't count as stars.
    const off = sorted.slice(1).filter(([k]) => Math.abs(Number(k.split(',')[3] ?? 255) - (top[3] ?? 255)) <= 4).reduce((t, [, c]) => t + c, 0);
    return { rgb: top.slice(0, 3), off, n };
  };
  // Boxes clear of text: the bottom of each pane, and the row's empty middle over the terminals.
  const low = (b) => ({ l: b.l, r: b.r, t: b.b - 160, b: b.b });
  const term = ground(low(geo.term)), edit = ground(low(geo.edit)), nav = ground(low(geo.nav));
  const row = ground({ l: geo.term.r - 120, r: geo.term.r - 30, t: geo.bar.t + 2, b: geo.bar.b - 4 }, 0);
  const fold = ground({ l: geo.folder.r - 30, r: geo.folder.r - 4, t: geo.folder.t + 4, b: geo.folder.b - 3 }, 0);
  console.log('grounds', JSON.stringify({ term, edit, nav, row, fold }));
  const same = (a, b, tol = 1) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  // Equally see-through: the screenshot keeps the window's alpha, and every ground has the same one.
  const alpha = (b) => { const [x, y] = [Math.round((b.l + b.r) / 2 * s), Math.round((b.b - 20) * s)]; return png.bpp === 4 ? png.raw(x, y)[3] : 255; };
  const alphas = [geo.term, geo.edit, geo.nav].map(alpha);
  check('every ground equally see-through', alphas.every((a) => a === alphas[0]), alphas.join(' '));
  check('editor and navigator share a shade', same(edit.rgb, nav.rgb), `${edit.rgb} vs ${nav.rgb}`);
  check('editor differs from the terminal', !same(edit.rgb, term.rgb, 0), `${edit.rgb} vs ${term.rgb}`);
  check('row is the terminal shade', same(row.rgb, term.rgb), `${row.rgb} vs ${term.rgb}`);
  check('file folder is the editor shade', same(fold.rgb, edit.rgb), `${fold.rgb} vs ${edit.rgb}`);
  check('terminal has stars', term.off > 20, `${term.off} of ${term.n}`);
  check('editor has no stars', edit.off < term.off / 20, `${edit.off} of ${edit.n}`);
  check('navigator has no stars', nav.off < term.off / 20, `${nav.off} of ${nav.n}`);
  // Expected ratio: the terminal ground over the editor ground, per channel, as the theme says.
  const want = await page.evaluate(() => {
    const p = document.createElement('i'); p.style.cssText = 'color:var(--bg);background-color:var(--side-bg)'; document.querySelector('.app').appendChild(p);
    const cs = getComputedStyle(p); const v = [cs.color, cs.backgroundColor]; p.remove(); return v;
  });
  console.log('theme', want.join(' / '));
  await page.screenshot({ path: `${dir}/shades-corner.png`, clip: { x: geo.folder.l - 14, y: geo.folder.b - 16, width: 28, height: 20 }, scale: 'device' });
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
