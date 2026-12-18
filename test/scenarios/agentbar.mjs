// The AI sidebar: ⌃⌘I opens it on the right at 35% of the editors' width, 1 point smaller than notes text in the
// interface sans; messages go to stand-in "claude" and "codex" programs that print the real programs' JSON events and
// record what they were given; the session is resumed on the next message; switching agent hands over the earlier
// conversation; ⇧⇥ steps through the agent's models; only a signed-out agent shows a notice; a passage asked about
// from a note lands in the same conversation; the panel drags to another width.
export default async function ({ page, run, type, work, shot, cfg }) {
  const fs = await import('node:fs');
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const bin = process.env.ASTROLABE_AGENT_PATH;
  const said = (who) => fs.readdirSync(work).filter((f) => f.startsWith(`${who}-`)).sort().map((f) => fs.readFileSync(`${work}/${f}`, 'utf8'));
  const chat = () => page.evaluate(() => { const c = window.__chat.getState(); return { open: c.open, provider: c.provider, turn: !!c.turn, sessions: c.sessions, n: c.messages.length, quote: c.quote, status: c.status }; });
  const idle = async () => { for (let i = 0; i < 60; i++) { if (!(await chat()).turn) return; await at(100); } };

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+o'); await at(400); await type('plan'); await page.keyboard.press('Enter'); await at(1500);

  // Open it.
  const room = await page.evaluate(() => document.querySelector('.area.is-editors')?.getBoundingClientRect().width);
  await page.keyboard.press('Control+Meta+i'); await at(700);
  const look = await page.evaluate(() => {
    const p = document.querySelector('.agent-panel'); const slot = document.querySelector('.agent-slot');
    const note = document.querySelector('.rich p');
    const cs = p && getComputedStyle(p);
    return p && { w: slot.getBoundingClientRect().width, win: window.innerWidth, right: slot.getBoundingClientRect().right, size: parseFloat(cs.fontSize), noteSize: note && parseFloat(getComputedStyle(note).fontSize), family: cs.fontFamily, focused: document.activeElement?.classList.contains('agent-input') };
  });
  check('⌃⌘I opens the sidebar', !!look);
  check('35% of the editors\' width, at the right edge', look && Math.abs(look.w - room * 0.35) < 3 && Math.abs(look.right - look.win) < 1, look && `${look.w} of ${room}`);
  check('text 1 point smaller than the note', look && Math.abs(look.noteSize - look.size - 4 / 3) < 0.05, look && `${look.size} vs note ${look.noteSize}`);
  const head = await page.evaluate(() => { const h = document.querySelector('.agent-head'); return { line: getComputedStyle(h).borderBottomWidth, logos: h.querySelectorAll('.agent-provider svg path').length, words: [...h.querySelectorAll('.agent-provider')].map((b) => b.textContent).join('') }; });
  check('the logos sit at the top with no line under them', head.line === '0px' && head.logos === 4 && head.words === '', JSON.stringify(head));
  check('in the interface sans', look?.family.startsWith('"Instrument Sans'), look?.family);
  check('the keyboard is in its box', look?.focused);
  await at(1200);
  let c = await chat();
  check('Claude Code is checked and signed in', c.status.claude?.signedIn === true, JSON.stringify(c.status.claude));
  check('signed in, nothing is said about it', !(await page.evaluate(() => !!document.querySelector('.agent-notice'))));
  check('its models are listed, with no Default entry', (c.status.claude?.models ?? []).map((m) => m.name).join(',') === 'Claude Fable 5.2,Claude Opus 5.5,Claude Sonnet 5.5,Claude Haiku 5.5', JSON.stringify(c.status.claude?.models));
  check('with nothing picked, the first model shows at its own effort', await page.evaluate(() => document.querySelector('.agent-model')?.textContent === 'Fable 5.2' && document.querySelector('.agent-effort')?.textContent === 'High'),
    await page.evaluate(() => `${document.querySelector('.agent-model')?.textContent} / ${document.querySelector('.agent-effort')?.textContent}`));
  await page.keyboard.press('Shift+Tab'); await at(200);
  check('⇧⇥ steps to the next model', await page.evaluate(() => window.__chat.getState().models.claude === 'claude-opus-5-5' && document.querySelector('.agent-model')?.textContent === 'Opus 5.5'));
  check('the editors stop where the sidebar starts', await page.evaluate(() => {
    const s = document.querySelector('.agent-slot').getBoundingClientRect(); const m = document.querySelector('.app-main').getBoundingClientRect();
    const z = [...document.querySelectorAll('.top-tabs .zone')].map((z) => z.getBoundingClientRect().right);
    return Math.abs(m.right - s.left) < 1.5 && Math.max(...z) <= s.left + 1.5;
  }));

  // First message: streamed, rendered as Markdown, and the program got a print-mode command line.
  await type('hello there'); await page.keyboard.press('Enter'); await at(300); await idle(); await at(200);
  let claude = said('claude');
  check('claude ran once in print mode with streaming JSON', claude.length === 1 && claude[0].includes('[-p]') && claude[0].includes('[stream-json]') && !claude[0].includes('[--resume]'), claude[0]?.replace(/\n/g, ' '));
  check('may edit by default', claude[0]?.includes('[acceptEdits]'));
  check('the chosen model is passed', claude[0]?.includes('[--model]\n[claude-opus-5-5]') && claude[0]?.includes('[--effort]\n[high]'));
  check('the reply streams in as Markdown', await page.evaluate(() => [...document.querySelectorAll('.agent-msg.is-agent .agent-md strong')].some((s) => s.textContent === 'there')));
  check('the tool it used is shown', await page.evaluate(() => document.querySelector('.agent-tool-name')?.textContent === 'Read'));
  c = await chat();
  check('its session is kept', c.sessions.claude?.id === 'sess-claude-1', JSON.stringify(c.sessions));
  await shot('agentbar-1');

  // Second message resumes it.
  await type('and again'); await page.keyboard.press('Enter'); await at(300); await idle();
  claude = said('claude');
  check('the next message resumes the same session', claude[1]?.includes('[--resume]\n[sess-claude-1]'), claude[1]?.replace(/\n/g, ' '));
  check('and sends only the new message', claude[1] && !claude[1].includes('hello there'));

  // Clicking Codex's logo switches to it, and it is told what it missed.
  await page.evaluate(() => document.querySelectorAll('.agent-provider')[1]?.click()); await at(800);
  c = await chat();
  check('its logo switches to Codex', c.provider === 'codex');
  check('Codex not logged in says you can log in', await page.evaluate(() => /You can log in to Codex/.test(document.querySelector('.agent-notice')?.textContent ?? '')));
  await shot('agentbar-2');
  await type('your view?'); await page.keyboard.press('Enter'); await at(300); await idle();
  let codex = said('codex');
  check('codex ran exec --json with a read-write sandbox', codex[0]?.includes('[exec]\n[--json]') && codex[0].includes('sandbox_mode="workspace-write"'), codex[0]?.replace(/\n/g, ' '));
  check('codex was given the earlier conversation', codex[0]?.includes('hello there') && codex[0].includes('Claude Code: [used Read') && codex[0].includes('Hi **there**') && codex[0].includes('your view?'));
  await type('more'); await page.keyboard.press('Enter'); await at(300); await idle();
  codex = said('codex');
  check('codex resumes its thread', codex[1]?.includes('[exec]\n[resume]') && codex[1].includes('[thread-9]') && !codex[1].includes('hello there'), codex[1]?.replace(/\n/g, ' '));

  // Back to Claude: it is caught up on the Codex part only.
  await page.evaluate(() => document.querySelector('.agent-provider')?.click()); await at(300);
  await page.evaluate(() => document.querySelector('.agent-input')?.focus());
  await type('back to you'); await page.keyboard.press('Enter'); await at(300); await idle();
  claude = said('claude');
  check('claude is told only what it missed', claude[2]?.includes('your view?') && claude[2].includes('Codex: codex says hi') && !claude[2].includes('hello there'), '');

  // A passage asked about from the note joins the same conversation.
  const before = (await chat()).n;
  const word = await page.evaluate(() => {
    const p = [...document.querySelectorAll('.rich p')].find((x) => x.textContent.includes('A paragraph'));
    const t = p.firstChild; const r = document.createRange(); r.setStart(t, 2); r.setEnd(t, 11);
    const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.dblclick(word.x, word.y); await at(500);
  const box = await page.evaluate(() => { const b = document.querySelector('.ask-box'); if (!b || getComputedStyle(b).display === 'none') return null; const r = b.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 12, placeholder: b.querySelector('input').placeholder }; });
  check('the ask box just says "Ask about this…"', box?.placeholder === 'Ask about this…', box?.placeholder);
  if (box) { await page.mouse.click(box.x, box.y); await at(200); await type('what is this?'); await page.keyboard.press('Enter'); await at(300); await idle(); }
  c = await chat();
  check('it appends to the conversation', c.n === before + 2, `${before} -> ${c.n}`);
  claude = said('claude');
  check('with the passage and the note\'s path', claude[3]?.includes('what is this?') && claude[3].includes('paragraph') && claude[3].includes('plan.md'));
  check('the passage shows above the question', await page.evaluate(() => /plan\.md/.test([...document.querySelectorAll('.agent-quote-from')].pop()?.textContent ?? '')));

  // ⌃⌘I with words selected brings them along as a chip.
  await page.mouse.dblclick(word.x, word.y); await at(400);
  await page.keyboard.press('Control+Meta+i'); await at(500);
  c = await chat();
  check('⌃⌘I with a selection attaches it', !!c.quote && c.quote.path.endsWith('plan.md'), JSON.stringify(c.quote)?.slice(0, 80));
  check('and the keyboard goes to the sidebar', await page.evaluate(() => document.activeElement?.classList.contains('agent-input')));
  // ⌘← in the box moves the caret, not the editor's history.
  await type('abc'); await page.keyboard.press('Meta+ArrowLeft'); await at(100);
  check('⌘← stays in the text box', await page.evaluate(() => { const el = document.activeElement; return el?.classList.contains('agent-input') && el.selectionStart === 0; }));
  await page.keyboard.press('Escape'); await at(100);
  check('Esc drops the chip first', !(await chat()).quote);
  await shot('agentbar-3');

  // Drag it wider.
  const h = await page.evaluate(() => { const r = document.querySelector('.agent-resize').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  await page.mouse.move(h.x, h.y); await page.mouse.down(); await page.mouse.move(h.x - 120, h.y, { steps: 6 }); await page.mouse.up(); await at(400);
  const w2 = await page.evaluate(() => document.querySelector('.agent-slot').getBoundingClientRect().width);
  check('dragging its edge widens it', Math.abs(w2 - (look.w + 120)) < 4, `${look.w} -> ${w2}`);

  // ⌃⌘I again (keyboard in the sidebar) hides it.
  await page.evaluate(() => document.querySelector('.agent-input')?.focus());
  await page.keyboard.press('Control+Meta+i'); await at(700);
  check('⌃⌘I hides it again', !(await page.evaluate(() => !!document.querySelector('.agent-slot.is-open'))));
  console.log(`${checks.filter(Boolean).length}/${checks.length} passed`);
}
