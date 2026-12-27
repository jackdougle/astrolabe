import { api } from './api';
import { appName, TermPane } from './store';

export function acceptsImagePaste(pane: TermPane) {
  return pane.running && !pane.atPrompt && ['claude', 'codex', 'claudex'].includes(appName(pane.command));
}

/** The path to paste so that the agent attaches the picture. An agent leaves a path it cannot use as plain text: Claude
 *  Code when the file is outside the folders it may read (the one it was started in, and the one pasted pictures are
 *  kept in), and either agent when it does not know the format. Such a picture is handed over as a copy in the
 *  paste folder, as a PNG if need be. */
export async function agentImagePath(pane: TermPane, path: string) {
  if (/\.svg$/i.test(path)) return path;
  const readable = appName(pane.command) === 'codex' || path.startsWith(pane.cwd.replace(/\/$/, '') + '/');
  if (readable && /\.(png|jpe?g|gif|webp)$/i.test(path)) return path;
  return (await api.fs.copyPasted?.(path))?.path ?? path; // (missing until the app itself is relaunched)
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
