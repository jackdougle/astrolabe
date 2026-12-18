// AI sidebar header: the logos and +/× float over the conversation with no strip behind them; once text runs under
// them each is its own see-through glass square, and at the top of the conversation the squares are bare.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+r'); await at(800);
  await page.evaluate(() => {
    const now = Date.now(), messages = [];
    for (let i = 0; i < 8; i++) {
      messages.push({ id: `u${i}`, role: 'user', text: `Question ${i + 1} about the plan?`, provider: 'claude', at: now });
      messages.push({ id: `a${i}`, role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'A reply long enough to fill a few lines of the sidebar, so that the conversation scrolls under the header and its buttons have text behind them.' }] });
    }
    window.__chat.setState({ messages });
  });
  await at(600);
  const look = () => page.evaluate(() => {
    const head = document.querySelector('.agent-head'), log = document.querySelector('.agent-log');
    const sq = [...document.querySelectorAll('.agent-square')].map((b) => { const cs = getComputedStyle(b); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, bg: cs.backgroundColor, blur: cs.backdropFilter, on: b.classList.contains('is-on') }; });
    return { pos: getComputedStyle(head).position, headBg: getComputedStyle(head).backgroundColor, overLog: head.getBoundingClientRect().bottom > log.getBoundingClientRect().top,
      under: document.querySelector('.agent-panel').classList.contains('is-under'), top: log.scrollTop, sq };
  });
  const a = await look();
  console.log(JSON.stringify(a));
  check('header floats over the conversation', a.pos === 'absolute' && a.overLog, a.pos);
  check('no strip behind the header', a.headBg === 'rgba(0, 0, 0, 0)', a.headBg);
  check('six squares (four logos, + and ×), each 26px', a.sq.length === 6 && a.sq.every((q) => q.w === 26 && q.h === 26), JSON.stringify(a.sq.map((q) => [q.w, q.h])));
  check('scrolled: text is under the header', a.under && a.top > 0, String(a.top));
  check('scrolled: every square is see-through glass', a.sq.every((q) => /blur/.test(q.blur) && /\/ 0\.\d|rgba\(.*0\.\d+\)|color-mix|color\(srgb [0-9. ]+\/ 0\.\d/.test(q.bg)), JSON.stringify(a.sq.map((q) => q.bg)));
  await page.mouse.move(5, 600);
  await shot('agenthead-under');
  await page.evaluate(() => { const l = document.querySelector('.agent-log'); l.scrollTop = 0; l.dispatchEvent(new Event('scroll')); });
  await at(400);
  const b = await look();
  check('at the top: squares bare except the chosen logo', !b.under && b.sq.filter((q) => !q.on).every((q) => q.bg === 'rgba(0, 0, 0, 0)'), JSON.stringify(b.sq.map((q) => q.bg)));
  await shot('agenthead-top');
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
