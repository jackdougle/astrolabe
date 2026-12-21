import { useEffect, useState } from 'react';
import type { previewKind } from '../../electron/preview';
import { api, basename } from '../lib/api';
import { loadFile, watchPreview } from '../lib/monaco';
import { Spreadsheet } from './Spreadsheet';
import './documents.css';

type Props = { path: string; kind: NonNullable<ReturnType<typeof previewKind>> };

// Keep Word's styles and markup off the app page. The frame has an opaque origin, no scripts,
// no navigation links and no network access. Embedded pictures and fonts are data URLs.
async function wordDocument(bytes: Uint8Array<ArrayBuffer>) {
  const { renderAsync } = await import('docx-preview');
  const body = document.createElement('div');
  await renderAsync(bytes, body, undefined, { renderAltChunks: false, useBase64URL: true });
  body.querySelectorAll('a').forEach((a) => a.removeAttribute('href'));
  const head = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
    <style>
      body { margin: 0; }
      body .docx-wrapper { background: transparent; padding: 12px; gap: 12px; }
      body .docx-wrapper > section.docx { margin: 0; max-width: 100%; min-width: 0; overflow: visible; }
      @media (width < 850px) { body section.docx { padding: 6vw !important; } }
      img, table { max-width: 100%; }
    </style>`;
  return new Blob([head, body.innerHTML], { type: 'text/html' });
}

export function DocumentPreview({ path, kind }: Props) {
  const [url, setUrl] = useState('');
  const [sheet, setSheet] = useState<Uint8Array<ArrayBuffer> | string>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let address = '';
    let stop: (() => void) | undefined;
    setError('');
    setUrl('');
    setSheet(undefined);
    const reload = () => setVersion((n) => n + 1);
    async function show() {
      if (kind === 'delimited') {
        // Show even unsaved edits in the grid. Large files can still be previewed beyond the editor's size limit.
        const entry = await loadFile(path);
        if (cancelled) return;
        if ('model' in entry) {
          const update = () => setSheet(entry.model.getValue());
          const listener = entry.model.onDidChangeContent(update);
          stop = () => listener.dispose();
          update();
          return;
        }
      }
      if (!api.fs.readPreview) { setError('Relaunch Astrolabe to preview documents.'); return; }
      stop = watchPreview(path, reload);
      const result = await api.fs.readPreview(path);
      if (cancelled) return;
      if ('error' in result) { setError(result.error); return; }
      const bytes = result.bytes;
      if (kind === 'workbook' || kind === 'delimited') { setSheet(bytes); return; }
      if (kind === 'pdf' && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
        setError('This file does not appear to be a PDF.');
        return;
      }
      const blob = kind === 'pdf' ? new Blob([bytes], { type: 'application/pdf' }) : await wordDocument(bytes);
      if (cancelled) return;
      address = URL.createObjectURL(blob);
      setUrl(address);
    }
    show().catch(() => { if (!cancelled) setError(`Could not preview ${basename(path)}.`); });
    return () => { cancelled = true; stop?.(); if (address) URL.revokeObjectURL(address); };
  }, [path, kind, version]);

  return <div className="document-preview" tabIndex={-1}>
    {error ? <div className="editor-error" role="status"><p>{error}</p><button onClick={() => api.app.reveal(path)}>Show in Finder</button></div>
      : sheet !== undefined ? <Spreadsheet path={path} data={sheet} onError={setError} />
      : url ? <iframe title={basename(path)} sandbox={kind === 'docx' ? '' : undefined} src={kind === 'pdf' ? url + '#navpanes=0&view=FitH' : url} />
      : <p role="status">Loading…</p>}
  </div>;
}
