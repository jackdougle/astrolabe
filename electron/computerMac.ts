// JavaScript for Automation, run in a fresh osascript process. Input goes over stdin so typed text and
// window metadata never appear on the command line. Keep the final checks and event posting together.
export const HELPER = String.raw`
ObjC.import('AppKit'); ObjC.import('CoreGraphics'); ObjC.import('Carbon');
ObjC.bindFunction('CGEventKeyboardSetUnicodeString', ['void', ['void *', 'unsigned long', 'void *']]);
ObjC.bindFunction('UCKeyTranslate', ['int', ['void *','unsigned short','unsigned short','unsigned int','unsigned int','unsigned int','void *','unsigned int','unsigned int *','unsigned short *']]);
// AppKit's windowNumberAtPoint returns zero without an NSApplication.
const ns = $.NSApplication.sharedApplication;
const ws = $.NSWorkspace.sharedWorkspace;
const info = (a) => (!a || a.isNil() ? null : { name: a.localizedName.js || '', id: a.bundleIdentifier.js || '', pid: a.processIdentifier });
const front = () => info(ws.frontmostApplication);
const running = pid => $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
function windows() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))) || [];
  return list.filter(w => w.kCGWindowAlpha !== 0).map(w => {
    const { X, Y, Width, Height } = w.kCGWindowBounds;
    return { id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, level: w.kCGWindowLayer, x: X, y: Y, width: Width, height: Height };
  });
}
// NSWindow uses bottom-left coordinates relative to the primary screen, even on a screen above it.
// This asks the window server which window would receive mouseDown, including click-through regions.
const top = $.NSScreen.screens.objectAtIndex(0).frame.size.height;
const hit = p => Number($.NSWindow.windowNumberAtPointBelowWindowWithWindowNumber($.NSMakePoint(p.x, top - p.y), 0));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const focused = (list, pid) => list.find(w => w.pid === pid && w.level === 0);
function stack(list, p) {
  return list.filter(w => p.x >= w.x && p.y >= w.y && p.x < w.x + w.width && p.y < w.y + w.height);
}
function keyFor(o) {
  if (!o.character) return o.code;
  const src = $.TISCopyCurrentKeyboardLayoutInputSource();
  const layout = ObjC.castRefToObject($.TISGetInputSourceProperty(src, $.kTISPropertyUnicodeKeyLayoutData));
  const state = $.NSMutableData.dataWithLength(4);
  // Include Command for layouts with a distinct Command layer. Explicit Shift and Option apply to the
  // resulting physical key. For characters such as +, also try the shifted layer.
  for (const shift of [0, 0x20000]) {
    for (let code = 0; code < 51; code++) {
      const ch = Ref(), length = Ref();
      const status = $.UCKeyTranslate(layout.bytes, code, 0, shift ? 2 : (o.flags & 0x100000 ? 1 : 0), $.LMGetKbdType(), 1, state.mutableBytes, 1, length, ch);
      if (!status && length[0] === 1 && String.fromCharCode(ch[0]).toLowerCase() === o.character) {
        o.flags |= shift;
        return code;
      }
    }
  }
  throw Error('That character is not a key on the current keyboard layout. Use type for text.');
}

function perform(o) {
  if (o.op === 'find') {
    let p = ws.fullPathForApplication(o.name).js;
    if (!p) { const u = ws.URLForApplicationWithBundleIdentifier(o.name); p = u.isNil() ? null : u.path.js; }
    if (!p) return { error: 'No app called "' + o.name + '" was found' };
    return { app: { name: $.NSFileManager.defaultManager.displayNameAtPath(p).js.replace(/\.app$/, ''), id: $.NSBundle.bundleWithPath(p).bundleIdentifier.js || '', pid: 0 } };
  }
  const f = front(), list = windows();
  if (o.op === 'front') return { front: f, windows: list };
  if (o.op === 'restore') {
    // Only undo our own focus steal. Never launch or reopen a closed app to restore focus.
    const app = running(o.back.pid);
    return { ok: f && f.pid === o.self && same(info(app), o.back) && app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps) };
  }
  const points = o.points || [];
  const ids = points.map(hit);
  const target = points.length ? list.find(w => w.id === ids[0]) : focused(list, f && f.pid);
  const app = target && info(running(target.pid));
  if (!app || !app.id || !f) return { error: 'Cannot identify the target window. Use open_app and take a screenshot.' };
  if (app.pid === o.self || app.id === 'dev.astrolabe.app') return { own: true };
  if (ids.some(id => id !== target.id)) return { error: 'A drag must stay in one window.' };
  const stale = 'The window or focus changed. Take a fresh screenshot before acting.';
  if (!same(f, o.before.front) || !same(focused(list,f.pid), focused(o.before.windows,f.pid)) ||
      points.some(p => !same(stack(list,p), stack(o.before.windows,p)))) return { error: stale };
  if (app.pid !== f.pid) return { error: app.name + ' is in the background. Use open_app and check the new picture first.' };

  if (!o.all && !o.allowed.includes(app.id)) return { need: app };

  // Post directly to this process. A focus change between a check and posting must never redirect
  // the event (including the matching key-up or mouse-up) to another app or to an approval card.
  function guard(p) {
    const current = windows();
    if (!same(front(),f) || !same(focused(current,f.pid),focused(list,f.pid)) ||
        (p && (!same(current.find(w => w.id === target.id),target) || hit(p) !== target.id))) throw Error(stale);
  }
  // PID-directed events bypass WindowServer's normal coordinate conversion. AppKit needs
  // both the window number (CGEvent field 51) and a top-left window-local point. These are
  // undocumented, so fail closed if unavailable. Never fall back to a global HID post.
  if (points.length) ObjC.bindFunction('CGEventSetWindowLocation', ['void', ['void *', '{CGPoint="x"d"y"d}']]);
  function send(e, flags) {
    $.CGEventSetFlags(e, flags || 0);
    if (points.length) {
      const at = $.CGEventGetLocation(e);
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) throw Error('No window coordinates.');
      $.CGEventSetIntegerValueField(e, 51, target.id);
      $.CGEventSetWindowLocation(e, $.CGPointMake(at.x-target.x, at.y-target.y));
      $.CGEventSetIntegerValueField(e, $.kCGMouseEventWindowUnderMousePointer, target.id);
      $.CGEventSetIntegerValueField(e, $.kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, target.id);
    }
    $.CGEventPostToPid(app.pid, e);
  }
  function mouse(type, p, button, count) {
    const e = $.CGEventCreateMouseEvent(null, type, p, button);
    $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, count || 1);
    send(e, o.flags);
  }
  function press(code, flags, text) {
    const event = down => {
      const e = $.CGEventCreateKeyboardEvent(null, code, down);
      if (text) {
        const data = $(text).dataUsingEncoding($.NSUTF16LittleEndianStringEncoding);
        $.CGEventKeyboardSetUnicodeString(e, text.length, data.bytes);
      }
      return e;
    };
    const down = event(true), up = event(false);
    guard();
    send(down, flags);
    try {
      let left = o.hold || 0.012;
      while (left > 0) { delay(Math.min(0.05,left)); left -= 0.05; if (left > 0) guard(); }
    } finally { send(up, flags); }
    delay(0.012);
  }
  const [p, to] = points;
  if (p) {
    guard(p);
    mouse($.kCGEventMouseMoved, p, $.kCGMouseButtonLeft, 1);
    delay(0.05);
  }
  if (o.op === 'click') {
    const [down, up, button] = o.button === 'right' ? [$.kCGEventRightMouseDown, $.kCGEventRightMouseUp, $.kCGMouseButtonRight]
      : o.button === 'middle' ? [$.kCGEventOtherMouseDown, $.kCGEventOtherMouseUp, $.kCGMouseButtonCenter]
      : [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft];
    for (let i = 1; i <= o.count; i++) {
      guard(p);
      mouse(down,p,button,i);
      try { delay(0.03); } finally { mouse(up,p,button,i); }
      delay(0.05);
    }
  } else if (o.op === 'drag') {
    guard(to); guard(p);
    let last = p;
    mouse($.kCGEventLeftMouseDown,p,$.kCGMouseButtonLeft);
    try {
      delay(0.12);
      for (let i = 1; i <= 20; i++) {
        const next = { x: p.x + (to.x - p.x)*i/20, y: p.y + (to.y - p.y)*i/20 };
        guard(next);
        mouse($.kCGEventLeftMouseDragged,next,$.kCGMouseButtonLeft);
        last = next;
        delay(0.015);
      }
    } finally { mouse($.kCGEventLeftMouseUp,last,$.kCGMouseButtonLeft); }
  } else if (o.op === 'scroll') {
    let { dx, dy } = o;
    while (dx || dy) {
      const x = Math.max(-5, Math.min(5, dx)), y = Math.max(-5, Math.min(5, dy));
      const e = $.CGEventCreateScrollWheelEvent2(null, $.kCGScrollEventUnitLine, 2, -y, -x, 0);
      $.CGEventSetLocation(e,p);
      guard(p); send(e,0);
      dx -= x; dy -= y; delay(0.02);
    }
  } else if (o.op === 'type') {
    for (const part of o.parts) press(part.key || 0,0,part.text);
  } else if (o.op === 'key') {
    const code = keyFor(o);
    for (let i = 0; i < o.times; i++) press(code,o.flags);
  }
  return { ok: true, app, front: front() };
}
function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  try { return JSON.stringify(perform(JSON.parse($.NSString.alloc.initWithDataEncoding(input,$.NSUTF8StringEncoding).js))); }
  catch (err) { return JSON.stringify({ error: String(err) }); }
}`;
