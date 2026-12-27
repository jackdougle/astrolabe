// AI sidebar: ↑ and ↓ in the box step through earlier prompts and drafts, drafts outlive the sidebar closing, a sent
// message can be changed by clicking it (while a reply is being written too), and a stopped reply says so quietly.
// The stand-in for Claude Code writes a few words and then waits; told to stop, it exits with 143 as the real one does.
import fs from 'node:fs';
import path from 'node:path';
export const settings = { autoUpdate: false };
export function setupAgents(cfg) {
  const bin = path.join(cfg, 'agents'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
process.on('SIGTERM', () => process.exit(143));
const out = (o) => console.log(JSON.stringify(o));
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [] } } }); return; }
  const text = m.message.content.at(-1).text;
  require('fs').appendFileSync(${JSON.stringify(path.join(cfg, 'given.txt'))}, text + '\\n=====\\n');
  out({ type: 'system', subtype: 'init', session_id: 's' + process.pid });
  if (text.includes('silent')) return;
  out({ type: 'assistant', message: { id: 'x', content: [{ type: 'text', text: 'Some words of a reply.' }] } });
  if (!text.includes('wait')) out({ type: 'result', subtype: 'success', session_id: 's' + process.pid });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });
  return bin;
}

export default async function ({ page, cfg, shot }) {
  page.setDefaultTimeout(8000);
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || extra === '' ? '' : `  (${extra})`}`); };
  const box = page.locator('.agent-input');
  const press = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await at(60); } };
  const has = async (name, want) => { const got = await box.evaluate((el) => el.value); check(name, got === want, JSON.stringify(got)); };
  const ended = () => page.waitForFunction(() => !window.__chat.getState().turn, null, { timeout: 15000 });
  const send = async (text) => { await box.focus(); await page.keyboard.type(text); await press('Enter'); };
  const said = () => page.evaluate(() => window.__chat.getState().messages.map((m) => m.text ?? (m.items ?? []).map((i) => i.text ?? '').join('')));
  const toggle = async () => { await page.keyboard.press('Meta+r'); await at(700); };

  await toggle(); await box.waitFor();
  await page.locator('.agent-provider').nth(0).click();
  await press('ArrowUp');
  await has('nothing earlier: ↑ does nothing', '');
  for (const t of ['first prompt', 'second prompt', 'third prompt']) { await send(t); await ended(); await at(100); }

  // Stepping, and back to what was being written.
  await page.keyboard.type('half a thought');
  await press('ArrowUp'); await has('↑ brings back the last prompt', 'third prompt');
  check('the caret is at its end', await box.evaluate((el) => el.selectionStart === el.value.length));
  await press('ArrowUp', 'ArrowUp'); await has('↑ again goes further back', 'first prompt');
  await press('ArrowUp'); await has('it stops at the first', 'first prompt');
  await box.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await press('ArrowDown', 'ArrowDown', 'ArrowDown'); await has('↓ comes back to the draft', 'half a thought');
  await press('ArrowDown'); await has('↓ at the draft does nothing', 'half a thought');

  // The draft left behind when an earlier prompt is sent instead.
  await press('ArrowUp', 'Enter'); await ended(); await at(100);
  check('the recalled prompt is sent', (await said()).at(-2) === 'third prompt', JSON.stringify(await said()));
  await press('ArrowUp'); await has('then ↑ is the prompt just sent', 'third prompt');
  await press('ArrowUp'); await has('and then the draft it was sent instead of', 'half a thought');
  await press('ArrowDown', 'ArrowDown'); await has('↓ ends at the empty box', '');

  // A cleared draft; one word is not kept.
  await page.keyboard.type('cleared by mistake'); await press('Meta+a', 'Backspace', 'ArrowUp'); await has('a cleared draft comes back', 'cleared by mistake');
  await press('Meta+a', 'Backspace'); await page.keyboard.type('hm'); await press('Meta+a', 'Backspace', 'ArrowUp'); await has('a single cleared word is not kept', 'cleared by mistake');
  await press('ArrowDown');

  // A draft of several lines: the arrows move in it first.
  await page.keyboard.type('line one'); await press('Shift+Enter'); await page.keyboard.type('line two');
  await press('ArrowUp'); await has('↑ on the second line stays in the draft', 'line one\nline two');
  await press('ArrowUp'); await has('↑ on the first line goes to the last prompt', 'cleared by mistake');
  await press('ArrowDown'); await has('and ↓ returns', 'line one\nline two');
  await press('Meta+a', 'Backspace');
  const long = 'a long prompt that wraps '.repeat(12).trim();
  await page.keyboard.type(long); await press('ArrowUp'); await has('↑ on a wrapped row stays in the draft', long);
  await press('Meta+a', 'Backspace');

  // Closing the sidebar.
  await page.keyboard.type('kept while closed'); await toggle(); await toggle();
  await has('a draft survives closing the sidebar', 'kept while closed');
  await press('ArrowUp'); await toggle(); await toggle(); await box.focus();
  await press('Meta+ArrowUp');
  check('⌘↑ goes to the start of the box', await box.evaluate((el) => el.selectionStart === 0));
  await press('ArrowUp'); await has('so does one left for an earlier prompt', 'kept while closed');
  await press('Meta+a', 'Backspace');
  await page.evaluate(() => window.__chat.setState({ messages: [], sessions: {} })); await at(100);
  await press('ArrowUp', 'ArrowUp'); check('they outlast the conversation', (await box.evaluate((el) => el.value)).length > 0);
  await press('Meta+a', 'Backspace');

  // Stop.
  await send('please wait one'); await page.locator('.agent-md', { hasText: 'Some words' }).waitFor();
  await page.locator('.agent-send.is-stop').click(); await ended(); await at(200);
  check('a stopped reply says so', (await page.locator('.agent-stopped').innerText()) === 'Response was stopped');
  check('with no error', (await page.locator('.agent-error').count()) === 0);
  const look = await page.locator('.agent-stopped').evaluate((el) => { const c = getComputedStyle(el); return `${c.fontStyle} ${c.fontFamily} ${c.color}`; });
  check('in serif italics', /^italic "Literata/.test(look), look);
  await send('silent please'); await at(500); await page.locator('.agent-send.is-stop').click(); await ended(); await at(200);
  check('also when nothing had been written', (await page.locator('.agent-stopped').count()) === 2 && (await page.locator('.agent-error').count()) === 0);
  await shot('agentprompts-stopped');

  // Editing by a click, idle and while a reply is being written.
  const mine = page.locator('.agent-user-text'); const edit = page.locator('.agent-edit-input');
  await mine.first().click(); await at(150);
  check('a click opens a sent message', (await edit.evaluate((el) => el.value)) === 'please wait one');
  await shot('agentprompts-edit');
  await box.click(); await at(150); check('clicking away unchanged closes it', (await edit.count()) === 0);
  await mine.first().click(); await at(100); await press('Escape');
  check('Esc closes it, back to the box', (await edit.count()) === 0 && await box.evaluate((el) => document.activeElement === el));
  await mine.first().click(); await at(100); await page.locator('.agent-edit-btn', { hasText: 'Send' }).click(); await at(400);
  check('Send works on an unchanged message', JSON.stringify((await said())[0]) === '"please wait one"' && (await said()).length === 2, JSON.stringify(await said()));
  const old = await page.evaluate(() => window.__chat.getState().turn?.id);
  await mine.first().click(); await at(100); await press('Meta+a'); await page.keyboard.type('changed question'); await press('Enter'); await ended(); await at(300);
  const after = await said();
  check('one can be changed while a reply is being written', !!old && JSON.stringify(after) === JSON.stringify(['changed question', 'Some words of a reply.']), JSON.stringify(after));
  check('the stopped reply leaves nothing behind', (await page.locator('.agent-stopped, .agent-error').count()) === 0);
  check('the new words are sent alone', fs.readFileSync(path.join(cfg, 'given.txt'), 'utf8').split('\n=====\n').at(-2).trim().startsWith('changed question'));
  check('the keyboard is back in the box', await box.evaluate((el) => document.activeElement === el));
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('astrolabe.agentPrompts')).at(-1));
  check('the changed prompt is the newest for ↑', kept === 'changed question', kept);

  // Lists in the box.
  await press('Meta+a', 'Backspace');
  const caret = () => box.evaluate((el) => [el.selectionStart, el.selectionEnd]);
  await page.keyboard.type('1. alpha'); await press('Shift+Enter');
  await has('⇧↩ starts the next number', '1. alpha\n2. ');
  await page.keyboard.type('beta'); await press('Tab');
  await has('⇥ nests it under the item above, from 1', '1. alpha\n   1. beta');
  check('the caret stays at the end of its words', JSON.stringify(await caret()) === JSON.stringify([19, 19]), JSON.stringify(await caret()));
  await press('Shift+Enter'); await page.keyboard.type('gamma');
  await has('the nested list counts on', '1. alpha\n   1. beta\n   2. gamma');
  await press('Shift+Tab');
  await has('⇧⇥ brings it out, numbered on from the level it joins', '1. alpha\n   1. beta\n2. gamma');
  await press('Shift+Enter'); await press('Shift+Enter');
  await has('⇧↩ on an empty top-level item ends the list', '1. alpha\n   1. beta\n2. gamma\n');
  await press('Meta+z', 'Meta+z');
  check('⌘Z undoes the list steps', (await box.evaluate((el) => el.value)).startsWith('1. alpha\n   1. beta\n2. gamma'), JSON.stringify(await box.evaluate((el) => el.value)));
  await press('Meta+a', 'Backspace');
  await page.keyboard.type('- one'); await press('Shift+Enter', 'Tab'); await page.keyboard.type('two');
  await has('bullets nest under the bullet', '- one\n  - two');
  await press('Shift+Enter', 'Shift+Enter');
  await has('⇧↩ on an empty nested item steps out a level', '- one\n  - two\n- ');
  const model = await page.evaluate(() => JSON.stringify(window.__chat.getState().models));
  await press('Meta+a', 'Backspace'); await page.keyboard.type('plain words'); await press('Shift+Tab');
  check('⇧⇥ off a list still picks the next model', await page.evaluate(() => JSON.stringify(window.__chat.getState().models)) !== model);
  await press('Meta+a', 'Backspace');
  await page.keyboard.type('Plan:'); await press('Shift+Enter'); await page.keyboard.type('1. first'); await press('Shift+Enter', 'Tab'); await page.keyboard.type('a long nested point that should wrap under its own words rather than under the marker '.repeat(2).trim()); await press('Shift+Enter', 'Shift+Tab');
  await has('an empty item at the end of a list', 'Plan:\n1. first\n   1. a long nested point that should wrap under its own words rather than under the marker a long nested point that should wrap under its own words rather than under the marker\n2. ');
  await press('Enter'); await ended(); await at(300);
  check('the empty item is not sent', (await said()).at(-2).endsWith('marker'), JSON.stringify((await said()).at(-2)));
  const lis = await page.locator('.agent-msg.is-user').last().locator('.agent-li').evaluateAll((els) => els.map((e) => [e.querySelector('.agent-li-mark').textContent, Math.round(e.getBoundingClientRect().left)]));
  check('a sent list shows its items a level in each', lis.length === 2 && lis[0][0] === '1.' && lis[1][0] === '1.' && lis[1][1] > lis[0][1], JSON.stringify(lis));
  const hang = await page.locator('.agent-msg.is-user').last().locator('.agent-li-text').last().evaluate((el) => { const r = [...el.getClientRects()]; const range = document.createRange(); range.selectNodeContents(el); const rows = [...range.getClientRects()]; return rows.length > 1 && Math.abs(rows.at(-1).left - rows[0].left) < 2; });
  check('a wrapped item hangs under its words', hang);
  await shot('agentprompts-lists');

  // The box is a text box like any other.
  await box.focus(); await press('Meta+a', 'Backspace');
  await page.keyboard.type('one two three'); await press('Alt+Backspace'); await has('⌥⌫ deletes a word', 'one two ');
  await press('Meta+Backspace'); await has('⌘⌫ deletes to the line start', '');
  await page.keyboard.type('hello world'); await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'); await page.keyboard.type('big ');
  await has('typing in the middle', 'hello big world');
  await press('Meta+z'); await has('⌘Z takes back the last word typed', 'hello world');
  await press('Meta+Shift+z'); await has('⇧⌘Z puts it back', 'hello big world');
  await press('Meta+ArrowRight', 'Shift+ArrowLeft', 'Shift+ArrowLeft'); await page.keyboard.type('X'); await has('typing over a selection replaces it', 'hello big worX');
  await page.keyboard.insertText(' pasted\r\nlines'); await has('inserted text with Windows line ends', 'hello big worX pasted\nlines');
  await press('Meta+a', 'Backspace'); await has('select all and delete', '');
  check('an empty box shows its placeholder', await box.evaluate((el) => el.classList.contains('is-empty') && getComputedStyle(el, '::before').content.includes('Message')));

  // A list item's wrapped rows start under its words, in the box.
  const words = 'this item is long enough that it wraps onto more rows of the box than one '.repeat(3).trim();
  await page.keyboard.type('1. ' + words); await press('Shift+Enter', 'Tab'); await page.keyboard.type(words);
  const rows = await box.evaluate((el) => [...el.children].map((div) => {
    const t = div.firstChild; const r = document.createRange();
    const open = /^\s*(\d+\.|-)\s+/.exec(t.nodeValue)[0].length;
    r.setStart(t, open); r.setEnd(t, open + 1); const word = r.getBoundingClientRect().left;
    r.selectNodeContents(div); const lines = [...r.getClientRects()].filter((x) => x.width > 0);
    const tops = [...new Set(lines.map((x) => Math.round(x.top)))];
    const later = lines.filter((x) => Math.round(x.top) > tops[0]).map((x) => x.left);
    return { word: Math.round(word), first: Math.round(lines[0].left), rows: tops.length, later: later.length ? Math.round(Math.min(...later)) : null };
  }));
  check('a long item wraps', rows[0].rows > 1 && rows[1].rows > 1, JSON.stringify(rows));
  check('its later rows start under its words', rows.every((r) => Math.abs(r.later - r.word) <= 1), JSON.stringify(rows));
  check('a nested item is a level further in', rows[1].word > rows[0].word + 15 && rows[1].first > rows[0].first + 15, JSON.stringify(rows));
  // (a copy event made here, so the real clipboard is left alone)
  const copied = await box.evaluate((el) => { el.setSelectionRange(0, el.value.length); const data = new DataTransfer(); el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain'); });
  check('copying takes the text with its indent', copied.includes('\n   1. this item'), JSON.stringify(copied.slice(0, 120)));
  await box.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await shot('agentprompts-boxlist');
  const c = await page.evaluate(() => { const c = document.querySelector('.agent-field > .rich-caret').getBoundingClientRect(); const el = document.querySelector('.agent-input'); const r = document.createRange(); const t = el.lastElementChild.firstChild; r.setStart(t, t.nodeValue.length); r.collapse(true); const e = r.getClientRects()[0]; return { cx: c.left, ex: e.left, cy: c.top, ey: e.top }; });
  check('the drawn caret is at the end of the text', Math.abs(c.cx + 1 - c.ex) < 2 && Math.abs(c.cy - c.ey) < 3, JSON.stringify(c));
  // The selection is drawn as in a note: one rounded shape behind the words, the browser's own left clear.
  await press('Meta+a');
  const sel = await page.evaluate(() => { const l = document.querySelector('.line-sel'); const d = [...(l?.children ?? [])]; const el = document.querySelector('.agent-input');
    return { boxes: d.length, round: d[0] && getComputedStyle(d[0]).borderTopLeftRadius, joined: d.length > 1 && Math.abs(d[0].getBoundingClientRect().bottom - d[1].getBoundingClientRect().top) < 0.6, clear: getComputedStyle(el.firstElementChild, '::selection').backgroundColor, has: el.classList.contains('has-sel') }; });
  check('a selection in the box is drawn, its lines joined and rounded', sel.has && sel.boxes > 3 && sel.round === '3px' && sel.joined && /rgba\(0, 0, 0, 0\)|transparent/.test(sel.clear), JSON.stringify(sel));
  await shot('agentprompts-boxsel');
  await press('ArrowRight');
  check('and goes with it', await page.evaluate(() => !document.querySelector('.line-sel')?.children.length));
  await press('Meta+a', 'Backspace');

  // A conversation saved before this, with the old line in it.
  await page.evaluate(() => { const k = 'astrolabe.agentChat'; window.__chat.setState({ messages: [{ id: 'o1', role: 'user', provider: 'claude', text: 'Older question' }, { id: 'o2', role: 'agent', provider: 'claude', items: [{ kind: 'text', text: 'Older words.', block: 'b' }], error: 'claude exited with code 143.' }] }); });
  await at(400); await page.reload(); await box.waitFor(); await at(800);
  check('an old "code 143" line reads the new way', (await page.locator('.agent-stopped').count()) === 1 && (await page.locator('.agent-error').count()) === 0);
  await page.keyboard.press('Meta+0'); await at(500); await shot('agentprompts-light');
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
