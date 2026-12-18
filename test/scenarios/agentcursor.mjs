// Cursor's models in the AI sidebar (needs a stand-in "cursor-agent" on ASTROLABE_AGENT_PATH that prints a model list
// with --list-models): names lose their context-window size ("1M"); a Claude model listed both with and without
// "thinking" gets a Thinking toggle (brain) beside Fast; on a narrow bar the two toggles show only their marks, lit
// when on.
export default async function ({ page, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const bar = () => page.evaluate(() => ({
    model: document.querySelector('.agent-model')?.textContent, effort: document.querySelector('.agent-effort')?.textContent,
    fast: document.querySelector('.agent-fast:not(.agent-think)')?.getAttribute('aria-pressed'), think: document.querySelector('.agent-think')?.getAttribute('aria-pressed'),
    words: [...document.querySelectorAll('.agent-fast .agent-word')].map((w) => getComputedStyle(w).display), id: window.__chat.getState().models.cursor,
  }));
  await page.keyboard.press('Control+Meta+i'); await at(700);
  await page.evaluate(() => document.querySelectorAll('.agent-provider')[3]?.click()); await at(1500);
  await page.evaluate(() => document.querySelector('.agent-model')?.click()); await at(400);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.agent-menu-group.tint-cursor .agent-menu-name')].map((e) => e.textContent));
  check('Cursor models are listed', rows.length > 5, rows.join(' | '));
  check('no name carries a context size', rows.every((r) => !/\b\d+(\.\d+)?\s?[KM]\b/.test(r)), rows.filter((r) => /\b\d+[KM]\b/.test(r)).join(' | '));
  check('thinking and plain Opus 5 are one row', rows.filter((r) => r === 'Claude Opus 5').length === 1, rows.filter((r) => r.startsWith('Claude Opus 5')).join(' | '));
  await page.keyboard.type('opus 5 '); await at(200);
  await page.evaluate(() => [...document.querySelectorAll('.agent-menu-row')].find((b) => b.textContent === 'Claude Opus 5')?.click()); await at(400);
  let b = await bar();
  check('Claude Opus 5 shows a Thinking toggle, off', b.model === 'Claude Opus 5' && b.think === 'false', JSON.stringify(b));
  check('a wide bar shows Fast and Thinking in words', b.words.length === 2 && b.words.every((d) => d !== 'none'), JSON.stringify(b.words));
  await shot('agentcursor-wide');
  // Narrow the sidebar to 300px.
  const h = await page.evaluate(() => { const r = document.querySelector('.agent-resize').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  const w = await page.evaluate(() => document.querySelector('.agent-slot').getBoundingClientRect().width);
  await page.mouse.move(h.x, h.y); await page.mouse.down(); await page.mouse.move(h.x + (w - 300), h.y, { steps: 6 }); await page.mouse.up(); await at(400);
  b = await bar();
  check('narrow bar: Fast and Thinking show only their marks', b.words.every((d) => d === 'none'), JSON.stringify(b.words));
  await shot('agentcursor-1');
  await page.evaluate(() => document.querySelector('.agent-think')?.click()); await at(300);
  b = await bar();
  check('the toggle switches to the thinking id, same effort', b.think === 'true' && /^claude-opus-5-thinking-/.test(b.id), JSON.stringify(b));
  await page.evaluate(() => document.querySelector('.agent-fast:not(.agent-think)')?.click()); await at(300);
  b = await bar();
  check('Fast on top of thinking', b.think === 'true' && b.fast === 'true' && /^claude-opus-5-thinking-.*-fast$/.test(b.id), JSON.stringify(b));
  await shot('agentcursor-2');
  await page.evaluate(() => document.querySelector('.agent-think')?.click()); await at(300);
  b = await bar();
  check('and back off, keeping Fast', b.think === 'false' && b.fast === 'true' && /^claude-opus-5-(low|medium|high|xhigh|max)-fast$/.test(b.id), JSON.stringify(b));
  // Opus 5.5 is only listed without thinking: no toggle.
  await page.evaluate(() => document.querySelector('.agent-model')?.click()); await at(300);
  await page.keyboard.type('opus 5.5'); await at(200);
  await page.evaluate(() => [...document.querySelectorAll('.agent-menu-row')].find((x) => x.textContent === 'Claude Opus 5.5')?.click()); await at(300);
  b = await bar();
  check('Opus 5.5 (no thinking version) has no Thinking toggle', b.model === 'Opus 5.5' && b.think == null, JSON.stringify(b));
  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
}
