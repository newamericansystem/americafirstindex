import DOMPurify from 'dompurify';
import { marked } from 'marked';

/** Markdown → sanitized HTML. */
export function renderMarkdown(md) {
  return DOMPurify.sanitize(marked.parse(md ?? '', { async: false, gfm: true }));
}
