// Capture input to a stand-in agent. Leave the real clipboard and agent accounts alone.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
export const settings = { autoUpdate: false };

export default async function ({ page, run, work, cfg }) {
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

  // Claude Code attaches only pictures in folders it may read: where it was started, and the paste folder it is given.
  await page.keyboard.press('Meta+t');
  await page.waitForTimeout(1200);
  fs.writeFileSync(work + '/claude', "#!/bin/sh\nstty raw -echo\nprintf '\\033[?2004h'\ncat > received-claude\n", { mode: 0o755 });
  fs.mkdirSync(cfg + '/desktop');
  fs.copyFileSync('build/icon.png', cfg + '/desktop/my shot.png');
  fs.copyFileSync('build/icon.png', work + '/inside.png');
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', 'build/icon.png', '--out', cfg + '/desktop/phone.heic'], { stdio: 'ignore' });
  await run('cd ' + work, 400);
  await run('print -r -- "$ASTROLABE_CLAUDE_CONTEXT" > context; alias claude claudex > aliases', 400);
  await run('./claude', 500);
  // A File from a file input carries its real path, as one copied in Finder does.
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'probe'; i.style.display = 'none'; document.body.append(i); });
  await page.setInputFiles('#probe', [cfg + '/desktop/my shot.png', cfg + '/desktop/phone.heic', work + '/inside.png']);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    for (const f of document.getElementById('probe').files) dt.items.add(f);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(1500);
  const sent = [...fs.readFileSync(work + '/received-claude', 'utf8').matchAll(/\x1b\[200~([^\x1b]+)\x1b\[201~/g)].map((m) => m[1]);
  assert.equal(sent.length, 3);
  const pasted = cfg + '/pasted/';
  assert.ok(sent[0].startsWith(pasted) && sent[0].endsWith('-my-shot.png') && fs.readFileSync(sent[0]).toString('base64') === png);
  assert.ok(sent[1].startsWith(pasted) && sent[1].endsWith('-phone.png') && fs.readFileSync(sent[1]).subarray(1, 4).toString() === 'PNG');
  assert.equal(sent[2], work + '/inside.png');
  console.log('PASS Claude gets pictures from elsewhere as PNG copies in the paste folder, and its own folder\'s by their path');
  assert.deepEqual(JSON.parse(fs.readFileSync(work + '/context', 'utf8')).permissions, { additionalDirectories: [cfg + '/pasted'] });
  assert.match(fs.readFileSync(work + '/aliases', 'utf8'), /ASTROLABE_CLAUDE_CONTEXT/);
  console.log('PASS Claude is launched with the paste folder readable');
}
