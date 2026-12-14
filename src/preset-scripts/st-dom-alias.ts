// SillyTavern chat markup names on Lumiverse's message list, for scripts that
// query `#chat > .mes[mesid]` and `.mes_text`. Only names are added, plus one
// structural match: SillyTavern renders every fenced block as <pre><code>,
// while Lumiverse renders a one-line block without a language as a bare
// <code>. Those get a <pre> so `pre:contains(...)` lookups find them.

const ROW_SELECTOR = '[data-message-id][data-message-index]';
const TEXT_SELECTORS = ['[class*="_prose_"]', '[class*="_content_"]'];
// ST's .mes_block holds a message's name and text: here, the bubble.
const BLOCK_SELECTOR = '[class*="_bubble_"]';
const MARK = 'data-vishrun-st-alias';
const ROLE_ATTRS = ['is_user', 'is_system'] as const;

// ST's #chat is the scrolling box that ends above the message input. Here the
// list scrolls under a floating composer, so #chat reports that box: the
// message list's area down to the top of the composer. Only this element's
// own getBoundingClientRect is replaced; clearStAlias restores it.
function stChatRect(this: Element): DOMRect {
  const list = this.closest('[data-component="MessageList"]');
  const r = list ? list.getBoundingClientRect() : Object.getPrototypeOf(this).getBoundingClientRect.call(this) as DOMRect;
  const input = this.ownerDocument.querySelector('[data-component="InputArea"]');
  const bottom = input ? Math.min(r.bottom, input.getBoundingClientRect().top) : r.bottom;
  return new (this.ownerDocument.defaultView as unknown as { DOMRect: typeof DOMRect }).DOMRect(r.left, r.top, r.width, Math.max(0, bottom - r.top));
}
const PRE_MARK = 'data-vishrun-st-pre';
/** Bumped on a row whenever its text is re-rendered with new fenced blocks. */
export const RENDER_MARK = 'data-vishrun-st-render';
let renders = 0;

// SillyTavern shows message HTML in .mes_text. Lumiverse puts styled HTML in a
// shadow-DOM island that page scripts cannot see, so a script may draw its own
// copy into the message. When an island's top element id is also in the row's
// page DOM, the island is the stale copy and is hidden.
const ISLAND_SELECTOR = '[data-lumiverse-html-island]';
const REDRAWN_MARK = 'data-vishrun-st-redrawn';

function hideRedrawnIslands(row: Element): void {
  const doc = row.ownerDocument;
  for (const island of row.querySelectorAll<HTMLElement>(ISLAND_SELECTOR)) {
    const ids = [...(island.shadowRoot?.children ?? [])].map((el) => el.id).filter(Boolean);
    const redrawn = ids.some((id) => { const el = doc.getElementById(id); return !!el && row.contains(el); });
    if (redrawn === island.hasAttribute(REDRAWN_MARK)) continue;
    island.toggleAttribute(REDRAWN_MARK, redrawn);
    island.style.display = redrawn ? 'none' : '';
  }
}

// A bare <code> directly in the message text comes from a fenced block;
// inline code sits inside a paragraph.
function wrapFencedCode(text: Element): number {
  let wrapped = 0;
  for (const code of [...text.children]) {
    if (code.tagName !== 'CODE') continue;
    const pre = code.ownerDocument.createElement('pre');
    pre.setAttribute(PRE_MARK, '');
    code.replaceWith(pre);
    pre.appendChild(code);
    wrapped++;
  }
  return wrapped;
}

// ST's is_user / is_system attributes on .mes, as "true" / "false".
export interface RowRole { isUser: boolean; isSystem: boolean }
export type RoleOf = (index: number) => RowRole | null;

export function setRowRole(row: Element, role: RowRole | null): void {
  if (!role) return;
  const values = [String(role.isUser), String(role.isSystem)];
  ROLE_ATTRS.forEach((name, i) => { if (row.getAttribute(name) !== values[i]) row.setAttribute(name, values[i]); });
}

function isTopRow(el: Element): boolean {
  return !el.parentElement?.closest(ROW_SELECTOR);
}

export function applyStAlias(doc: Document = document, roleOf?: RoleOf): Element[] {
  const rows = [...doc.querySelectorAll(ROW_SELECTOR)].filter(isTopRow);
  if (rows.length === 0) return rows;
  const list = rows[0].parentElement;
  if (list && !list.id && !doc.getElementById('chat')) {
    list.id = 'chat';
    list.setAttribute(MARK, '');
    Object.defineProperty(list, 'getBoundingClientRect', { value: stChatRect, configurable: true });
  }
  // ST's #sheld is the column around the chat: here, above the scrolling list.
  const column = list?.parentElement?.parentElement;
  if (column && !column.id && !doc.getElementById('sheld')) {
    column.id = 'sheld';
    column.setAttribute(MARK, '');
  }
  for (const row of rows) {
    if (!row.classList.contains('mes')) row.classList.add('mes');
    const idx = row.getAttribute('data-message-index') ?? '';
    if (row.getAttribute('mesid') !== idx) row.setAttribute('mesid', idx);
    if (roleOf) setRowRole(row, roleOf(Number(idx)));
    // Re-checked on every pass: React may replace the text element, leaving
    // the name on an outer one that matched while the row was still mounting.
    let text: Element | null = null;
    for (const sel of TEXT_SELECTORS) {
      text = row.querySelector(sel);
      if (text) break;
    }
    for (const el of row.querySelectorAll('.mes_text')) if (el !== text) el.classList.remove('mes_text');
    const block = text?.closest(BLOCK_SELECTOR) ?? null;
    for (const el of row.querySelectorAll('.mes_block')) if (el !== block) el.classList.remove('mes_block');
    if (block && !block.classList.contains('mes_block')) block.classList.add('mes_block');
    if (text) {
      if (!text.classList.contains('mes_text')) text.classList.add('mes_text');
      // Lumiverse applies display regexes after the first render, so new
      // fenced blocks mean the message was drawn again.
      if (wrapFencedCode(text) > 0) row.setAttribute(RENDER_MARK, String(++renders));
    }
    hideRedrawnIslands(row);
  }
  return rows;
}

export function clearStAlias(doc: Document = document): void {
  for (const el of doc.querySelectorAll(`[${MARK}]`)) {
    el.removeAttribute('id');
    el.removeAttribute(MARK);
    delete (el as { getBoundingClientRect?: unknown }).getBoundingClientRect;
  }
  for (const row of doc.querySelectorAll(`${ROW_SELECTOR}.mes`)) {
    row.classList.remove('mes');
    row.removeAttribute('mesid');
    for (const name of ROLE_ATTRS) row.removeAttribute(name);
    row.removeAttribute(RENDER_MARK);
  }
  for (const el of doc.querySelectorAll('.mes_text, .mes_block')) el.classList.remove('mes_text', 'mes_block');
  for (const pre of doc.querySelectorAll(`pre[${PRE_MARK}]`)) pre.replaceWith(...pre.childNodes);
  for (const island of doc.querySelectorAll<HTMLElement>(`[${REDRAWN_MARK}]`)) {
    island.removeAttribute(REDRAWN_MARK);
    island.style.display = '';
  }
}

// Keeps the names in place while the virtual list mounts and re-renders rows.
// `onRows` gets the current top-level rows after each pass.
export function watchStAlias(doc: Document = document, onRows?: (rows: Element[]) => void, roleOf?: RoleOf): () => void {
  let scheduled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (!scheduled) return;
    scheduled = false;
    clearTimeout(timer);
    const rows = applyStAlias(doc, roleOf);
    if (onRows && rows.length) onRows(rows);
  };
  // Next frame, or a short timer when frames are paused (background tabs).
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(run);
    timer = setTimeout(run, 100);
  });
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-message-index'] });
  scheduled = true;
  run();
  return () => {
    scheduled = false;
    clearTimeout(timer);
    observer.disconnect();
    clearStAlias(doc);
  };
}
