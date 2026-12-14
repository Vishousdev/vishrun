// Self-closing custom tags → paired form. Lumiverse's tag interceptor only
// handles paired tags (<TAG>...</TAG>); DOMPurify strips unknown self-closing
// elements. Vishrun stores messages expanded so the interceptor pipeline works
// without modifying Lumiverse.
const SELF_CLOSING_CUSTOM_RE = /<([A-Z][a-zA-Z0-9_-]*)(\s[^>]*)?\s*\/>/g;
export function expandSelfClosingTags(content: string): string {
  return content.replace(SELF_CLOSING_CUSTOM_RE, (_m, tag: string, attrs: string | undefined) => {
    const a = attrs ? attrs.trimEnd() : '';
    return `<${tag}${a}></${tag}>`;
  });
}
