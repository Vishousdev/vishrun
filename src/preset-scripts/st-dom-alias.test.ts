import { test, expect } from 'bun:test';
import { Window } from 'happy-dom';
import { applyStAlias, clearStAlias, RENDER_MARK } from './st-dom-alias';

test('st alias: rows get is_user / is_system like SillyTavern, and clear removes them', () => {
  const doc = makeDoc();
  const roles = [{ isUser: false, isSystem: false }, { isUser: true, isSystem: true }];
  applyStAlias(doc, (i) => roles[i] ?? null);
  expect(doc.querySelectorAll('#chat .mes[mesid][is_user="false"][is_system="false"]').length).toBe(1);
  expect(doc.querySelector('.mes[mesid="1"]')?.getAttribute('is_user')).toBe('true');
  expect(doc.querySelector('.mes[mesid="1"]')?.getAttribute('is_system')).toBe('true');
  clearStAlias(doc);
  expect(doc.querySelectorAll('[is_user], [is_system]').length).toBe(0);
});

test('st alias: #chat reports the message list down to the composer, like SillyTavern, until cleared', () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `
    <div data-component="MessageList" id="ml"><div class="_virtualSpace_x">
      <div data-message-id="a" data-message-index="0"><div class="_content_x"><div class="_prose_x">hi</div></div></div>
    </div></div>
    <div data-component="InputArea" id="ia"></div>`;
  const box = (top: number, bottom: number) => () => new win.DOMRect(0, top, 500, bottom - top) as unknown as DOMRect;
  (doc.getElementById('ml') as unknown as { getBoundingClientRect: unknown }).getBoundingClientRect = box(40, 900);
  (doc.getElementById('ia') as unknown as { getBoundingClientRect: unknown }).getBoundingClientRect = box(800, 900);
  applyStAlias(doc);
  const chat = doc.getElementById('chat')!;
  expect(chat.getAttribute('class')).toBe('_virtualSpace_x');
  const r = chat.getBoundingClientRect();
  expect([r.top, r.bottom, r.width]).toEqual([40, 800, 500]);
  clearStAlias(doc);
  expect(Object.prototype.hasOwnProperty.call(doc.querySelector('._virtualSpace_x'), 'getBoundingClientRect')).toBe(false);
});

test('st alias: rows without known messages get no role yet', () => {
  const doc = makeDoc();
  applyStAlias(doc, () => null);
  expect(doc.querySelectorAll('[is_user]').length).toBe(0);
});

function makeDoc() {
  const doc = new Window().document as unknown as Document;
  doc.body.innerHTML = `
    <div class="_list_x"><div class="_virtualSpace_x">
      <div data-message-id="a" data-message-index="0"><div class="_content_x"><div class="_prose_x">hi</div></div></div>
      <div data-message-id="b" data-message-index="1"><div class="_content_x">no prose</div></div>
    </div></div>`;
  return doc;
}

test('st alias: names the list, rows and text like SillyTavern', () => {
  const doc = makeDoc();
  const rows = applyStAlias(doc);
  expect(rows.length).toBe(2);
  expect(doc.querySelectorAll('#chat > .mes[mesid]').length).toBe(2);
  expect(doc.querySelector('#chat > .mes[mesid="0"] .mes_text')?.textContent).toBe('hi');
  expect(doc.querySelector('#chat > .mes[mesid="1"] .mes_text')?.textContent).toBe('no prose');
});

test('st alias: clear removes only the added names', () => {
  const doc = makeDoc();
  applyStAlias(doc);
  clearStAlias(doc);
  expect(doc.getElementById('chat')).toBeNull();
  expect(doc.querySelectorAll('.mes, .mes_text, [mesid]').length).toBe(0);
  expect(doc.querySelectorAll('._prose_x').length).toBe(1);
});

test('st alias: a fenced one-line block gets a <pre> like SillyTavern, inline code does not', () => {
  const doc = new Window().document as unknown as Document;
  doc.body.innerHTML = `
    <div><div data-message-id="a" data-message-index="0"><div class="_prose_x">
      <p>text <code>inline</code></p><code>&lt;msg&gt;a|b|hi&lt;/msg&gt;</code><p>more</p>
    </div></div></div>`;
  applyStAlias(doc);
  applyStAlias(doc);
  expect(doc.querySelectorAll('pre > code').length).toBe(1);
  expect(doc.querySelector('pre')?.textContent).toBe('<msg>a|b|hi</msg>');
  expect(doc.querySelector('p code')?.parentElement?.tagName).toBe('P');
  clearStAlias(doc);
  expect(doc.querySelectorAll('pre').length).toBe(0);
  expect(doc.querySelectorAll('._prose_x > code').length).toBe(1);
});

test('st alias: the name moves to the text element when React replaces it', () => {
  const doc = new Window().document as unknown as Document;
  doc.body.innerHTML = `<div><div data-message-id="a" data-message-index="0"><div class="_content_x">loading</div></div></div>`;
  applyStAlias(doc);
  const content = doc.querySelector('._content_x')!;
  content.innerHTML = '<div class="_prose_x">text</div>';
  applyStAlias(doc);
  expect(doc.querySelectorAll('.mes_text').length).toBe(1);
  expect(doc.querySelector('.mes_text')?.className).toContain('_prose_x');
});

test('st alias: a re-render with new fenced blocks marks the row, a stable one does not', () => {
  const doc = new Window().document as unknown as Document;
  doc.body.innerHTML = `<div><div data-message-id="a" data-message-index="0"><div class="_prose_x"><p>raw</p></div></div></div>`;
  applyStAlias(doc);
  const row = doc.querySelector('[data-message-id]')!;
  expect(row.getAttribute(RENDER_MARK)).toBeNull();
  doc.querySelector('._prose_x')!.innerHTML = '<p>x</p><code>&lt;msg&gt;a&lt;/msg&gt;</code>';
  applyStAlias(doc);
  const first = row.getAttribute(RENDER_MARK);
  expect(first).not.toBeNull();
  applyStAlias(doc);
  expect(row.getAttribute(RENDER_MARK)).toBe(first);
});

test('st alias: the bubble around the text is .mes_block, and clear removes it', () => {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = `<div><div data-message-id="a" data-message-index="0"><div class="_card_x"><div class="_bubble_x"><div class="_content_x"><div class="_prose_x">hi</div></div></div></div></div></div>`;
  applyStAlias(doc);
  expect(doc.querySelector('.mes[mesid="0"] .mes_text')?.closest('.mes_block')?.className).toContain('_bubble_x');
  clearStAlias(doc);
  expect(doc.querySelectorAll('.mes_block').length).toBe(0);
  expect(doc.querySelectorAll('._bubble_x').length).toBe(1);
});

test('st alias: an island redrawn by a script into the message is hidden, until cleared', () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `<div><div data-message-id="a" data-message-index="0"><div class="_content_x">
    <div class="_prose_x"></div><div data-lumiverse-html-island id="isl"></div></div></div></div>`;
  const island = doc.getElementById('isl') as HTMLElement;
  island.attachShadow({ mode: 'open' }).innerHTML = '<style></style><div id="hub"></div>';
  applyStAlias(doc);
  expect(island.style.display).toBe('');
  doc.querySelector('.mes_text')!.innerHTML = '<div id="hub"></div>';
  applyStAlias(doc);
  expect(island.style.display).toBe('none');
  clearStAlias(doc);
  expect(island.style.display).toBe('');
  expect(island.hasAttribute('data-vishrun-st-redrawn')).toBe(false);
});
