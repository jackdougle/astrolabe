// One real turn with the provider named in AGENT (default claude), through the AI sidebar. Spends a little of that
// subscription; not part of the usual checks.
export default async function ({ page, run, type, work }) {
  const at = (ms) => page.waitForTimeout(ms);
  await run(`cd ${work}`);
  await page.evaluate((p) => { window.__chat.setState({ provider: p, edit: false }); }, process.env.AGENT || 'claude');
  await page.keyboard.press('Control+Meta+i'); await at(600);
  await type('Reply with just the word pong'); await page.keyboard.press('Enter');
  for (let i = 0; i < 900; i++) { if (!(await page.evaluate(() => !!window.__chat.getState().turn))) break; await at(100); }
  const c = await page.evaluate(() => { const s = window.__chat.getState(); return { last: s.messages.at(-1), sessions: s.sessions, status: s.status }; });
  console.log(JSON.stringify(c, null, 1).slice(0, 1500));
  // The reply shows once (a thinking block before the text used to make the whole reply arrive a second time).
  const text = (c.last?.items ?? []).filter((p) => p.kind === 'text').map((p) => p.text).join('') || c.last?.text || '';
  const half = text.length / 2;
  console.log(`${text && !(text.length % 2 === 0 && text.slice(0, half) === text.slice(half)) ? 'PASS' : 'FAIL'} the reply is not doubled  (${JSON.stringify(text)})`);
}
