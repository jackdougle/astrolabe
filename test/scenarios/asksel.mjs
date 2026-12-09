// Text selected in a note brings up a box under it; a question typed there goes to the agent last run in a terminal,
// in a new terminal tab, with the passage. A stand-in "codex" script records what it was given.
export default async function ({ page, run, type, work, shot }) {
  const fs = await import('node:fs');
  const at = (ms) => page.waitForTimeout(ms);
  fs.mkdirSync(`${work}/bin`, { recursive: true });
  fs.writeFileSync(`${work}/bin/codex`, '#!/bin/sh\nn=$(ls "$(dirname "$0")"/../asked-* 2>/dev/null | wc -l | tr -d " ")\nfor a in "$@"; do printf "[%s]\\n" "$a"; done > "$(dirname "$0")/../asked-$n.txt"\necho ASKED\n');
  fs.chmodSync(`${work}/bin/codex`, 0o755);
  const checks = [];
  const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`); };
  const box = () => page.evaluate(() => {
    const b = document.querySelector('.ask-box');
    if (!b || getComputedStyle(b).display === 'none') return null;
    const r = b.getBoundingClientRect();
    return { top: r.top, left: r.left, typing: b.classList.contains('is-typing'), placeholder: b.querySelector('input').placeholder, focused: document.activeElement === b.querySelector('input') };
  });
  const asked = (n) => { try { return fs.readFileSync(`${work}/asked-${n}.txt`, 'utf8'); } catch { return null; } };
  const termTabs = () => page.evaluate(() => window.__store.getState().tabs.length);

  await run(`cd ${work}`);
  // Codex becomes the agent to ask once it has been run in a terminal, model flag and all.
  await run(`${work}/bin/codex --model gpt-test hello`, 1500);
  fs.rmSync(`${work}/asked-0.txt`, { force: true });
  await page.keyboard.press('Meta+o'); await at(400); await type('plan'); await page.keyboard.press('Enter'); await at(1500);
  check('no box before anything is selected', !(await box()));

  // A word double-clicked in the rendered note.
  const word = await page.evaluate(() => {
    const p = [...document.querySelectorAll('.rich p')].find((x) => x.textContent.includes('A paragraph'));
    const t = p.firstChild; const r = document.createRange(); r.setStart(t, 2); r.setEnd(t, 11);
    const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, bottom: b.bottom };
  });
  await page.mouse.dblclick(word.x, word.y); await at(400);
  let b = await box();
  check('box shows under a rendered selection', !!b && b.top > word.bottom && b.top < word.bottom + 20, b && `top ${Math.round(b.top)} vs line bottom ${Math.round(word.bottom)}`);
  check('it names the last agent', b?.placeholder === 'Ask codex about this…', b?.placeholder);
  check('the note keeps the keyboard', !b?.focused);
  await shot('asksel-1');

  // Click the box, type, Enter.
  const before = await termTabs();
  await page.mouse.click(b.left + 60, b.top + 12); await at(200);
  b = await box();
  check('clicking the box takes the keyboard into it', !!b?.typing && b.focused);
  check('the passage stays marked', await page.evaluate(() => !!CSS.highlights?.get('astrolabe-ask')));
  await type(`what's "this"! about?`);
  await shot('asksel-2');
  await page.keyboard.press('Enter'); await at(4000);
  check('a terminal tab opens', (await termTabs()) === before + 1);
  const got = asked(0);
  console.log('asked with:\n' + got);
  check('agent got its kept flag, then one message', !!got && got.startsWith('[--model]\n[gpt-test]\n[what\'s "this"! about?'), '');
  check('message holds the passage and path', !!got && got.includes('paragraph') && got.includes('plan.md'));
  check('box goes away after asking', !(await box()));
  check('keyboard is back in the note', await page.evaluate(() => !!document.activeElement?.closest('.rich')));
  await shot('asksel-3');

  // Raw view: lines selected with the keyboard, ⌥↩ goes to the box.
  await page.evaluate(() => { const s = window.__store.getState(); const p = Object.values(s.panes).find((x) => x.kind === 'editor'); s.toggleRendered(p.id, p.active); }); await at(900);
  await page.evaluate(() => document.querySelector('.editor-host textarea, .editor-host .native-edit-context')?.focus()); await at(200);
  await page.keyboard.press('Meta+ArrowUp'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+End'); await at(400);
  b = await box();
  check('box shows under a raw selection', !!b && !b.typing);
  await page.keyboard.press('Alt+Enter'); await at(200);
  b = await box();
  check('⌥↩ takes the keyboard into the box', !!b?.typing && b.focused);
  await type('second question'); await page.keyboard.press('Enter'); await at(4000);
  const got2 = asked(1);
  console.log('asked with:\n' + got2);
  check('raw ask says which lines', !!got2 && /lines 3–5 of/.test(got2));
  // Esc puts it away for that selection; a new selection brings it back.
  await page.keyboard.press('Shift+ArrowUp'); await at(400);
  check('box back for a changed selection', !!(await box()));
  await page.keyboard.press('Alt+Enter'); await at(150); await page.keyboard.press('Escape'); await at(300);
  check('Esc puts it away', !(await box()));
  await page.keyboard.press('ArrowLeft'); await at(300);
  check('no box with nothing selected', !(await box()));
  console.log(checks.every(Boolean) ? 'ALL PASS' : `${checks.filter((x) => !x).length} FAILED`);
}
