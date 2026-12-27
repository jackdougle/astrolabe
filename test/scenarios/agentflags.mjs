// AI sidebar: a safeguard flagging a message (another model answers, or none can) never leaves the conversation stuck,
// and says what happened; while Claude thinks, a sentence from its thinking's summary says what it is doing. A
// stand-in for Claude Code prints the events the message lists (as JSON between @@ marks).
import fs from 'node:fs';
import path from 'node:path';
export const settings = { autoUpdate: false };
const model = (id, name, more = {}) => ({ value: id, resolvedModel: id, displayName: name, supportedEffortLevels: ['low', 'high'], ...more });
export function setupAgents(cfg) {
  const bin = path.join(cfg, 'agents'); fs.mkdirSync(bin, { recursive: true });
  const models = [model('claude-opus-5-6', 'Opus 5.6', { supportsFastMode: true }), model('claude-sonnet-5-6', 'Sonnet 5.6')];
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs');
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
const out = (o) => console.log(JSON.stringify(o));
if (!process.argv.includes('--no-session-persistence')) fs.appendFileSync(${JSON.stringify(path.join(cfg, 'args.jsonl'))}, JSON.stringify(process.argv.slice(2)) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: ${JSON.stringify(models)} } } }); return; }
  if (m.type !== 'user') return;
  const text = m.message.content.at(-1).text;
  fs.appendFileSync(${JSON.stringify(path.join(cfg, 'prompts.jsonl'))}, JSON.stringify(text) + '\\n');
  const lines = JSON.parse(text.split('@@').at(-2));
  for (const l of lines) { if (l.wait) await new Promise((r) => setTimeout(r, l.wait)); else out(l); }
  if (!lines.some((l) => l.type === 'result')) out({ type: 'result', subtype: 'success', session_id: 's' + Date.now() });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });
  return bin;
}
const delta = (msg, text) => ({ type: 'stream_event', api_message_id: msg, event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } } });
const thinkStart = { type: 'stream_event', api_message_id: 'm0', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } } };
const think = (thinking) => ({ type: 'stream_event', api_message_id: 'm0', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } } });
const refusal = "API Error: Opus 5.6 can't help with this. Start a new session to continue.\n\nSend feedback with /feedback or learn more: https://www.anthropic.com/legal/aup";

export default async function ({ page, cfg, shot }) {
  page.setDefaultTimeout(8000);
  const at = (ms) => page.waitForTimeout(ms);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : `  (${extra})`}`); };
  const lines = (f) => fs.readFileSync(path.join(cfg, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const lastArgs = () => lines('args.jsonl').at(-1);
  const flag = (a, name) => (a.includes(name) ? a[a.indexOf(name) + 1] : null);
  const start = async (events, words = '') => { await page.locator('.agent-input').fill(`${words}@@${JSON.stringify(events)}@@`); await page.locator('.agent-input').press('Enter'); };
  const ended = () => page.waitForFunction(() => !window.__chat.getState().turn, null, { timeout: 15000 });
  const last = () => page.evaluate(() => window.__chat.getState().messages.at(-1));
  const textOf = (m) => (m.items ?? []).filter((i) => i.kind === 'text').map((i) => i.text).join('');
  await page.keyboard.press('Control+Meta+i'); await page.locator('.agent-input').waitFor(); await page.locator('.agent-provider').nth(0).click();
  await at(1500); // the model list

  // What it is doing, from its thinking.
  await start([thinkStart, think("I'm reading the README to see how the tests run. Next I'll"), { wait: 900 }, think(' open the test folder.'), { wait: 900 }, delta('m1', 'Here is the answer.'), { wait: 600 }]);
  await page.locator('.agent-doing').waitFor(); await at(150);
  let doing = await page.locator('.agent-doing-text').innerText();
  check('a sentence from the thinking says what it is doing', doing === "I'm reading the README to see how the tests run", doing);
  check('under the working word, with dots that keep going', (await page.locator('.agent-working .agent-thinking-word').count()) === 1 && (await page.locator('.agent-doing .agent-dots i').count()) === 3);
  const wave = await page.evaluate(() => { const d = document.querySelector('.agent-doing'); const w = [...d.querySelectorAll('.agent-wave')]; return { italic: getComputedStyle(d).fontStyle, n: w.length, letters: d.querySelector('.agent-doing-text').textContent.length, delays: w.map((x) => x.getAnimations()[0]?.effect.getTiming().delay ?? -1), anim: w.every((x) => x.getAnimations().length === 1) ? 'wave' : 'none', dur: w[0].getAnimations()[0]?.effect.getTiming().duration }; });
  check('in italics, one wave running through its letters and then the dots', wave.italic === 'italic' && wave.anim === 'wave' && wave.n === wave.letters + 3 && wave.delays.every((d, i) => i === 0 || d - wave.delays[i - 1] === 85) && wave.dur > wave.n * 85, JSON.stringify({ ...wave, delays: wave.delays.slice(-4) }));
  await shot('agentflags-doing');
  await page.waitForFunction(() => document.querySelector('.agent-doing-text')?.textContent.startsWith('Next'));
  check('it moves on as the thinking does', (await page.locator('.agent-doing-text').innerText()) === "Next I'll open the test folder");
  await page.waitForFunction(() => !document.querySelector('.agent-doing') && [...document.querySelectorAll('.agent-md')].some((e) => e.textContent.includes('Here is the answer')));
  check('and goes once the reply is being written', (await page.locator('.agent-doing').count()) === 0);
  await ended();
  const settings = JSON.parse(flag(lastArgs(), '--settings'));
  check('thinking summaries are asked for', settings.showThinkingSummaries === true, JSON.stringify(settings));
  check('the model picked is sent', flag(lastArgs(), '--model') === 'claude-opus-5-6', flag(lastArgs(), '--model'));

  // Flagged, and another model answers: what the refused attempt wrote goes, and the conversation stays on the new model.
  await start([delta('m2', 'Partial words the safeguard stopped'), { wait: 300 },
    { type: 'system', subtype: 'model_refusal_fallback', original_model: 'claude-opus-5-6', fallback_model: 'claude-opus-5-5' }, { wait: 300 }, delta('m3', 'The real answer.')]);
  await ended(); await at(200);
  let m = await last();
  check('the refused attempt\'s words are taken back', textOf(m) === 'The real answer.', JSON.stringify(textOf(m)));
  const note = await page.locator('.agent-note').last().innerText();
  check('it says which model answered and why', /Safeguards flagged this, so Opus 5.5 is answering instead of Opus 5.6/.test(note), note);
  check('the model button shows the stand-in', (await page.locator('.agent-model-name').innerText()) === 'Opus 5.5' && (await page.locator('.agent-model.is-fallback').count()) === 1, await page.locator('.agent-model-name').innerText());
  await shot('agentflags-fallback');
  await start([delta('m4', 'Next answer.')], 'and then? '); await ended();
  check('the next message goes to the stand-in, without fast mode', flag(lastArgs(), '--model') === 'claude-opus-5-5' && JSON.parse(flag(lastArgs(), '--settings')).fastMode === false, lastArgs().join(' '));
  await page.locator('.agent-model').click(); await at(300);
  await page.locator('.agent-menu-row', { hasText: 'Opus 5.6' }).click(); await at(200);
  check('picking a model goes back to it', (await page.locator('.agent-model.is-fallback').count()) === 0 && (await page.locator('.agent-model-name').innerText()) === 'Opus 5.6');
  await start([delta('m5', 'ok')]); await ended();
  check('and sends it', flag(lastArgs(), '--model') === 'claude-opus-5-6');
  const sessionBefore = flag(lastArgs(), '--resume');

  // Flagged, and nothing can answer: no softlock. The session is dropped and the next message starts afresh without it.
  await start([delta('m6', 'Half a sentence'), { type: 'system', subtype: 'model_refusal_no_fallback', original_model: 'claude-opus-5-6' },
    { type: 'result', subtype: 'success', is_error: true, result: refusal, session_id: 'flagged-session' }], 'FLAGGED-WORDS ');
  await ended(); await at(200);
  m = await last();
  const said = await page.locator('.agent-note').last().innerText();
  check('a refusal says what happened, in plain words', /Safeguards flagged this, and Opus 5.6 can't answer it/.test(said) && /starts Claude afresh/.test(said), said);
  check('no raw error, and the half-written words go', !m.error && textOf(m) === '' && (await page.locator('.agent-error').count()) === 0, JSON.stringify(m).slice(0, 300));
  check('the box is free to use again', await page.locator('.agent-input').isEnabled() && !(await page.evaluate(() => window.__chat.getState().turn)));
  await shot('agentflags-refused');
  await start([delta('m7', 'Back to work.')], 'NEXT-WORDS '); await ended();
  const a = lastArgs(); const p = lines('prompts.jsonl').at(-1);
  check('the next message starts a new session', !a.includes('--resume'), a.join(' '));
  check('handed the conversation without the flagged exchange', p.includes('Here is this conversation so far') && p.includes('The real answer.') && !p.includes('FLAGGED-WORDS') && !p.includes("can't answer"), p.slice(0, 400));
  check('and the reply after it is kept', textOf(await last()) === 'Back to work.');
  check('(the session before had been resumed as usual)', !!sessionBefore);

  // The older wording, with no system message, counts too; and a reply with nothing in it says so.
  await start([{ type: 'result', subtype: 'success', is_error: true, result: 'Claude Code is unable to respond to this request, which appears to violate our Usage Policy (https://www.anthropic.com/legal/aup).', session_id: 'x' }]); await ended();
  check('the old Usage Policy wording is understood', (await last()).flagged && /can't answer it/.test(await page.locator('.agent-note').last().innerText()));
  await start([{ type: 'result', subtype: 'success', session_id: 'y' }]); await ended();
  check('an empty reply says so', /stopped without replying/.test((await last()).error ?? ''), (await last()).error);
  await page.locator('.agent-note-go').first().click(); await at(200);
  check('"New conversation" starts again', await page.evaluate(() => window.__chat.getState().messages.length === 0));
  console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
}
