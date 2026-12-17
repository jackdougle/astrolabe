// The AI sidebar's ground: half the editor's solid colour over the terminal's tint, so between the two; a faint grid
// behind the header and the conversation that is gone by the top of the box; glass on the box and on your messages;
// the model button's list; the working animation in each agent's colours.
export default async function ({ page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+o'); await at(400); await page.keyboard.type('plan'); await page.keyboard.press('Enter'); await at(1500);
  await page.keyboard.press('Control+Meta+i'); await at(800);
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
  check('the ground is the editor colour at half strength over the window tint', /rgba?\(.*0\.5\)$/.test(look.slot) || /\/ 0\.5\)/.test(look.slot), `${look.slot}; editor ${look.editor}`);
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
    return m && { rows: [...m.querySelectorAll('.agent-menu-row')].map((r) => r.textContent), ticked: m.querySelector('.agent-menu-row.is-on')?.textContent, above: m.getBoundingClientRect().bottom <= btn.getBoundingClientRect().top, focus: document.activeElement === m };
  });
  check('the model button opens a list of models above it', menu && menu.rows.length > 1 && menu.above, JSON.stringify(menu));
  check('the chosen one is ticked and the list has the keyboard', menu?.ticked === 'Default' && menu?.focus, JSON.stringify(menu));
  await page.screenshot({ path: `${process.env.SHOTS}/agentground-menu.png`, clip });
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await at(300);
  const picked = await page.evaluate(() => ({ menu: !!document.querySelector('.agent-menu'), label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude, focus: document.activeElement?.classList.contains('agent-input') }));
  check('arrows and Enter pick a model and close the list', !picked.menu && picked.label === menu?.rows[2] && !!picked.model && picked.focus, JSON.stringify(picked));
  await page.click('.agent-model'); await at(250);
  await page.click('.agent-menu-row:nth-of-type(1)'); await at(250);
  const clicked = await page.evaluate(() => ({ menu: !!document.querySelector('.agent-menu'), label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude }));
  check('clicking a model picks it', !clicked.menu && clicked.label === menu?.rows[0] && clicked.model === '', JSON.stringify(clicked));
  await page.click('.agent-model'); await at(250);
  await page.click('.agent-menu-row:nth-of-type(3)'); await at(250);
  const clicked2 = await page.evaluate(() => ({ label: document.querySelector('.agent-model-name')?.textContent, model: window.__chat.getState().models?.claude }));
  check('clicking another model picks that one', clicked2.label === menu?.rows[2] && !!clicked2.model, JSON.stringify(clicked2));
  await page.click('.agent-model'); await at(200); await page.mouse.click(clip.x + 40, clip.y + 300); await at(200);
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
    check(`${provider}: thinking shows in its colours with a running ring`, w.word === 'Thinking' && w.anim === 'ag-breathe' && w.ring === '1' && w.ringAnim === 'ag-spin', JSON.stringify(w));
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
  check('liquid glass mode turns on, the editor goes see-through and the palette is glass', g.on && /\/ 0\.5|, 0\.5/.test(g.editor) && /blur/.test(g.pal || ''), JSON.stringify(g));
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
