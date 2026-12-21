// Parse off the UI thread. Keep the workbook here and send only the displayed rectangle to the tab,
// even when a sparse sheet claims the whole Excel grid as its used range.
import { read, set_cptable, utils, type WorkBook, type CellObject } from '@e965/xlsx';

import * as codepages from '@e965/xlsx/dist/cpexcel';
set_cptable(codepages);

type Cell = { text: string; fill?: string; numeric?: boolean; formula?: string; link?: string; span?: number };
export type SheetPage = {
  names: string[]; index: number; columns: { label: string; width: number }[];
  rows: { number: number; cells: Cell[] }[];
  pageSize: number; row: number; column: number; height: number; width: number;
};
export type SheetRequest = {
  data?: Uint8Array | string; separator?: string; index: number; row: number; column: number;
};
let book: WorkBook;

function display(cell?: CellObject): Cell {
  if (!cell) return { text: '' };
  const rgb = cell.s?.fgColor?.rgb;
  const fill = cell.s?.patternType === 'solid' && /^[a-f\d]{6}$/i.test(rgb) ? '#' + rgb : undefined;
  const formula = cell.f && '=' + cell.f;
  const target = cell.l?.Target;
  const link = target && /^https?:\/\//i.test(target) ? target : undefined;
  return { text: cell.v == null ? formula ?? '' : cell.w ?? utils.format_cell(cell), numeric: cell.t === 'n', fill, formula, link };
}

function page({ data, separator, index, row, column }: SheetRequest): SheetPage {
  if (data !== undefined) {
    // SheetJS otherwise guesses a text format for almost any input, even a corrupt workbook.
    if (!separator && !(data instanceof Uint8Array && ((data[0] === 80 && data[1] === 75) ||
        (data[0] === 0xd0 && data[1] === 0xcf) || data[0] === 9))) throw new Error();
    book = read(data, { type: typeof data === 'string' ? 'string' : 'array', cellHTML: false, cellStyles: true,
      nodim: true, ...(separator ? { FS: separator, raw: true, codepage: 65001 } : {}) });
  }
  const names = book.SheetNames;
  const sheet = book.Sheets[names[index]];
  const range = sheet['!ref'] ? utils.decode_range(sheet['!ref']) : null;
  const height = range ? range.e.r + 1 : 0;
  const width = range ? range.e.c + 1 : 0;
  const columns = Array.from({ length: Math.min(64, width - column) }, (_, i) => {
    const c = column + i;
    const size = sheet['!cols']?.[c]?.wch;
    return { label: utils.encode_col(c), width: size ? Math.max(65, Math.min(480, Math.round(size * 7 + 22))) : 150 };
  });
  const pageSize = Math.min(500, Math.floor(12000 / (columns.length || 1)));
  const count = Math.min(pageSize, height - row);
  const rows = Array.from({ length: count }, (_, i) => {
    const number = row + i + 1;
    const cells = columns.map(({ label }) => display(sheet[label + number]));
    return { number, cells };
  });
  // Let long titles run into adjacent empty cells, as in Excel, without covering the next value.
  for (const { cells } of rows) {
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell.text || cell.numeric) continue;
      let space = columns[i].width;
      let next = i + 1;
      while (space < cell.text.length * 7 + 20 && next < cells.length && !cells[next].text && cells[next].fill === cell.fill) {
        space += columns[next++].width;
      }
      if (next > i + 1) { cell.span = next - i; i = next - 1; }
    }
  }
  return { names, index, columns, rows, pageSize, row, column, height, width };
}

self.onmessage = (e: MessageEvent<SheetRequest>) => {
  try { self.postMessage(page(e.data)); }
  catch { self.postMessage(null); }
};
