// AI sidebar tool steps: a greyed mark before each for what it worked on (the file's language, the shell for a
// command, nothing for a search), and a subagent shows only the agent's logo and what it was asked.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  await run(`cd ${work}`);
  await page.keyboard.press('Meta+r'); await at(800);
  await page.evaluate(() => window.__chat.setState({ messages: [
    { id: 'u', role: 'user', text: 'Look around', provider: 'claude', at: Date.now() },
    { id: 'a', role: 'agent', provider: 'claude', at: Date.now(), items: [
      { kind: 'tool', name: 'Read', detail: '/tmp/x/main.py' },
      { kind: 'tool', name: 'Edit', detail: '/tmp/x/app.ts' },
      { kind: 'tool', name: 'Read', detail: '/tmp/x/notes.md' },
      { kind: 'tool', name: 'Bash', detail: 'npm test' },
      { kind: 'tool', name: 'Grep', detail: 'TODO' },
      { kind: 'tool', name: 'Agent', detail: 'Find where tabs are drawn' },
      { kind: 'text', text: 'Done.' },
    ] },
  ] }));
  await at(500);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.agent-tool')].map((r) => ({
    svg: r.querySelector('.agent-tool-mark svg')?.innerHTML.length ?? 0, name: r.querySelector('.agent-tool-name')?.textContent ?? null,
    detail: r.querySelector('.agent-tool-detail')?.textContent, sub: r.classList.contains('is-sub'),
    colour: getComputedStyle(r.querySelector('.agent-tool-mark')).color, faint: getComputedStyle(document.body).getPropertyValue('--faint').trim(),
  })));
  console.log(JSON.stringify(rows));
  check('file and shell steps have a mark', [0, 1, 2, 3].every((i) => rows[i]?.svg > 0));
  check('python and typescript marks differ', rows[0]?.svg !== rows[1]?.svg);
  check('a search has no mark', rows[4]?.svg === 0);
  check('subagent: logo only, no name', rows[5]?.sub && rows[5].svg > 0 && rows[5].name === null && rows[5].detail === 'Find where tabs are drawn', JSON.stringify(rows[5]));
  const gap = await page.evaluate(() => { const t = [...document.querySelectorAll('.agent-tool')].at(-1), m = t.nextElementSibling; return Math.round(m.getBoundingClientRect().top - t.getBoundingClientRect().bottom); });
  check('room between the tool steps and the text', gap >= 12, `${gap}px`);
  await shot('agenttools');
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
