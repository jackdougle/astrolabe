import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { SheetPage, SheetRequest } from '../lib/spreadsheet.worker';

function ink(fill: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 145 ? '#172033' : '#fff';
}

type Props = { path: string; data: Uint8Array<ArrayBuffer> | string; onError: (message: string) => void };

export function Spreadsheet({ path, data, onError }: Props) {
  const worker = useRef<Worker | null>(null);
  const [page, setPage] = useState<SheetPage>();
  useEffect(() => {
    const reader = new Worker(new URL('../lib/spreadsheet.worker.ts', import.meta.url), { type: 'module' });
    worker.current = reader;
    const fail = () => onError('Could not read this spreadsheet. It may be damaged or password-protected.');
    reader.onerror = fail;
    reader.onmessage = (e: MessageEvent<SheetPage | null>) => e.data ? setPage(e.data) : fail();
    const separator = /\.tsv$/i.test(path) ? '\t' : /\.csv$/i.test(path) ? ',' : undefined;
    reader.postMessage({ data, separator, index: 0, row: 0, column: 0 } satisfies SheetRequest);
    return () => { reader.terminate(); worker.current = null; };
  }, [data, path, onError]);

  if (!page) return <p role="status">Loading spreadsheet…</p>;
  const { names, index, columns, rows, row, column, width, height, pageSize } = page;
  const show = (index: number, row = 0, column = 0) => worker.current?.postMessage({ index, row, column } satisfies SheetRequest);
  return <>
    <div className="sheet-scroll" key={`${index}-${row}-${column}`} tabIndex={0}>
      {!rows.length ? <p>This sheet is empty.</p> :
        <table aria-label={names[index]} style={{ width: 46 + columns.reduce((sum, c) => sum + c.width, 0) }}>
          <colgroup><col style={{ width: 46 }} />{columns.map((c) => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
          <thead><tr><th />{columns.map((c) => <th scope="col" key={c.label}>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map(({ number, cells }) => {
            const content: React.ReactNode[] = [];
            for (let i = 0; i < cells.length; i += cells[i].span ?? 1) {
              const { text, link, fill, formula, numeric, span } = cells[i];
              content.push(<td key={i} colSpan={span} title={formula ?? link} className={fill ? 'has-fill' : undefined}
                style={{ background: fill, color: fill && ink(fill), textAlign: numeric ? 'right' : undefined }}>
                {link ? <a href={link} onClick={(e) => { e.preventDefault(); api.app.openExternal(link); }}>{text}</a> : text}
              </td>);
            }
            return <tr key={number}><th scope="row">{number}</th>{content}</tr>;
          })}</tbody>
        </table>}
    </div>
    <div className="sheet-controls">
      <div className="sheet-tabs">{names.map((name, i) =>
        <button key={i} aria-pressed={i === index} onClick={() => show(i)}>{name}</button>)}</div>
      {height > pageSize && <div>
        <button aria-label="Previous rows" disabled={!row} onClick={() => show(index, row - pageSize, column)}>‹</button>
        {row + 1}–{row + rows.length} / {height}
        <button aria-label="Next rows" disabled={row + rows.length >= height} onClick={() => show(index, row + pageSize, column)}>›</button>
      </div>}
      {width > 64 && <div>
        <button aria-label="Previous columns" disabled={!column} onClick={() => show(index, 0, column - 64)}>‹</button>
        {columns[0].label}–{columns.at(-1)!.label}
        <button aria-label="Next columns" disabled={column + columns.length >= width} onClick={() => show(index, 0, column + 64)}>›</button>
      </div>}
    </div>
  </>;
}
