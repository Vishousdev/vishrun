import { expect, test } from 'bun:test';
import { relaxStChildSelectors } from './st-selectors';

test('direct-child lookups of the ST message names become descendant lookups', () => {
  expect(relaxStChildSelectors("m.querySelector(':scope > .mes_block')")).toBe("m.querySelector(':scope .mes_block')");
  expect(relaxStChildSelectors("b.querySelector(':scope>.mes_text')")).toBe("b.querySelector(':scope .mes_text')");
  expect(relaxStChildSelectors("$('#chat > .mes > .mes_block > .mes_text')")).toBe("$('#chat > .mes .mes_block .mes_text')");
  expect(relaxStChildSelectors('#chat .mes_block > .mes_text { color: red }')).toBe('#chat .mes_block .mes_text { color: red }');
});

test('other selectors and code are left alone', () => {
  const src = "#chat > .mes[mesid]; a > .mes_textual; const f = x => .5; if (n > .5) {} el.querySelector(':scope > .footer');";
  expect(relaxStChildSelectors(src)).toBe(src);
});
