import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { utils, write } from '@e965/xlsx';

export const settings = { autoUpdate: false };
export default async function ({ app, page, work, shot }) {
  const open = (file) => page.evaluate((p) => window.__store.getState().openFile(p), file);
  const visible = (selector) => page.locator(selector).first().waitFor({ timeout: 5000 });
  const cell = (text) => page.getByRole('cell', { name: text, exact: true }).first().waitFor({ timeout: 5000 });
  const pdf = path.join(work, 'Sample #1.PDF');
  fs.writeFileSync(pdf, Buffer.from(await app.evaluate(async ({ BrowserWindow }) => [...await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})])));
  await open(pdf);
  await visible('iframe[title="Sample #1.PDF"]');
  await page.waitForFunction(() => document.querySelector('iframe').src.startsWith('blob:'));
  await shot('document-pdf');
  assert(page.frames().some((f) => f.url().startsWith('chrome-extension://')), 'Chromium PDF viewer');
  console.log('ok  PDF viewer');

  const word = path.join(work, 'Word #1.docx');
  const zip = new JSZip();
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Word example</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`);
  fs.writeFileSync(word, await zip.generateAsync({ type: 'nodebuffer' }));
  await open(word);
  await page.frameLocator('iframe[title="Word #1.docx"][sandbox]').getByText('Word example').waitFor({ timeout: 5000 });
  console.log('ok  sandboxed DOCX');

  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([['Date', 'Amount'], ['Alice', { t: 'n', v: 1234.5, z: '0.00' }]]), 'First');
  utils.book_append_sheet(book, utils.aoa_to_sheet([['Bob']]), 'Second');
  for (const ext of ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods']) {
    const file = path.join(work, 'Table #2.' + ext);
    fs.writeFileSync(file, write(book, { type: 'buffer', bookType: ext }));
    await open(file);
    await cell('Alice');
    if (ext === 'xlsx') await cell('1234.50');
    await page.getByRole('button', { name: 'Second', exact: true }).click({ timeout: 3000 });
    await cell('Bob');
    if (ext === 'xlsx') {
      const changed = utils.book_new();
      utils.book_append_sheet(changed, utils.aoa_to_sheet([['Revised']]), 'New');
      fs.writeFileSync(file, write(changed, { type: 'buffer', bookType: ext }));
      await cell('Revised');
    }
    console.log('ok  two sheets', ext);
  }

  const csv = path.join(work, 'Data.csv');
  fs.writeFileSync(csv, 'id,name\n001,"Hello, 世界"\n');
  await open(csv);
  await cell('001'); await cell('Hello, 世界');
  await page.keyboard.press('Meta+Shift+r');
  await visible('.editor-host .view-line');
  await page.evaluate((p) => window.__monaco.editor.getModels().find((m) => m.uri.path === p).setValue('id,name\n002,Changed'), csv);
  await page.keyboard.press('Meta+Shift+r');
  await cell('Changed');
  assert(fs.readFileSync(csv, 'utf8').includes('001'));
  console.log('ok  CSV grid, raw view and unsaved edits');

  const tsv = path.join(work, 'Data.tsv');
  fs.writeFileSync(tsv, Array.from({ length: 502 }, (_, i) => i + '\tvalue ' + i).join('\n'));
  await open(tsv); await cell('value 0');
  await page.getByLabel('Next rows').click({ timeout: 3000 }); await cell('value 501');
  console.log('ok  TSV pagination');

  for (const ext of ['pdf', 'docx', 'xlsx']) {
    const file = path.join(work, 'broken.' + ext);
    fs.writeFileSync(file, 'broken');
    await open(file);
    await visible('.document-preview .editor-error');
  }
  await open(path.join(work, 'main.py'));
  await page.getByText('greet', { exact: true }).first().waitFor({ timeout: 5000 });
  console.log('ok  corrupt files and return to text');

  if (process.env.PREVIEW_SAMPLES) {
    for (const sample of JSON.parse(process.env.PREVIEW_SAMPLES)) {
      await open(path.resolve(sample));
      await page.waitForTimeout(900);
      await shot('real-' + path.extname(sample).slice(1));
      if (sample.endsWith('.docx')) {
        const body = page.frameLocator('iframe').locator('body');
        assert(await body.evaluate((el) => el.scrollWidth <= el.clientWidth), 'Word fits the pane');
      }
      if (sample.endsWith('.xlsx')) {
        console.log('sheets', await page.locator('.sheet-tabs button').allTextContents());
        await page.locator('.sheet-tabs button').last().click({ timeout: 3000 });
        await shot('real-second');
      }
    }
  }
}
