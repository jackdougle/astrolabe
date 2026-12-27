// The AI sidebar cuts nothing short with "…": what each tool step worked on, the model's name in the bar and the names
// in the model list are all shown in full, on more lines when the sidebar is narrow.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  await run(`cd ${work}`);
  await page.keyboard.press('Meta+r'); await at(800);
  const command = `cd /Users/someone/projects/astrolabe && ${'npm run typecheck && '.repeat(12)}npm run build`;
  await page.evaluate((cmd) => window.__chat.setState({ messages: [
    { id: 'u', role: 'user', text: 'Look around', provider: 'claude', at: Date.now() },
    { id: 'a', role: 'agent', provider: 'claude', at: Date.now(), items: [
      { kind: 'tool', name: 'Read', detail: `/tmp/${'a-long-folder-name/'.repeat(8)}main.py` },
      { kind: 'tool', name: 'Bash', detail: cmd },
      { kind: 'tool', name: 'Agent', detail: 'Find every place where the tabs are drawn, and say which of them also draws the line under the open one' },
      { kind: 'text', text: 'Done.' },
    ] },
  ] }), command);
  await at(400);
  const cut = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => ({ text: el.textContent.slice(0, 30), over: el.scrollWidth - el.clientWidth, dots: getComputedStyle(el).textOverflow, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) })), sel);
  const whole = (all) => all.length > 0 && all.every((d) => d.over <= 1 && d.dots !== 'ellipsis');
  const inside = () => page.evaluate(() => { const bar = document.querySelector('.agent-bar'), b = bar.getBoundingClientRect(); return [...bar.children].every((c) => { const r = c.getBoundingClientRect(); return !r.width || (r.left >= b.left - 6 && r.right <= b.right + 1); }); });
  for (const width of [0, 240]) {
    if (width) { await page.evaluate((w) => { const s = document.querySelector('.agent-bar').closest('aside, .agent-side, .agent') ?? document.querySelector('.agent-bar').parentElement.parentElement; s.style.width = `${w}px`; s.style.flex = 'none'; }, width); await at(400); }
    const where = width ? 'narrow' : 'as it opens';
    const steps = await cut('.agent-tool-detail');
    check(`${where}: tool steps in full, wrapped`, steps.length === 3 && whole(steps) && steps[1].lines > 1, JSON.stringify(steps));
    check(`${where}: the command is all there`, await page.evaluate((c) => document.querySelectorAll('.agent-tool-detail')[1].textContent === c, command));
    const name = await cut('.agent-model-name');
    check(`${where}: the model's name in full`, whole(name), JSON.stringify(name));
    check(`${where}: nothing in the bar runs past its edge`, await inside());
    await shot(`agentfull-${width || 'open'}`);
  }
  await page.locator('.agent-model-wrap button').first().click(); await at(500);
  const names = await cut('.agent-menu-name');
  check('the names in the model list in full', whole(names), JSON.stringify(names).slice(0, 300));
  await shot('agentfull-menu');
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
