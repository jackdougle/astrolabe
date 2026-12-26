import { api } from './api';
import { appName, TermPane } from './store';

export function acceptsImagePaste(pane: TermPane) {
  return pane.running && !pane.atPrompt && ['claude', 'codex', 'claudex'].includes(appName(pane.command));
}

/** A copied image can carry its source URL too. Preserve ordinary text copied with a bitmap
 *  (e.g. a selection in a spreadsheet), but prefer the pixels over a URL. */
export function imagePaste(data: DataTransfer) {
  const files = [...data.files];
  const text = data.getData('text/plain').trim();
  if (files.length) {
    if (!files.every((f) => f.type.startsWith('image/'))) return [];
    if (text && !/^(?:https?:\/\/|file:\/\/|blob:|data:image\/)\S+$/i.test(text) && !files.some((f) => api.fs.pathOf(f))) return [];
    return files;
  }
  // Some apps put just the data URL on the clipboard.
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+=*)$/i.exec(text);
  if (!match) return [];
  try {
    const type = match[1].toLowerCase();
    const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
    return [new File([bytes], 'image.' + type, { type: 'image/' + type })];
  } catch { return []; }
}
