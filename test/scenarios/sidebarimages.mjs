import fs from 'node:fs';
import assert from 'node:assert/strict';
export const settings = { autoUpdate: false };

export function setupAgents(cfg) {
  const dir = cfg + '/bin';
  fs.mkdirSync(dir);
  for (const name of ['claude', 'codex']) {
    fs.writeFileSync(dir + '/' + name, `#!/bin/sh
case "$1" in
  auth|login) echo "Logged in"; exit 0 ;;
  debug) echo '{"models":[{"slug":"mock"}]}'; exit 0 ;;
  -p) head -n 1 > "${cfg}/claude.input"; echo '{"type":"result","session_id":"session1"}' ;;
  exec) echo '{"type":"thread.started","thread_id":"thread1"}' ;;
esac
printf '%s\\n' "$@" > "${cfg}/${name}.args"
`, { mode: 0o755 });
  }
  return dir;
}

export default async function ({ page, cfg, shot }) {
  const png = fs.readFileSync('build/icon.png').toString('base64');
  const input = page.locator('.agent-input');
  const add = async (drop = false) => {
    await input.evaluate((el, { png, drop }) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'example.png', { type: 'image/png' }));
      data.setData('text/plain', 'https://example.com/image');
      const opts = { bubbles: true, cancelable: true };
      el.dispatchEvent(drop ? new DragEvent('drop', { ...opts, dataTransfer: data }) : new ClipboardEvent('paste', { ...opts, clipboardData: data }));
    }, { png, drop });
    await page.waitForFunction(() => document.querySelector('.agent-compose img')?.naturalWidth > 0);
  };
  const send = async (text) => {
    assert.equal(await input.evaluate((el) => el.value), '');
    await input.fill(text);
    await input.press('Enter');
    await page.waitForFunction(() => !window.__chat.getState().turn && !document.querySelector('.agent-compose img'));
    assert.equal(await page.locator('.agent-error').count(), 0);
  };
  await page.keyboard.press('Control+Meta+i');
  await input.waitFor();
  await page.locator('.agent-provider').nth(0).click();
  await add();
  await shot('image-chip');
  await page.locator('.agent-compose [aria-label="Remove image"]').click();
  assert.equal(await page.locator('.agent-compose img').count(), 0);
  await add(true);
  await send('look here');
  const args = name => fs.readFileSync(cfg + '/' + name + '.args', 'utf8').trim().split('\n');
  assert.ok(args('claude').includes('--input-format'));
  const [image, text] = JSON.parse(fs.readFileSync(cfg + '/claude.input', 'utf8')).message.content;
  assert.ok(image.source.media_type === 'image/png' && image.source.data === png);
  assert.equal(text.text, 'look here');
  console.log('PASS preview and remove, then drop to Claude with actual image bytes on stdin');
  await page.locator('.agent-provider').nth(1).click();
  for (const resumed of [false, true]) {
    await add();
    await send('look again');
    const flags = args('codex');
    assert.equal(flags.includes('resume'), resumed);
    assert.ok(flags.includes('--image'));
    assert.ok(fs.readFileSync(flags[flags.indexOf('--image') + 1]).toString('base64') === png);
    assert.ok(!flags.at(-1).includes('https://example.com/image'));
  }
  console.log('PASS Codex receives an intact image on first and resumed turns');
}
