// Run with node --test test/computer.test.mjs. Exercise the actual JXA control flow without touching the Mac.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { HELPER } from '../electron/computerMac.ts';
import { computerBridge } from '../electron/computerBridge.ts';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

function mac() {
  const apps = ['Astrolabe', 'Calculator', 'Aqua Voice', 'Notes'].map((name, i) => ({
    localizedName: { js: name },
    bundleIdentifier: { js: i ? name : 'dev.astrolabe.app' },
    processIdentifier: i + 1,
    isNil: () => false,
  }));
  const window = (pid, num, level = 0) => ({ kCGWindowOwnerPID: pid, kCGWindowNumber: num, kCGWindowLayer: level, kCGWindowBounds: { X: 526, Y: -650, Width: 480, Height: 650 } });
  const state = { windows: [window(3, 30, 3), window(2, 20), window(4, 40)], hit: 20, front: apps[1], events: [], apps };
  const make = (x, y) => ({ x, y });
  const $ = Object.assign(() => ({ dataUsingEncoding: () => ({ bytes: [] }) }), {
    NSApplication: {},
    NSWorkspace: {
      sharedWorkspace: {
        get frontmostApplication() {
          return state.front;
        },
      },
    },
    NSRunningApplication: { runningApplicationWithProcessIdentifier: (pid) => apps[pid - 1] },
    NSScreen: { screens: { objectAtIndex: () => ({ frame: { size: { height: 982 } } }) } },
    NSWindow: {
      windowNumberAtPointBelowWindowWithWindowNumber: (p) => {
        state.at = p;
        return String(state.hit);
      },
    },
    CGWindowListCopyWindowInfo: () => state.windows,
    NSMakePoint: make,
    CGPointMake: make,
    CGEventCreateMouseEvent: (_, type, p) => ({ type, p }),
    CGEventGetLocation: (e) => e.p,
    CGEventCreateKeyboardEvent: (_, code, down) => ({ code, down }),
    CGEventSetIntegerValueField: (e, k, v) => {
      e[k] = v;
    },
    CGEventSetWindowLocation: (e, p) => {
      e.local = p;
    },
    CGEventSetFlags: () => {},
    CGEventKeyboardSetUnicodeString: () => {},
    CGEventPostToPid: (pid, e) => {
      state.events.push({ pid, ...e });
      state.after?.(e);
    },
    kCGEventMouseMoved: 'move',
    kCGEventLeftMouseDown: 'down',
    kCGEventLeftMouseUp: 'up',
  });
  const ObjC = { deepUnwrap: (v) => v, castRefToObject: (v) => v, bindFunction: () => {}, import: () => {} };
  const perform = vm.runInNewContext(HELPER + '\nperform', { $, ObjC, delay: () => {} });
  const before = JSON.parse(JSON.stringify(perform({ op: 'front' })));
  state.act = (opts) => perform({ op: 'click', points: [{ x: 750, y: -300 }], count: 1, allowed: ['Calculator', 'Notes'], self: 1, before, ...opts });
  return state;
}

test('the macOS hit, not Aqua’s 480×650 rectangle, determines the PID, label and window', () => {
  const m = mac();
  assert.equal(m.act().app.name, 'Calculator');
  assert.deepEqual(m.at, { x: 750, y: 1282 });
  assert.deepEqual(
    m.events.map((e) => [e.pid, e.type, e[51], e.local]),
    ['move', 'down', 'up'].map((t) => [2, t, 20, { x: 224, y: 350 }])
  );
  m.hit = 30;
  assert.match(m.act().error, /Aqua Voice.*background/);
  assert.equal(m.events.length, 3);
});
test('no fallback for unknown windows, moved targets, focus changes or self even with Accept all', () => {
  for (const change of [(m) => (m.hit = 0), (m) => m.windows[1].kCGWindowBounds.X++, (m) => (m.front = m.apps[3]), (m) => (m.apps[1].bundleIdentifier.js = 'dev.astrolabe.app')]) {
    const m = mac();
    change(m);
    const result = m.act({ all: true });
    assert.ok(result.error || result.own);
    assert.equal(m.events.length, 0);
  }
});
test('hover can change the target, and a double click stops after a window change', () => {
  const m = mac();
  m.after = () => (m.hit = 40);
  assert.throws(() => m.act(), /changed/);
  assert.deepEqual(
    m.events.map((e) => e.type),
    ['move']
  );
  const n = mac();
  n.after = (e) => {
    if (e.type === 'down') n.front = n.apps[3];
  };
  assert.throws(() => n.act({ count: 2 }), /changed/);
  assert.deepEqual(
    n.events.map((e) => [e.type, e.pid]),
    [
      ['move', 2],
      ['down', 2],
      ['up', 2],
    ]
  );
});
test('typing and key holds stop on focus loss and release in the original process', () => {
  for (const op of ['type', 'key']) {
    const m = mac();
    m.after = () => (m.front = m.apps[3]);
    assert.throws(() => m.act({ op, points: [], parts: [{ text: 'first' }, { text: 'next' }], code: 36, times: 2, hold: 0.2 }), /changed/);
    assert.deepEqual(
      m.events.map((e) => [e.pid, e.down]),
      [
        [2, true],
        [2, false],
      ]
    );
  }
});
for (const provider of ['cursor', 'codex'])
  test(provider + ' transports newline-delimited MCP on a private per-turn socket', { skip: process.platform !== 'darwin', timeout: 5000 }, async (t) => {
    const bridge = computerBridge(provider, async (msg) => ({ jsonrpc: '2.0', id: msg.id, result: { content: 'x'.repeat(100000) } }));
    t.after(bridge.close);
    const { command, args } =
      provider === 'cursor'
        ? JSON.parse(fs.readFileSync(bridge.flags[1] + '/mcp.json')).mcpServers.astrolabe_computer
        : { command: '/usr/bin/nc', args: JSON.parse(bridge.flags[1].match(/args=(\[.*?\])/)[1]) };
    const socket = args.at(-1);
    const child = spawn(command, args);
    t.after(() => child.kill());
    const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    child.stdin.write('{"id":1,');
    child.stdin.write('"method":"ping"}\n');
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, 1);
    assert.equal(reply.result.content.length, 100000);
    bridge.close();
    assert.equal(fs.existsSync(socket), false);
  });
