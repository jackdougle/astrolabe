// Capture input to a stand-in agent. Leave the real clipboard and agent accounts alone.
import fs from 'node:fs';
import assert from 'node:assert/strict';
export const settings = { autoUpdate: false };

export default async function ({ page, run, work }) {
  const png = fs.readFileSync('build/icon.png').toString('base64');
  fs.writeFileSync(work + '/codex', "#!/bin/sh\nstty raw -echo\nprintf '\\033[?2004h'\ncat > received\n", { mode: 0o755 });
  await run('cd ' + work, 400);
  await run('./codex', 500);
  const paste = async (count, text = '', drop = false) => {
    await page.evaluate(({ count, text, png, drop }) => {
      const dt = new DataTransfer();
      for (let i = 0; i < count; i++) dt.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'shot' + i + '.png', { type: 'image/png' }));
      if (text) dt.setData('text/plain', text);
      const options = { bubbles: true, cancelable: true };
      document.querySelector('.xterm-helper-textarea').dispatchEvent(drop
        ? new DragEvent('drop', { dataTransfer: dt, ...options })
        : new ClipboardEvent('paste', { clipboardData: dt, ...options }));
    }, { count, text, png, drop });
    await page.waitForTimeout(350);
  };
  const received = () => fs.readFileSync(work + '/received', 'utf8');
  await paste(1);
  await paste(1, 'https://example.org/image.png?long=1');
  assert.equal(received(), '\x16\x16');
  console.log('PASS screenshots and images with a URL use the native image shortcut');
  await paste(2, '', true);
  await paste(0, 'data:image/png;base64,' + png);
  const parts = [...received().matchAll(/\x1b\[200~([^\x1b]+)\x1b\[201~/g)].map(m => m[1]);
  assert.equal(parts.length, 3);
  for (const file of parts) assert.ok(file.endsWith('.png') && fs.readFileSync(file).toString('base64') === png);
  console.log('PASS a multiple drop and data URL deliver three separate, intact files');
}
