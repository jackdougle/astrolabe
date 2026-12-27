// Computer use (electron/computer.ts) with the Mac's side of it stood in for: no real picture is taken and no real click
// or key is sent. Checks what is asked, what is refused, and where on the screen a click lands.
import fs from 'node:fs';
import path from 'node:path';
import { setupAgents as agents } from './agentasks.mjs';
export const settings = { autoUpdate: false };
// Stand-ins exercise each provider's actual invocation flags, socket, permission card and response.
export function setupAgents(cfg) {
  const bin = agents(cfg);
  for (const name of ['codex', 'cursor-agent']) {
    fs.writeFileSync(
      path.join(bin, name),
      `#!/usr/bin/env node
const args = process.argv.slice(2);
const codex = ${name === 'codex'};
if (!args.includes(codex ? 'exec' : '-p')) process.exit(0);
const fs = require('node:fs');
const config = codex ? args.find(a => a.startsWith('mcp_servers.astrolabe_computer=')) : null;
const server = codex ? { command: '/usr/bin/nc', args: JSON.parse(config.split('args=')[1].split(',tool_timeout')[0]) }
  : JSON.parse(fs.readFileSync(args[args.indexOf('--plugin-dir')+1]+'/mcp.json')).mcpServers.astrolabe_computer;
const child = require('node:child_process').spawn(server.command,server.args);
child.stdin.write(JSON.stringify({id:1,method:'tools/call',params:{name:'screenshot',arguments:{}}})+'\\n');
require('node:readline').createInterface({input:child.stdout}).once('line', line => {
  const text=JSON.parse(line).result.content[0].text;
  console.log(JSON.stringify(codex ? {type:'item.completed',item:{type:'agent_message',text}} : {type:'assistant',message:{content:[{type:'text',text}]}}));
  child.kill();
});
`,
      { mode: 0o755 }
    );
  }
  return bin;
}
const call = (name, args = {}, id = 1) => ({
  serial: true,
  subtype: 'mcp_message',
  server_name: 'computer',
  message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
});

export default async function ({ app, page }) {
  page.setDefaultTimeout(8000);
  const checks = [];
  const check = (name, ok, extra = '') => {
    checks.push(ok);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : `  (${extra})`}`);
  };
  const screenIs = await app.evaluate((electron) => {
    const { systemPreferences, desktopCapturer, nativeImage, screen } = electron;
    const cp = process.mainModule.require('node:child_process');
    const real = cp.execFile;
    const notes = { name: 'Notes', id: 'com.apple.Notes', pid: 4242 };
    globalThis.mac = { front: notes, over: notes, did: [], trusted: true };
    cp.execFile = (file, args, opts, done) => {
      if (file === '/usr/bin/open') {
        mac.did.push({ open: args[1] });
        mac.front = mac.over = { ...notes, id: args[1], name: args[1].split('.').pop() };
        setTimeout(done, 1);
        return;
      }
      if (file !== '/usr/bin/osascript') return real(file, args, opts, done);
      return {
        stdin: {
          on() {
            return this;
          },
          end(data) {
            const o = JSON.parse(data);
            const say = (x) => setTimeout(() => done(null, JSON.stringify(x), ''), 1);
            if (o.op === 'front') return say({ front: mac.front, windows: [{ id: 15, level: 0, pid: mac.front.pid, ...d.bounds }] });
            if (o.op === 'restore') return say({ ok: false });
            if (o.op === 'find') return say({ app: { name: o.name, id: `com.apple.${o.name}`, pid: 0 }, path: '/x' });
            const t = o.points ? mac.over : mac.front;
            if (t.pid === o.self) return say({ own: true });
            if (!o.all && !o.allowed.includes(t.id)) return say({ need: t });
            if (mac.front.pid !== o.before.front.pid) return say({ error: 'Focus changed' });
            const { self, allowed, before, ...rest } = o;
            mac.did.push(rest);
            say({ ok: true, app: t, front: mac.front });
          },
        },
      };
    };
    systemPreferences.isTrustedAccessibilityClient = () => mac.trusted;
    systemPreferences.getMediaAccessStatus = () => 'granted';
    const d = screen.getPrimaryDisplay();
    desktopCapturer.getSources = async ({ thumbnailSize }) => {
      if (mac.flip) {
        mac.front = mac.flip;
        delete mac.flip;
      }
      return screen.getAllDisplays().map((s) => ({ display_id: String(s.id), thumbnail: nativeImage.createFromPath('build/icon.png').resize(thumbnailSize) }));
    };
    return d.bounds;
  });
  const did = () => app.evaluate(() => mac.did.splice(0));
  const mac = (patch) =>
    app.evaluate((_e, p) => {
      Object.assign(mac, p === 'own' ? { over: { name: 'Astrolabe', id: 'x', pid: process.pid } } : p);
    }, patch);
  const card = page.locator('.agent-ask');
  /** Sends the calls; `answers` are pressed on the cards that come, in order. Gives back the results and the cards' titles. */
  const go = async (calls, ...answers) => {
    await page.locator('.agent-input').fill(`@@${JSON.stringify(calls)}@@`);
    await page.locator('.agent-input').press('Enter');
    const titles = [];
    for (;;) {
      await page.waitForFunction(() => !window.__chat.getState().turn || document.querySelector('.agent-ask'));
      if (!(await card.count())) break;
      titles.push(await card.first().locator('.agent-ask-title').innerText());
      const a = answers.shift();
      if (!a) throw new Error(`Unexpected card: ${titles.at(-1)}`);
      await card
        .first()
        .locator('button', { hasText: new RegExp(`^${a}$`) })
        .click();
      await page.waitForTimeout(80);
    }
    const got = await page.evaluate(() =>
      JSON.parse(
        window.__chat
          .getState()
          .messages.at(-1)
          .items.find((i) => i.kind === 'text').text
      )
    );
    return {
      titles,
      out: got.map((g) => ({
        error: !!g.mcp_response.result.isError,
        text: g.mcp_response.result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join(),
        image: g.mcp_response.result.content.some((c) => c.type === 'image'),
      })),
    };
  };
  const all = (on) => page.evaluate((v) => window.__chat.setState({ all: v }), on);
  await page.keyboard.press('Control+Meta+i');
  await page.locator('.agent-input').waitFor();
  await page.locator('.agent-provider').nth(0).click();

  let r = await go(
    [
      call('screenshot'),
      call('click', { x: 10, y: 20 }),
      call('click', { x: 10, y: 20 }),
      call('type', { text: 'unsafe' }),
      call('screenshot'),
      call('click', { x: 100, y: 50, button: 'middle' }),
      call('type', { text: 'hé 🙂\nnext' }),
      call('key', { keys: 'cmd+shift+s' }),
    ],
    'Allow',
    'Allow'
  );
  check('asks once for the screen and once for the app', r.titles.join('|') === 'Claude wants to see your screen|Claude wants to use Notes', r.titles.join('|'));
  check('the picture comes back', r.out[0].image && r.out.slice(4).every((x) => !x.error && x.image), JSON.stringify(r.out));
  const wide = Math.round(screenIs.width * Math.min(1, 1568 / Math.max(screenIs.width, screenIs.height)));
  const k = screenIs.width / wide;
  let d = await did();
  check(
    'approval never reopens or retries, and invalidates coordinates and typing',
    r.out.slice(1, 4).every((x) => x.error) && d.map((x) => x.op).join() === 'click,type,key' && d[0].button === 'middle',
    JSON.stringify([d, r.out])
  );
  const click = d.find((x) => x.op === 'click');
  check(
    'a click lands where it was in the picture',
    click && Math.abs(click.points[0].x - (screenIs.x + 100 * k)) < 1 && Math.abs(click.points[0].y - (screenIs.y + 50 * k)) < 1,
    JSON.stringify(click)
  );
  check(
    'typing keeps emoji whole and presses return',
    JSON.stringify(d.find((x) => x.op === 'type')?.parts) === JSON.stringify([{ text: 'hé 🙂' }, { key: 36 }, { text: 'next' }]),
    JSON.stringify(d.find((x) => x.op === 'type'))
  );
  check('a shortcut becomes a key and its modifiers', d.find((x) => x.op === 'key')?.character === 's' && d.find((x) => x.op === 'key')?.flags === 0x120000);

  r = await go([call('open_app', { name: 'Mail' })], 'No');
  d = await did();
  check('a refused app is not opened', r.out[0].error && !d.length, JSON.stringify(d));
  await mac('own');
  r = await go([call('screenshot'), call('click', { x: 5, y: 5 })], 'Allow for this chat');
  d = await did();
  check('Astrolabe itself is never clicked', r.out[1].error && !d.length, JSON.stringify([r.out, d]));

  await all(true);
  r = await go([call('open_app', { name: 'Mail' }), call('click', { x: 9, y: 9, count: 2 })]);
  d = await did();
  check(
    'Accept all uses an app with no card',
    !r.titles.length && d.some((x) => x.open === 'com.apple.Mail') && d.some((x) => x.op === 'click' && x.count === 2),
    JSON.stringify([r, d])
  );
  await mac('own');
  r = await go([call('screenshot'), call('click', { x: 5, y: 5 })]);
  d = await did();
  check('but still never clicks Astrolabe', r.out[1].error && !d.length, JSON.stringify([r.out, d]));
  const calc = { name: 'Calculator', id: 'com.apple.calculator', pid: 5423 };
  await mac({ flip: calc, over: calc });
  r = await go([
    call('screenshot'),
    call('screenshot', { crop: { x: 100, y: 50, width: 200, height: 100 } }),
    call('click', { x: 0, y: 0 }),
    call('key', { keys: 'down', hold: 0.4 }),
  ]);
  d = await did();
  check('a focus change during capture gets a new picture and label', r.out[0].image && r.out[0].text.includes('Calculator'), JSON.stringify(r.out));
  check('zoom maps back to the full display', r.out[1].image && Math.abs(d[0]?.points[0].x - (screenIs.x + 100 * k)) < 1 && d[1]?.hold === 0.4, JSON.stringify([r, d]));
  check('delivery is distinguished from the result', r.out[2].image && r.out[2].text.includes('unverified'));
  r = await go([call('read_clipboard'), call('write_clipboard', { text: 'sample' })], 'No', 'No');
  check('clipboard access asks separately even with Accept all', r.titles.length === 2 && r.out.every((x) => x.error));
  r = await go([call('screenshot', { all: true }), call('click', { display: 1, x: 0, y: 0 })]);
  check('numbered displays are actionable', r.out[0].image && !r.out[1].error, JSON.stringify(r));
  await did();
  r = await go([{ ...call('screenshot'), serial: false }, call('click', { x: 50, y: 50 })]);
  check('a parallel click cannot borrow an unseen picture', r.out[1].error && !(await did()).length, JSON.stringify(r));
  await mac({ trusted: false });
  r = await go([call('key', { keys: 'return' })]);
  check('without Accessibility it says what to turn on', r.out[0].error && /Accessibility/.test(r.out[0].text), r.out[0].text);
  await all(false);
  for (const [index, name] of [
    [1, 'Codex'],
    [3, 'Cursor'],
  ]) {
    await page.locator('.agent-provider').nth(index).click();
    await page.locator('.agent-input').fill('test screen permission');
    await page.locator('.agent-input').press('Enter');
    await card.waitFor();
    check(name + ' gets a separate card despite Claude’s chat grant', (await card.innerText()).includes(name + ' wants to see your screen'));
    await card.locator('button', { hasText: /^No$/ }).click();
    await page.waitForFunction(() => !window.__chat.getState().turn);
    check(
      name + ' receives the refusal',
      await page.evaluate(() =>
        window.__chat
          .getState()
          .messages.at(-1)
          .items.some((i) => i.text?.includes('did not allow screenshots'))
      )
    );
  }
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
