// AI sidebar: a streaming reply's characters fade in one after another, very fast, and one still fading carries on when
// more text arrives; a finished reply shown later appears at once. The working logo beats like a heart, with no rings,
// beside a lowercase word picked for each turn.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+r'); await at(800);
  const set = (pending, text) => page.evaluate(([pending, text]) => {
    const now = Date.now();
    window.__chat.setState({ messages: [
      { id: 'a', role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'An older reply that was already finished.' }] },
      { id: 'u', role: 'user', text: 'Tell me about the plan.', provider: 'claude', at: now },
      { id: 'b', role: 'agent', provider: 'claude', at: now, pending, items: text ? [{ kind: 'text', text }] : [] },
    ] });
  }, [pending, text]);

  await set(true, ''); await at(400);
  const thinking = await page.evaluate(() => {
    const logo = document.querySelector('.agent-thinking-logo');
    return logo && { anim: getComputedStyle(logo).animationName, dur: getComputedStyle(logo).animationDuration, ring: getComputedStyle(logo, '::before').content };
  });
  check('logo beats', thinking?.anim === 'ag-beat' && parseFloat(thinking.dur) >= 1.4, JSON.stringify(thinking));
  check('no rings round the logo', thinking && (thinking.ring === 'none' || thinking.ring === 'normal'), thinking?.ring);
  await shot('agentwords-thinking');
  const word = () => page.evaluate(() => document.querySelector('.agent-thinking-word')?.getAttribute('aria-label'));
  const w0 = await word();
  await at(4500);
  check('one lowercase word for the whole turn', /^[a-z-]+$/.test(w0 || '') && (await word()) === w0, `${w0} → ${await word()}`);
  // Other turns (other reply ids) get other words.
  const seen = new Set();
  for (const id of ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8']) {
    await page.evaluate((id) => window.__chat.setState({ messages: [{ id, role: 'agent', provider: 'claude', at: Date.now(), pending: true, items: [] }] }), id);
    await at(120); seen.add(await word());
  }
  check('each turn picks its own word', seen.size >= 3, [...seen].join(', '));

  await set(true, 'The plan has two items');
  const first = await page.evaluate(() => [...document.querySelectorAll('.agent-msg, .agent-md')].length && [...document.querySelectorAll('.agent-md')].map((m) => m.querySelectorAll('.agent-w').length));
  check('older reply appears at once', first?.[0] === 0, JSON.stringify(first));
  check('new characters fade in', first?.[1] === 18, JSON.stringify(first));
  await at(60);
  await set(true, 'The plan has two items and one open task, with a code block that echoes hi.');
  const mid = await page.evaluate(() => {
    const md = [...document.querySelectorAll('.agent-md')].at(-1);
    return [...md.querySelectorAll('.agent-w')].map((w) => parseInt(w.style.animationDelay));
  });
  // The first words are partway in (a negative delay), the new ones queued after them a few ms apart.
  check('characters in flight carry on', mid.length > 5 && mid[0] < -40, JSON.stringify(mid.slice(0, 8)));
  check('new characters follow very fast', mid.length > 20 && mid.at(-1) - mid[0] < 250 && mid.at(-1) > mid[0], `${mid[0]}…${mid.at(-1)} over ${mid.length}`);
  await at(700);
  await set(false, 'The plan has two items and one open task, with a code block that echoes hi.');
  const done = await page.evaluate(() => [...document.querySelectorAll('.agent-md')].at(-1).querySelectorAll('.agent-w').length);
  check('settled text is plain', done === 0, String(done));
  await shot('agentwords-done');
  // Codex is working; picking Claude's logo must not make the box say Claude is working.
  await page.evaluate(() => window.__chat.setState({ provider: 'codex', turn: { id: 't', msg: 'b', provider: 'codex' } }));
  await page.evaluate(() => document.querySelectorAll('.agent-provider')[0]?.click()); await at(300);
  const box = await page.evaluate(() => { const f = document.querySelector('.agent-field'); return { picked: window.__chat.getState().provider, ph: document.querySelector('.agent-input')?.dataset.placeholder, tint: [...f.classList].find((c) => c.startsWith('tint-')) }; });
  check('box names the agent that is working', box.picked === 'claude' && /Codex$/.test(box.ph) && box.tint === 'tint-codex', JSON.stringify(box));
  await page.evaluate(() => window.__chat.setState({ turn: null }));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
