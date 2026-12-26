// Computer use (electron/computer.ts) with the Mac's side of it stood in for: no real picture is taken and no real click
// or key is sent. Checks what is asked, what is refused, and where on the screen a click lands.
import { setupAgents as agents } from './agentasks.mjs';
export const settings = { autoUpdate: false };
export const setupAgents = agents;
const call = (name, args = {}, id = 1) => ({ subtype: 'mcp_message', server_name: 'computer', message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } });

export default async function ({ app, page }) {
  page.setDefaultTimeout(8000);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : `  (${extra})`}`); };
  const screenIs = await app.evaluate((electron) => {
    const { systemPreferences, desktopCapturer, nativeImage, screen } = electron;
    const cp = process.mainModule.require('node:child_process');
    const real = cp.execFile;
    const notes = { name: 'Notes', id: 'com.apple.Notes', pid: 4242 };
    globalThis.mac = { front: notes, over: notes, did: [], trusted: true };
    cp.execFile = (file, args, opts, done) => {
      if (file === '/usr/bin/open') { mac.did.push({ open: args[1] }); mac.front = mac.over = { ...notes, id: args[1], name: args[1].split('.').pop() }; setTimeout(done, 1); return; }
      if (file !== '/usr/bin/osascript') return real(file, args, opts, done);
      const o = JSON.parse(args.at(-1));
      const say = (x) => setTimeout(() => done(null, JSON.stringify(x), ''), 1);
      if (o.op === 'front') return say({ front: mac.front, at: null });
      if (o.op === 'find') return say({ app: { name: o.name, id: `com.apple.${o.name}`, pid: 0 }, path: '/x' });
      const t = o.points ? mac.over : mac.front;
      if (t.pid === o.self) return say({ own: true });
      if (!o.allowed.includes(t.id)) return say({ need: t });
      const { self, allowed, ...rest } = o; mac.did.push(rest); say({ ok: true, app: t });
    };
    systemPreferences.isTrustedAccessibilityClient = () => mac.trusted;
    systemPreferences.getMediaAccessStatus = () => 'granted';
    const d = screen.getPrimaryDisplay();
    desktopCapturer.getSources = async ({ thumbnailSize }) => [{ display_id: String(d.id), thumbnail: nativeImage.createFromPath('build/icon.png').resize(thumbnailSize) }];
    return d.bounds;
  });
  const did = () => app.evaluate(() => mac.did.splice(0));
  const mac = (patch) => app.evaluate((_e, p) => { Object.assign(mac, p === 'own' ? { over: { name: 'Astrolabe', id: 'x', pid: process.pid } } : p); }, patch);
  const card = page.locator('.agent-ask');
  /** Sends the calls; `answers` are pressed on the cards that come, in order. Gives back the results and the cards' titles. */
  const go = async (calls, ...answers) => {
    await page.locator('.agent-input').fill(`@@${JSON.stringify(calls)}@@`); await page.locator('.agent-input').press('Enter');
    const titles = [];
    for (;;) {
      await page.waitForFunction(() => !window.__chat.getState().turn || document.querySelector('.agent-ask'));
      if (!(await card.count())) break;
      titles.push(await card.first().locator('.agent-ask-title').innerText());
      const a = answers.shift(); if (!a) throw new Error(`Unexpected card: ${titles.at(-1)}`);
      await card.first().locator('button', { hasText: new RegExp(`^${a}$`) }).click(); await page.waitForTimeout(80);
    }
    const got = await page.evaluate(() => JSON.parse(window.__chat.getState().messages.at(-1).items.find((i) => i.kind === 'text').text));
    return { titles, out: got.map((g) => ({ error: !!g.mcp_response.result.isError, text: g.mcp_response.result.content.filter((c) => c.type === 'text').map((c) => c.text).join(), image: g.mcp_response.result.content.some((c) => c.type === 'image') })) };
  };
  const all = (on) => page.evaluate((v) => window.__chat.setState({ all: v }), on);
  await page.keyboard.press('Control+Meta+i'); await page.locator('.agent-input').waitFor(); await page.locator('.agent-provider').nth(0).click();

  let r = await go([call('screenshot'), call('click', { x: 100, y: 50 }), call('type', { text: 'hé 🙂\nnext' }), call('key', { keys: 'cmd+shift+s' })], 'Allow', 'Allow');
  check('asks once for the screen and once for the app', r.titles.join('|') === 'Claude wants to see your screen|Claude wants to use Notes', r.titles.join('|'));
  check('the picture comes back', r.out[0].image && !r.out.some((x) => x.error), JSON.stringify(r.out));
  const wide = Math.round(screenIs.width * Math.min(1, 1568 / Math.max(screenIs.width, screenIs.height)));
  const k = screenIs.width / wide;
  let d = await did();
  const click = d.find((x) => x.op === 'click');
  check('a click lands where it was in the picture', click && Math.abs(click.points[0].x - (screenIs.x + 100 * k)) < 1 && Math.abs(click.points[0].y - (screenIs.y + 50 * k)) < 1, JSON.stringify(click));
  check('typing keeps emoji whole and presses return', JSON.stringify(d.find((x) => x.op === 'type')?.parts) === JSON.stringify([{ text: 'hé 🙂' }, { key: 36 }, { text: 'next' }]), JSON.stringify(d.find((x) => x.op === 'type')));
  check('a shortcut becomes a key and its modifiers', d.find((x) => x.op === 'key')?.code === 1 && d.find((x) => x.op === 'key')?.flags === 0x120000);

  r = await go([call('open_app', { name: 'Mail' })], 'No'); d = await did();
  check('a refused app is not opened', r.out[0].error && !d.length, JSON.stringify(d));
  await mac('own');
  r = await go([call('screenshot'), call('click', { x: 5, y: 5 })], 'Allow for this chat'); d = await did();
  check('Astrolabe itself is never clicked', r.out[1].error && !d.length, JSON.stringify([r.out, d]));

  await all(true);
  r = await go([call('open_app', { name: 'Mail' }), call('screenshot'), call('click', { x: 9, y: 9, count: 2 })]); d = await did();
  check('Accept all uses an app with no card', !r.titles.length && d.some((x) => x.open === 'com.apple.Mail') && d.some((x) => x.op === 'click' && x.count === 2), JSON.stringify([r, d]));
  await mac('own');
  r = await go([call('screenshot'), call('click', { x: 5, y: 5 })]); d = await did();
  check('but still never clicks Astrolabe', r.out[1].error && !d.length, JSON.stringify([r.out, d]));
  await mac({ trusted: false });
  r = await go([call('key', { keys: 'return' })]);
  check('without Accessibility it says what to turn on', r.out[0].error && /Accessibility/.test(r.out[0].text), r.out[0].text);
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
