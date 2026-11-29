// Markdown pasted into a rendered note arrives rendered. Text copied from a code editor, a terminal or a chat's
// code box often comes with HTML that only colours the characters, which would paste the Markdown as it is written;
// so when the plain text reads as Markdown and the HTML says nothing of its own about structure, the text is read.
import { parserCtx } from '@milkdown/kit/core';
import { Slice } from '@milkdown/kit/prose/model';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { Plugin, Selection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { definedLabels, missingLabels, readBlocks } from './richFootnotes';

const MARKDOWN = [
  /^ {0,3}#{1,6}[ \t]+\S/m, /^[ \t]*[-*+][ \t]+\S/m, /^[ \t]*\d{1,9}[.)][ \t]+\S/m, /^ {0,3}>[ \t]?\S/m, /^ {0,3}(```|~~~)/m,
  /^ {0,3}(-{3,}|\*{3,})[ \t]*$/m, /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*\|[-| :\t]*$/m, /\*\*[^*\n]+\*\*/, /(?<![\w*])\*[^*\s\n](?:[^*\n]*[^*\s\n])?\*(?![\w*])/,
  /(?<![\w_])__[^_\n]+__(?![\w_])/, /~~[^~\n]+~~/, /`[^`\n]+`/, /\[[^\]\n]*\]\([^)\s]+(?:[ \t]+"[^"\n]*")?\)/, /\[\^[^\]\s]+\]/, /<(u|details)>/i,
];
export const looksLikeMarkdown = (text: string) => MARKDOWN.some((re) => re.test(text));
/** HTML that carries formatting of its own (a web page, a document): that is pasted as it is. */
const FORMATTED = /<(strong|b|em|i|a|h[1-6]|ul|ol|li|table|blockquote|img|u|s|del)(\s|>|\/)/i;

export const markdownPaste = (relax: (md: string) => string) => $prose((ctx) => new Plugin({
  props: {
    handlePaste(view: EditorView, event: ClipboardEvent) {
      const data = event.clipboardData;
      const { $from } = view.state.selection;
      if (!data || !view.editable || $from.parent.type.spec.code || $from.marks().some((m) => m.type.spec.code)) return false;
      const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
      const html = data.getData('text/html');
      if (!text.trim() || html.includes('data-pm-slice')) return false; // a copy from a rendered note keeps its own shape
      let language = '';
      try { language = JSON.parse(data.getData('vscode-editor-data') || '{}').mode ?? ''; } catch { /* not from a code editor */ }
      if (language && !['markdown', 'plaintext', 'mdx'].includes(language)) return false; // code stays code
      if (!looksLikeMarkdown(text) || (!language && FORMATTED.test(html))) return false;
      let blocks: PMNode[];
      try {
        const known = definedLabels(`${text}\n`);
        view.state.doc.descendants((node) => { if (node.type.name === 'footnote_definition') known.add(String(node.attrs.label).toLowerCase()); });
        blocks = readBlocks(relax(text), missingLabels(text, known), ctx.get(parserCtx));
      } catch { return false; }
      if (!blocks.length) return false;
      const tr = view.state.tr;
      const first = blocks[0];
      const last = blocks[blocks.length - 1];
      const empty = view.state.selection.empty && $from.parent.type.name === 'paragraph' && !$from.parent.content.size;
      const content = view.state.schema.topNodeType.create(null, blocks).content;
      if (empty && !(blocks.length === 1 && first.type.name === 'paragraph')) {
        let depth = $from.depth;
        // A list pasted on an empty item takes that item's place, rather than nesting under it.
        const list = blocks.length === 1 && (first.type.name === 'bullet_list' || first.type.name === 'ordered_list');
        const inItem = list && depth > 1 && $from.node(depth - 1).type.name === 'list_item' && $from.node(depth - 1).childCount === 1;
        if (inItem) depth -= 1;
        const from = $from.before(depth);
        tr.replaceWith(from, $from.after(depth), inItem ? first.content : content);
        const end = from + (inItem ? first.content.size : content.size);
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), -1));
      } else {
        // A paragraph at either end runs on from the words around the caret.
        tr.replaceSelection(new Slice(content, first.type.name === 'paragraph' ? 1 : 0, last.type.name === 'paragraph' ? 1 : 0));
      }
      view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
      return true;
    },
  },
}));
