// The AI sidebar's box has the editors' gliding caret: the native one is hidden, a drawn bar sits where the native one
// would be (checked against a marker typed at the end), moves on typing and on arrow keys, glides only after it first
// appears, wraps to the next line with the text, and goes away when the box loses focus or text is selected.
export default async function ({ page, type, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const look = () => page.evaluate(() => {
    const f = document.querySelector('.agent-field'); const c = f?.querySelector(':scope > .rich-caret'); const a = document.querySelector('.agent-input');
    if (!c || !a) return null;
    const r = c.getBoundingClientRect();
    return { on: c.classList.contains('is-on'), smooth: c.classList.contains('is-smooth'), x: r.left, top: r.top, h: r.height,
      native: getComputedStyle(a).caretColor, has: f.classList.contains('has-caret'), area: a.getBoundingClientRect().toJSON() };
  });
  await page.keyboard.press('Control+Meta+i'); await at(800);
  let c = await look();
  check('an empty focused box shows the drawn caret at its start', c?.on && Math.abs(c.x - c.area.left) < 3 && c.h > 10, JSON.stringify(c));
  check('the native caret is hidden', c?.native === 'rgba(0, 0, 0, 0)', c?.native);
  await type('hello');
  await at(150);
  const end = await look();
  check('typing moves it right', end.on && end.x > c.x + 20, `${c.x} -> ${end.x}`);
  check('it glides once shown', end.smooth);
  // Where the native caret would be: the end of the text, measured with a Range over the textarea's text is not possible,
  // so compare with the width of the same text in the same font.
  const w = await page.evaluate(() => { const a = document.querySelector('.agent-input'); const cs = getComputedStyle(a); const cv = document.createElement('canvas').getContext('2d'); cv.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return a.getBoundingClientRect().left + parseFloat(cs.paddingLeft) + cv.measureText(a.value).width; });
  check('it sits at the end of the text', Math.abs(end.x + 1 - w) < 2.5, `${end.x} vs ${w}`);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await at(150);
  const left = await look();
  check('arrow keys move it', left.x < end.x - 5, `${end.x} -> ${left.x}`);
  await shot('agentcaret-1');
  await page.keyboard.press('End');
  await type(' this sentence is long enough that it has to wrap onto a second line of the sidebar box somewhere');
  await at(250);
  const wrapped = await look();
  const box = await page.evaluate(() => { const a = document.querySelector('.agent-input'); return { h: a.clientHeight, sh: a.scrollHeight }; });
  check('the box grows to fit two lines', box.h >= box.sh - 1, JSON.stringify(box));
  check('it follows the text onto a later line', wrapped.on && wrapped.top - wrapped.area.top > end.top - end.area.top + 8 && wrapped.top + wrapped.h <= wrapped.area.bottom + 1, `${end.top - end.area.top} -> ${wrapped.top - wrapped.area.top}`);
  await shot('agentcaret-2');
  await page.keyboard.press('Shift+ArrowLeft'); await at(150);
  check('a selection hides it', !(await look()).on);
  await page.keyboard.press('ArrowRight'); await at(150);
  check('it comes back when the selection collapses', (await look()).on);
  await page.evaluate(() => document.querySelector('.agent-input').blur()); await at(100);
  check('leaving the box hides it', !(await look()).on);
  const ok = checks.filter(Boolean).length;
  console.log(`${ok}/${checks.length} checks passed`);
  if (ok !== checks.length) process.exitCode = 1;
}
