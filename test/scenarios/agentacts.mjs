// AI sidebar messages: copy (yours and replies), delete (yours and replies; every agent then starts afresh), and edit
// one of yours to send it again (it and everything after it go, the new words go in its place).
export default async function ({ app, page, run, work, shot }) {
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const clip = () => app.evaluate(({ clipboard }) => clipboard.readText());

  await run(`cd ${work}`);
  await page.keyboard.press('Meta+r'); await at(800);
  await page.evaluate(() => {
    const now = Date.now();
    window.__chat.setState({ sessions: { claude: { id: 'old', seen: 4 } }, messages: [
      { id: 'u1', role: 'user', text: 'First question', provider: 'claude', at: now },
      { id: 'a1', role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'First **answer**.' }, { kind: 'tool', name: 'Read', detail: '/tmp/x' }] },
      { id: 'u2', role: 'user', text: 'Second question', provider: 'claude', at: now },
      { id: 'a2', role: 'agent', provider: 'claude', at: now, items: [{ kind: 'text', text: 'Second answer.' }] },
    ] });
  });
  await at(400);
  const msgs = () => page.evaluate(() => window.__chat.getState().messages.map((m) => `${m.id}:${m.text ?? (m.items ?? []).map((i) => i.text ?? '').join('')}${m.pending ? '…' : ''}`));

  // Hover a reply: its actions show; copy takes its text (markdown kept, tool steps left out).
  const reply = page.locator('.agent-msg.is-agent').first();
  await reply.hover(); await at(250);
  const shown = await reply.locator('.agent-acts').evaluate((el) => getComputedStyle(el).opacity);
  check('actions show on hover', shown === '1', shown);
  check('a reply has copy and delete, no edit', (await reply.locator('.agent-act').count()) === 2);
  await shot('agentacts-hover');
  await reply.locator('.agent-act').first().click(); await at(200);
  check('copies a reply', (await clip()) === 'First **answer**.', JSON.stringify(await clip()));
  const mine = page.locator('.agent-msg.is-user').first();
  await mine.hover(); await at(250);
  check('your message has copy, edit and delete', (await mine.locator('.agent-act').count()) === 3);
  await mine.locator('.agent-act').first().click(); await at(200);
  check('copies your message', (await clip()) === 'First question', JSON.stringify(await clip()));

  // Delete the second reply.
  const second = page.locator('.agent-msg.is-agent').nth(1);
  await second.hover(); await at(250);
  await second.locator('.agent-act').last().click(); await at(300);
  check('deletes a reply', JSON.stringify(await msgs()) === JSON.stringify(['u1:First question', 'a1:First **answer**.', 'u2:Second question']), JSON.stringify(await msgs()));
  check('agents start afresh after a delete', await page.evaluate(() => Object.keys(window.__chat.getState().sessions).length === 0));
  // Delete one of yours.
  const q2 = page.locator('.agent-msg.is-user').nth(1);
  await q2.hover(); await at(250);
  await q2.locator('.agent-act').last().click(); await at(300);
  check('deletes your message', (await msgs()).length === 2, JSON.stringify(await msgs()));

  // Edit the first question and send it again.
  await page.evaluate(() => window.__chat.setState({ sessions: { claude: { id: 'old', seen: 2 } } }));
  await mine.hover(); await at(250);
  await mine.locator('.agent-act').nth(1).click(); await at(300);
  const box = page.locator('.agent-edit-input');
  check('edit opens in place with the words', (await box.evaluate((el) => el.value)) === 'First question');
  await shot('agentacts-edit');
  await page.keyboard.press('Escape'); await at(200);
  check('Esc leaves it as it was', (await page.locator('.agent-edit-input').count()) === 0 && (await msgs()).length === 2);
  await mine.hover(); await at(250);
  await mine.locator('.agent-act').nth(1).click(); await at(300);
  await page.keyboard.press('Meta+a'); await page.keyboard.type('Edited question'); await page.keyboard.press('Enter'); await at(400);
  const after = await msgs();
  check('edit replaces it and what came after, and sends', after.length === 2 && after[0].endsWith(':Edited question') && after[1].endsWith('…'), JSON.stringify(after));
  check('old session dropped', await page.evaluate(() => !window.__chat.getState().sessions.claude));
  await page.locator('.agent-send.is-stop').click().catch(() => {}); await at(1500);
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
