// The tab row is the same colour as the terminal under it (and the front tab's folder with them).
export default async ({ page, shot }) => {
  await page.waitForTimeout(600);
  await shot('rowtint');
  const read = await page.evaluate(() => {
    const bg = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).backgroundColor : null; };
    const front = document.querySelector('.tab-group.is-front');
    return { app: bg('.app'), topbar: bg('.topbar'), folder: bg('.tab-group.is-front'), folderImage: front && getComputedStyle(front).backgroundImage, termArea: bg('.term-area'), termPane: bg('.term-pane') };
  });
  console.log('backgrounds', JSON.stringify(read));
  const clear = (c) => c === 'rgba(0, 0, 0, 0)';
  console.log(clear(read.topbar) && clear(read.folder) && /1px/.test(read.folderImage || '') && clear(read.termArea) && clear(read.termPane) ? 'PASS row, folder and terminal add nothing over the window tint' : 'FAIL a layer adds its own colour');
};
