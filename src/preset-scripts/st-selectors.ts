// SillyTavern nests .mes > .mes_block > .mes_text directly. On Lumiverse the
// alias names the bubble and the text, which sit deeper in the row, one of
// each per message. A direct-child lookup of those names in a script becomes
// a descendant lookup, which finds the same element. Selectors built at run
// time are not covered.
const DIRECT_ST_CHILD = /(?<![=-])\s*>\s*(?=\.mes_(?:block|text)\b)/g;

export function relaxStChildSelectors(code: string): string {
  return code.replace(DIRECT_ST_CHILD, ' ');
}
