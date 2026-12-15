import { test, expect, afterEach } from 'bun:test';
import type { SpindleFrontendContext, SpindleSandboxFrameHandle } from 'lumiverse-spindle-types';
import { answerJsrRequest, fetchJsrData, isJsrRequest, jsrDataShim, type JsrData } from './jsr-data';

const w = window as any;
const GLOBALS = ['__vishrunTh', 'Mvu', 'TavernHelper', 'getVariables', 'replaceVariables', 'updateVariablesWith', 'insertOrAssignVariables',
  'getCharWorldbookNames', 'getCharLorebooks', 'getCurrentCharPrimaryLorebook', 'getChatWorldbookName', 'getGlobalWorldbookNames',
  'getWorldbook', 'replaceWorldbook', 'updateWorldbookWith', 'createWorldbookEntries', 'getLorebookEntries', 'setLorebookEntries'];
afterEach(() => { for (const k of GLOBALS) delete w[k]; });

const data = (): JsrData => ({
  vars: { global: { g: 1 }, chat: { a: { b: 1 } }, character: {} },
  books: { primary: 'Main', additional: ['Extra'], chat: 'ChatBook', global: ['Shared'] },
  characterName: 'Char',
});

function run(d: JsrData, answer: (op: string, body: any) => unknown = () => true) {
  const sent: [string, any][] = [];
  w.__vishrunTh = { request: (op: string, body: unknown) => { sent.push([op, body]); return Promise.resolve(answer(op, body)); } };
  new Function(jsrDataShim(d).replace(/^<script>/, '').replace(/<\/script>$/, ''))();
  return sent;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test('variable writes are readable at once and reach the host in order', async () => {
  const sent = run(data());
  expect(w.getVariables()).toEqual({ a: { b: 1 } });
  const r = w.updateVariablesWith((v: any) => ({ ...v, x: 1 }), { type: 'chat' });
  expect(r).toEqual({ a: { b: 1 }, x: 1 });
  expect(w.getVariables({ type: 'chat' }).x).toBe(1);
  expect(w.insertOrAssignVariables({ a: { c: 2 } }, { type: 'chat' })).toEqual({ a: { b: 1, c: 2 }, x: 1 });
  w.replaceVariables({ k: 1 }, { type: 'global' });
  w.replaceVariables({ k: 1 }, { type: 'script' });
  await flush();
  w.replaceVariables({ x: 1 }, { type: 'chat' });
  w.replaceVariables({ x: 1 }, { type: 'chat' });
  await flush();
  expect(sent).toEqual([
    ['jsr:vars_patch', { scope: 'chat', set: { x: 1 }, del: [] }],
    ['jsr:vars_patch', { scope: 'chat', set: { a: { b: 1, c: 2 } }, del: [] }],
    ['jsr:vars_patch', { scope: 'global', set: { k: 1 }, del: ['g'] }],
    ['jsr:vars_patch', { scope: 'chat', set: {}, del: ['a'] }],
  ]);
});

test('async updaters resolve with the new variables; reads return copies', async () => {
  run(data());
  const v = w.getVariables();
  v.a.b = 9;
  expect(w.getVariables().a.b).toBe(1);
  expect(await w.updateVariablesWith(async (x: any) => ({ ...x, y: 2 }))).toEqual({ a: { b: 1 }, y: 2 });
});

test('message variables are the MVU data', () => {
  const calls: unknown[] = [];
  w.Mvu = { getMvuData: () => ({ stat_data: { s: 1 } }), replaceMvuData: (d: unknown, o: unknown) => { calls.push([d, o]); return Promise.resolve(); } };
  run(data());
  const opts = { type: 'message', message_id: 3 };
  expect(w.getVariables(opts)).toEqual({ stat_data: { s: 1 } });
  w.updateVariablesWith((v: any) => { v.stat_data.s = 2; return v; }, opts);
  expect(calls).toEqual([[{ stat_data: { s: 2 } }, opts]]);
});

test('lorebook names come from the baked data', () => {
  run(data());
  expect(w.getCharWorldbookNames('current')).toEqual({ primary: 'Main', additional: ['Extra'] });
  expect(w.getCharWorldbookNames('Char').primary).toBe('Main');
  expect(w.getCharWorldbookNames('Other')).toEqual({ primary: null, additional: [] });
  expect(w.getCharLorebooks().primary).toBe('Main');
  expect(w.getCurrentCharPrimaryLorebook()).toBe('Main');
  expect(w.getChatWorldbookName('current')).toBe('ChatBook');
  expect(w.getGlobalWorldbookNames()).toEqual(['Shared']);
  expect(w.TavernHelper.getWorldbook).toBe(w.getWorldbook);
});

test('updateWorldbookWith runs the updater in the frame and replaces the book', async () => {
  const sent = run(data(), (op, body) => (body.fn === 'getWorldbook' ? [{ uid: 1, enabled: true }] : [{ uid: 1, enabled: false }]));
  const out = await w.updateWorldbookWith('Main', (es: any[]) => es.map((e) => ({ ...e, enabled: false })));
  expect(out).toEqual([{ uid: 1, enabled: false }]);
  expect(sent).toEqual([
    ['jsr:wb', { fn: 'getWorldbook', name: 'Main', arg: undefined }],
    ['jsr:wb', { fn: 'replaceWorldbook', name: 'Main', arg: [{ uid: 1, enabled: false }] }],
  ]);
});

function hostCtx(results: Record<string, unknown>) {
  const rpcs: { op: string; args: Record<string, unknown> }[] = [];
  const handlers = new Set<(p: unknown) => void>();
  const ctx = {
    getActiveChat: () => ({ chatId: 'c1', characterId: 'ch1' }),
    onBackendMessage: (fn: (p: unknown) => void) => { handlers.add(fn); return () => handlers.delete(fn); },
    sendToBackend: (p: { requestId: string; op: string; args: Record<string, unknown> }) => {
      rpcs.push({ op: p.op, args: p.args });
      queueMicrotask(() => { for (const h of [...handlers]) h({ type: 'vr_preset_response', requestId: p.requestId, result: results[p.op] ?? true }); });
    },
  } as unknown as SpindleFrontendContext;
  return { ctx, rpcs };
}

test('fetchJsrData reads the three variable scopes and the lorebook names', async () => {
  const { ctx, rpcs } = hostCtx({ wb_char_names: { primary: 'Main', additional: [], chat: null, global: ['G'] } });
  const d = await fetchJsrData(ctx, 'c1');
  expect(d.books).toEqual({ primary: 'Main', additional: [], chat: null, global: ['G'] });
  expect(rpcs.map((r) => r.op).sort()).toEqual(['vars_get', 'vars_get', 'vars_get', 'wb_char_names']);
  expect(rpcs.find((r) => r.args.scope === 'character')?.args.characterId).toBe('ch1');
});

test('the host answers one frame\'s requests in order through the backend ops', async () => {
  const { ctx, rpcs } = hostCtx({ vars_get: { a: 0, keep: 1, gone: 1 } });
  const replies: any[] = [];
  const frame = { postMessage: (m: unknown) => replies.push(m) } as unknown as SpindleSandboxFrameHandle;
  const req = (op: string, body: Record<string, unknown>) => ({ kind: 'th-request', requestId: op, op, body });
  expect(isJsrRequest(req('jsr:wb', {}))).toBe(true);
  expect(isJsrRequest(req('th-set-chat-message', {}))).toBe(false);
  answerJsrRequest(frame, req('jsr:vars_patch', { scope: 'chat', set: { a: 1 }, del: ['gone'] }), ctx, 'c1');
  answerJsrRequest(frame, req('jsr:mvu_replace', { messageId: 'm1', data: { stat_data: {} } }), ctx, 'c1');
  answerJsrRequest(frame, req('jsr:wb', { fn: 'updateWorldbookWith', name: 'Main' }), ctx, 'c1');
  answerJsrRequest(frame, req('jsr:emit', { event: 'e', args: [] }), ctx, 'c1');
  await flush();
  expect(rpcs).toEqual([
    { op: 'vars_get', args: { scope: 'chat', chatId: 'c1', characterId: 'ch1' } },
    { op: 'vars_replace', args: { scope: 'chat', chatId: 'c1', characterId: 'ch1', vars: { a: 1, keep: 1 } } },
    { op: 'mvu_replace', args: { chatId: 'c1', messageId: 'm1', data: { stat_data: {} } } },
  ]);
  expect(replies.map((r) => [r.requestId, r.ok])).toEqual([['jsr:vars_patch', true], ['jsr:mvu_replace', true], ['jsr:wb', false], ['jsr:emit', true]]);
});
