import DOMPurify from 'isomorphic-dompurify'

/** Stored editor content is untrusted, even when it came from a collaborator.
 * Preserve formatting and tracked-edit metadata, never executable elements. */
export function sanitizeEditorHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'div', 'br', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
      'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'sub', 'sup'],
    ALLOWED_ATTR: ['class', 'style', 'title', 'contenteditable'],
    ALLOW_DATA_ATTR: true,
  })
}
