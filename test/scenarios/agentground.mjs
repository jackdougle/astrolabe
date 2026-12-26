// The AI sidebar's ground: nothing over the window's tint, as see-through as the terminals and editors; a faint grid
// behind the header and the conversation that is gone by the top of the box; glass on the box and on your messages;
// the model button's list; the working animation in each agent's colours.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+o'); await at(400); await page.keyboard.type('plan'); await page.keyboard.press('Enter'); await at(1500);
  await page.keyboard.press('Meta+r'); await at(800);
  await page.evaluate(() => {
    const now = Date.now();
    window.__chat.setState({ messages: [
      { id: 'a', role: 'user', text: 'What does the plan say about the first item?', provider: 'claude', at: now },
      { id: 'b', role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'It lists **two items** and one open task.\n\n- first item\n- second item\n\nThe code block echoes `hi`.' }] },
      { id: 'c', role: 'user', text: 'And the tasks?', provider: 'claude', at: now },
      { id: 'd', role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'One open, one done.' }] },
    ] });
  });
  await at(500);

  const look = await page.evaluate(() => {
    const px = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
    const cs = (sel, pseudo) => { const el = document.querySelector(sel); return el && getComputedStyle(el, pseudo); };
    const root = getComputedStyle(document.documentElement);
    const upper = document.querySelector('.agent-upper').getBoundingClientRect();
    const field = document.querySelector('.agent-field').getBoundingClientRect();
    const grid = cs('.agent-upper', '::before');
    return {
      slot: cs('.agent-slot').backgroundColor, editor: cs('.editor-pane')?.backgroundColor, bgDeep: root.getPropertyValue('--bg-deep').trim(),
      gridImage: grid.backgroundImage.length > 0 && grid.backgroundImage !== 'none', gridMask: grid.maskImage || grid.webkitMaskImage,
      upperBottom: upper.bottom, fieldTop: field.top,
      fieldBlur: cs('.agent-field').backdropFilter, userBlur: cs('.agent-msg.is-user').backdropFilter, fieldBg: cs('.agent-field').backgroundColor,
    };
  });
  check('the ground adds nothing over the window tint, like the editor', look.slot === 'rgba(0, 0, 0, 0)' && look.slot === look.editor, `${look.slot}; editor ${look.editor}`);
  check('the grid is drawn, with a fade', look.gridImage && /radial-gradient/.test(look.gridMask), look.gridMask);
  check('the grid layer ends above the box', look.upperBottom <= look.fieldTop, `${look.upperBottom} <= ${look.fieldTop}`);
  check('the box is glass', /blur/.test(look.fieldBlur) && /rgba|\/ 0\.6/.test(look.fieldBg), `${look.fieldBlur}; ${look.fieldBg}`);
  check('your messages are glass', /blur/.test(look.userBlur), look.userBlur);
  await shot('agentground-dark');
  await page.evaluate(() => {
    const r = document.querySelector('.agent-slot').getBoundingClientRect();
    window.__clip = { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  const clip = await page.evaluate(() => window.__clip);
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-panel.png`, clip });

  // The model button opens a list above it; picking one changes the model and closes it.
  await page.click('.agent-model'); await at(300);
  const menu = await page.evaluate(() => {
    const m = document.querySelector('.agent-menu'); const btn = document.querySelector('.agent-model');
    return m && { rows: [...m.querySelectorAll('.agent-menu-row')].map((r) => r.textContent), ticked: m.querySelector('.agent-menu-row.is-on')?.textContent, above: m.getBoundingClientRect().bottom <= btn.getBoundingClientRect().top, focus: document.activeElement?.classList.contains('agent-menu-find') };
  });
  check('the model button opens a list of models above it', menu && menu.rows.length > 1 && menu.above, JSON.stringify(menu));
  check('the chosen one is ticked and its search box has the keyboard', !!menu?.ticked && menu.ticked === menu.rows[0] && menu?.focus, JSON.stringify(menu));
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-menu.png`, clip });
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await at(300);
  const picked = await page.evaluate(() => ({ menu: !!document.querySelector('.agent-menu'), label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude, focus: document.activeElement?.classList.contains('agent-input') }));
  check('arrows and Enter pick a model and close the list', !picked.menu && picked.label === menu?.rows[2]?.replace(/^Claude /, '') && !!picked.model && picked.focus, JSON.stringify(picked));
  await page.click('.agent-model'); await at(250);
  await page.click('.agent-menu-row:nth-of-type(1)'); await at(250);
  const clicked = await page.evaluate(() => ({ menu: !!document.querySelector('.agent-menu'), label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude }));
  check('clicking a model picks it', !clicked.menu && clicked.label === menu?.rows[0]?.replace(/^Claude /, '') && !!clicked.model, JSON.stringify(clicked));
  // A narrow sidebar: opening the list must not slide the sidebar sideways, and the list stays inside it.
  await page.evaluate(() => window.__chat.setState({ width: 250 })); await at(400);
  const before = await page.evaluate(() => document.querySelector('.agent-panel').getBoundingClientRect().left);
  await page.click('.agent-model'); await at(300);
  const still = await page.evaluate(() => ({ left: document.querySelector('.agent-panel').getBoundingClientRect().left, scroll: document.querySelector('.agent-clip').scrollLeft, menuRight: document.querySelector('.agent-menu')?.getBoundingClientRect().right, edge: document.querySelector('.agent-panel').getBoundingClientRect().right }));
  check('opening the model list leaves the sidebar in place', Math.abs(still.left - before) < 0.5 && still.scroll === 0 && still.menuRight <= still.edge, JSON.stringify({ before, ...still }));
  await page.keyboard.press('Escape'); await at(200);
  await page.evaluate(() => window.__chat.setState({ width: null })); await at(400);
  await page.click('.agent-model'); await at(250);
  await page.click('.agent-menu-row:nth-of-type(3)'); await at(250);
  const clicked2 = await page.evaluate(() => ({ label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude }));
  check('clicking another model picks that one', clicked2.label === menu?.rows[2]?.replace(/^Claude /, '') && !!clicked2.model, JSON.stringify(clicked2));
  // Only the chosen agent's models are listed; Claude Code's carry their version numbers.
  await page.click('.agent-model'); await at(1500);
  const groups = await page.evaluate(() => [...document.querySelectorAll('.agent-menu-group')].map((g) => ({ head: g.querySelector('.agent-menu-head')?.textContent, rows: [...g.querySelectorAll('.agent-menu-row')].map((r) => r.textContent) })));
  check('the list holds only the chosen agent\'s models', groups.length === 1 && /^Claude Code/.test(groups[0].head), JSON.stringify(groups));
  check('Claude Code\'s models show their numbers', ['Claude Fable 5.2', 'Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5'].every((n) => groups[0]?.rows.includes(n)), JSON.stringify(groups[0]?.rows));
  await page.evaluate(() => [...document.querySelectorAll('.agent-menu-row')].find((r) => r.textContent === 'Claude Opus 5.5')?.click()); await at(300);
  const opus = await page.evaluate(() => ({ effort: document.querySelector('.agent-effort')?.textContent, fast: !!document.querySelector('.agent-fast') }));
  check('Opus has an effort button and a Fast button', !!opus.effort && opus.fast, JSON.stringify(opus));
  await page.click('.agent-effort'); await page.click('.agent-effort'); await page.click('.agent-fast'); await at(200);
  const tuned = await page.evaluate(() => ({ tune: window.__chat.getState().tune?.claude, model: window.__chat.getState().models?.claude }));
  check('effort and fast are kept for Claude Code', tuned.model === 'claude-opus-5-5' && tuned.tune?.effort === 'max' && tuned.tune?.fast === true, JSON.stringify(tuned));
  await page.click('.agent-model'); await at(300); await page.evaluate(() => [...document.querySelectorAll('.agent-menu-row')].find((r) => r.textContent === 'Claude Sonnet 5.5')?.click()); await at(300);
  const sonnet = await page.evaluate(() => ({ effort: document.querySelector('.agent-effort')?.textContent, fast: !!document.querySelector('.agent-fast') }));
  check('Sonnet keeps the effort and has no Fast button', /Max/.test(sonnet.effort ?? '') && !sonnet.fast, JSON.stringify(sonnet));
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-claude-bar.png`, clip });
  // Codex: its catalog's efforts and Fast tier.
  await page.click('.agent-provider:nth-child(2)'); await at(5000);
  await page.click('.agent-model'); await at(300); await page.click('.agent-menu-row:nth-of-type(2)'); await at(300);
  const codex = await page.evaluate(() => ({ model: document.querySelector('.agent-model-name')?.textContent, effort: document.querySelector('.agent-effort')?.textContent, fast: !!document.querySelector('.agent-fast') }));
  check('a Codex model has its effort (its default first) and Fast', /Medium/.test(codex.effort ?? '') && codex.fast, JSON.stringify(codex));
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-codex-bar.png`, clip });
  await page.click('.agent-provider:nth-child(4)'); await at(8000);
  // Cursor's variants fold into one model each, with an effort button and a Fast button beside it.
  const cur = await page.evaluate(() => {
    const ids = (window.__chat.getState().status.cursor?.models ?? []).map((m) => m.id);
    const base = ids.map((id) => id.match(/^(.*)-(low|medium|high)$/)).find((m) => m && ids.includes(`${m[1]}-${m[2]}-fast`) && ids.includes(`${m[1]}-high`) && ids.includes(`${m[1]}-low`));
    return { n: ids.length, id: base?.[0] };
  });
  if (cur.id) {
    await page.evaluate((id) => window.__chat.setState((c) => ({ provider: 'cursor', models: { ...c.models, cursor: id } })), cur.id); await at(300);
    const ui = await page.evaluate(() => ({ effort: document.querySelector('.agent-effort')?.textContent, fast: !!document.querySelector('.agent-fast'), model: document.querySelector('.agent-model-name')?.textContent }));
    check('a Cursor model shows its effort and a Fast button, its name without them', !!ui.effort && ui.fast && !/\b(Low|Medium|High|Fast)\b/.test(ui.model), JSON.stringify(ui));
    await page.click('.agent-effort'); await at(200);
    const e1 = await page.evaluate(() => window.__chat.getState().models.cursor);
    check('the effort button switches to the next effort\'s id', e1 !== cur.id && e1.replace(/-(none|minimal|low|medium|high|xhigh|max)\b/, '') === cur.id.replace(/-(none|minimal|low|medium|high|xhigh|max)\b/, ''), `${cur.id} → ${e1}`);
    await page.click('.agent-fast'); await at(200);
    const f1 = await page.evaluate(() => ({ id: window.__chat.getState().models.cursor, on: document.querySelector('.agent-fast')?.classList.contains('is-on') }));
    check('Fast switches to the fast id of the same effort', f1.id === `${e1}-fast` && f1.on, JSON.stringify(f1));
    await page.screenshot({ path: `${process.env.SHOTS}/agentground-cursor.png`, clip });
    await page.click('.agent-model'); await at(400);
    const cg = await page.evaluate(() => { const g = document.querySelector('.agent-menu-group.tint-cursor'); if (document.querySelectorAll('.agent-menu-group').length !== 1) return { rows: -1 }; return { rows: g?.querySelectorAll('.agent-menu-row').length, more: g?.querySelector('.agent-menu-more')?.textContent, first: g?.querySelector('.agent-menu-row')?.textContent }; });
    check('Cursor\'s section shows 20 or so models and a row for the rest', cg.rows >= 18 && cg.rows <= 21 && /^Show all \d+$/.test(cg.more ?? ''), JSON.stringify(cg));
    await page.screenshot({ path: `${process.env.SHOTS}/agentground-cursor-menu.png`, clip });
    await page.keyboard.press('Escape'); await at(200);
    await page.evaluate(() => window.__chat.setState({ provider: 'claude' })); await at(200);
  } else check('Cursor lists effort variants to test with', false, JSON.stringify(cur));
  const ph = await page.evaluate(() => getComputedStyle(document.querySelector('.agent-input'), '::placeholder').color);
  check('the placeholder is fainter', /\/ 0\.55\)|, 0\.55\)/.test(ph), ph);
  await page.click('.agent-model'); await at(200); await page.mouse.click(clip.x + clip.width / 2, clip.y + 18); await at(200);
  check('a click elsewhere closes it', !(await page.evaluate(() => !!document.querySelector('.agent-menu'))));

  // Working: the logo and word in the agent's colours, a ring running round the box; per agent.
  for (const provider of ['claude', 'codex', 'antigravity', 'cursor']) {
    await page.evaluate((provider) => {
      const c = window.__chat.getState();
      window.__chat.setState({ provider, turn: 'test', messages: [...c.messages.filter((m) => !m.pending), { id: 'p' + provider, role: 'agent', provider, at: Date.now(), pending: true, items: [] }] });
    }, provider);
    await at(900);
    const w = await page.evaluate(() => {
      const logo = document.querySelector('.agent-thinking-logo'); const ring = getComputedStyle(document.querySelector('.agent-field'), '::before');
      return { logo: logo && getComputedStyle(logo).color, anim: logo && getComputedStyle(logo).animationName, ring: ring.opacity, ringAnim: ring.animationName, word: document.querySelector('.agent-thinking-word')?.textContent };
    });
    check(`${provider}: thinking shows in its colours with a running ring`, /^[a-z-]+$/.test(w.word || '') && w.anim === 'ag-beat' && w.ring === '1' && w.ringAnim === 'ag-spin', JSON.stringify(w));
    await page.screenshot({ path: `${process.env.SHOTS}/agentground-busy-${provider}.png`, clip });
  }
  await page.evaluate(() => { const c = window.__chat.getState(); window.__chat.setState({ provider: 'claude', turn: null, messages: c.messages.filter((m) => !m.pending) }); });
  await at(300);

  // Transparency slider and liquid glass mode (Settings › Appearance).
  await page.evaluate(() => window.__store?.getState?.().openPalette?.('appearance'));
  await at(400);
  const hasSlider = await page.evaluate(() => !!document.querySelector('.palette-slider input'));
  if (!hasSlider) { await page.keyboard.press('Meta+s'); await at(300); await page.keyboard.type('appearance'); await page.keyboard.press('Enter'); await at(400); }
  const slider = await page.$('.palette-slider input');
  check('Appearance has a transparency slider', !!slider);
  if (slider) {
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 }); await page.mouse.up(); await at(300);
    const t = await page.evaluate(() => ({ out: document.querySelector('.palette-slider output')?.textContent, alpha: getComputedStyle(document.documentElement).getPropertyValue('--alpha-focused').trim() }));
    check('dragging it to the middle makes the window about 35% see-through', /^3[3-7]%$/.test(t.out) && Math.abs(parseFloat(t.alpha) - 0.65) < 0.03, JSON.stringify(t));
    await page.screenshot({ path: `${process.env.SHOTS}/agentground-palette.png` });
  }
  const glassRow = await page.$('.palette-row:has(.palette-label:text-is("Liquid glass mode"))') ?? await page.$('text=Liquid glass mode');
  await glassRow?.click(); await at(500);
  const g = await page.evaluate(() => ({ on: document.documentElement.classList.contains('is-glass'), editor: getComputedStyle(document.querySelector('.editor-pane')).backgroundColor, pal: document.querySelector('.palette') && getComputedStyle(document.querySelector('.palette')).backdropFilter }));
  check('liquid glass mode turns on, the editor goes see-through and the palette is glass', g.on && g.editor === 'rgba(0, 0, 0, 0)' && /blur/.test(g.pal || ''), JSON.stringify(g));
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-glass-palette.png` });
  await page.keyboard.press('Escape'); await at(200); await page.keyboard.press('Escape'); await at(400);
  await shot('agentground-glass');
  await page.keyboard.press('Meta+0'); await at(900);
  await shot('agentground-glass-light');
  await page.keyboard.press('Meta+0'); await at(600);
  await page.evaluate(() => { const s = window.__store?.getState?.(); s?.updateSettings?.({ glass: false, opacityFocused: 0.95, opacityUnfocused: 0.89 }); });
  await at(400);

  await page.keyboard.press('Meta+0'); await at(900);
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-light-panel.png`, clip });
  await shot('agentground-light');
  await page.keyboard.press('Meta+0'); await at(400);

  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
  if (!checks.every(Boolean)) process.exitCode = 1;
}
