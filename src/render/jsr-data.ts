import type { SpindleFrontendContext, SpindleSandboxFrameHandle } from 'lumiverse-spindle-types';
import { presetRpc } from '../preset-scripts/rpc';
import { emitScriptEvent, refreshScriptVars } from '../preset-scripts/runner';
import { worldbookApi } from '../preset-scripts/worldbook-api';
import { getActiveCard } from '../state/active-card';
import { inlineJson } from './inline-json';
import { isThRequest } from './th-helpers-bridge';

// JSR variable and lorebook functions for widget frames. Sync reads use data
// baked into the frame; writes update that copy and go to the host, which
// runs them through the same backend ops as scripts.

type Vars = Record<string, unknown>;

export interface JsrData {
  vars: { global: Vars; chat: Vars; character: Vars };
  books: { primary: string | null; additional: string[]; chat: string | null; global: string[] };
  characterName: string | null;
}

interface JsrRequest { requestId: string; op: string; body: Record<string, unknown> }

// Callback-free functions only; updaters run in the frame.
const WB_FNS = ['getWorldbook', 'replaceWorldbook', 'createWorldbookEntries', 'getLorebookEntries', 'setLorebookEntries'] as const;
type WbFn = typeof WB_FNS[number];

const characterIdOf = (ctx: SpindleFrontendContext): string | null =>
  ctx.getActiveChat().characterId || getActiveCard()?.characterId || null;

export async function fetchJsrData(ctx: SpindleFrontendContext, chatId: string): Promise<JsrData> {
  const characterId = characterIdOf(ctx);
  const vars = (args: Record<string, unknown>) => presetRpc<Vars>(ctx, 'vars_get', args).catch(() => ({}));
  const [global, chat, character, books] = await Promise.all([
    vars({ scope: 'global' }),
    chatId ? vars({ scope: 'chat', chatId }) : {},
    characterId ? vars({ scope: 'character', characterId }) : {},
    presetRpc<Partial<JsrData['books']>>(ctx, 'wb_char_names', { chatId }).catch((): Partial<JsrData['books']> => ({})),
  ]);
  return {
    vars: { global, chat, character },
    books: { primary: books.primary ?? null, additional: books.additional ?? [], chat: books.chat ?? null, global: books.global ?? [] },
    characterName: getActiveCard()?.characterName ?? null,
  };
}

export function isJsrRequest(p: unknown): p is JsrRequest {
  return isThRequest(p) && p.op.startsWith('jsr:');
}

async function runJsrRequest(ctx: SpindleFrontendContext, chatId: string, op: string, b: Record<string, unknown>): Promise<unknown> {
  // Only the keys the frame changed, so writes made elsewhere since it loaded are kept.
  if (op === 'jsr:vars_patch' && (b.scope === 'global' || b.scope === 'chat' || b.scope === 'character')) {
    const args = { scope: b.scope, chatId, characterId: characterIdOf(ctx) };
    const vars = { ...await presetRpc<Vars>(ctx, 'vars_get', args), ...(b.set as Vars) };
    for (const k of b.del as string[]) delete vars[k];
    await presetRpc(ctx, 'vars_replace', { ...args, vars });
    return refreshScriptVars();
  }
  if (op === 'jsr:emit') return emitScriptEvent(String(b.event), Array.isArray(b.args) ? b.args : []);
  if (op === 'jsr:mvu_replace') return presetRpc(ctx, 'mvu_replace', { chatId, messageId: b.messageId, data: b.data });
  if (op === 'jsr:wb' && WB_FNS.includes(b.fn as WbFn)) return worldbookApi(ctx)[b.fn as WbFn](b.name, b.arg);
  throw new Error(`unsupported request ${op}`);
}

// One frame's requests run in order, so an event sent after a write sees it.
// Later requests do not wait for an event, whose listeners may never finish.
const queues = new WeakMap<SpindleSandboxFrameHandle, Promise<unknown>>();

export function answerJsrRequest(frame: SpindleSandboxFrameHandle, req: JsrRequest, ctx: SpindleFrontendContext, chatId: string): void {
  const reply = (r: { ok: boolean; result?: unknown; error?: string }) => {
    try { frame.postMessage({ kind: 'th-response', requestId: req.requestId, ...r }); } catch { /* frame gone */ }
  };
  const prev = (queues.get(frame) ?? Promise.resolve()).catch(() => {});
  const job = prev.then(() => runJsrRequest(ctx, chatId, req.op, req.body));
  queues.set(frame, req.op === 'jsr:emit' ? prev : job);
  job.then(
    (result) => reply({ ok: true, result }),
    (e) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
}

// ES5 shim, injected after the th-helpers and mvu shims (uses __vishrunTh and Mvu).
export function jsrDataShim(data: JsrData): string {
  return `<script>(function(){
var D = ${inlineJson(data)};
var TH = window.__vishrunTh;
var queue = Promise.resolve();
function warn(e){ console.warn('[vishrun] jsr data', e); }
function req(op, body){ return TH ? TH.request(op, body) : Promise.reject(new Error('host bridge unavailable')); }
function copy(v){ return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
function isObj(v){ return !!v && typeof v === 'object' && !Array.isArray(v); }
function merge(t, s){ for (var k in s) { if (isObj(s[k]) && isObj(t[k])) merge(t[k], s[k]); else t[k] = s[k]; } return t; }
function scope(o){ return isObj(o) && typeof o.type === 'string' ? o.type : 'chat'; }
function read(o){
  var t = scope(o);
  if (t === 'message') return window.Mvu ? window.Mvu.getMvuData(o) : {};
  return D.vars[t] || {};
}
// Sync like JSR: the copy changes now, the changed keys follow in order.
function write(vars, o){
  var t = scope(o), next = copy(vars || {}), prev = D.vars[t], set = {}, del = [], k;
  if (t === 'message') { if (window.Mvu) window.Mvu.replaceMvuData(next, o).catch(warn); return; }
  if (!prev) return;
  D.vars[t] = next;
  for (k in next) if (JSON.stringify(next[k]) !== JSON.stringify(prev[k])) set[k] = next[k];
  for (k in prev) if (!(k in next)) del.push(k);
  if (!del.length && !Object.keys(set).length) return;
  queue = queue.then(function(){ return req('jsr:vars_patch', { scope: t, set: set, del: del }); }).catch(warn);
}
window.getVariables = function(o){ return copy(read(o)); };
window.replaceVariables = function(v, o){ write(v, o); };
window.updateVariablesWith = function(fn, o){
  var draft = copy(read(o));
  var done = function(r){ var next = r === undefined ? draft : r; write(next, o); return copy(next); };
  var r = fn(draft);
  return r && typeof r.then === 'function' ? r.then(done) : done(r);
};
window.insertOrAssignVariables = function(v, o){ var next = merge(copy(read(o)), copy(v || {})); write(next, o); return copy(next); };
function isCurrent(n){ return n === undefined || n === 'current' || (D.characterName !== null && n === D.characterName); }
window.getCharWorldbookNames = function(n){ return isCurrent(n) ? { primary: D.books.primary, additional: D.books.additional.slice() } : { primary: null, additional: [] }; };
window.getCharLorebooks = function(o){ return window.getCharWorldbookNames(isObj(o) ? o.name : undefined); };
window.getCurrentCharPrimaryLorebook = function(){ return D.books.primary; };
window.getChatWorldbookName = function(){ return D.books.chat; };
window.getGlobalWorldbookNames = function(){ return D.books.global.slice(); };
function wb(fn, name, arg){ return req('jsr:wb', { fn: fn, name: name, arg: arg }); }
window.getWorldbook = function(n){ return wb('getWorldbook', n); };
window.replaceWorldbook = function(n, e){ return wb('replaceWorldbook', n, e).then(function(){}); };
window.updateWorldbookWith = function(n, fn){ return wb('getWorldbook', n).then(fn).then(function(next){ return wb('replaceWorldbook', n, next); }); };
window.createWorldbookEntries = function(n, e){ return wb('createWorldbookEntries', n, e); };
window.getLorebookEntries = function(n){ return wb('getLorebookEntries', n); };
window.setLorebookEntries = function(n, e){ return wb('setLorebookEntries', n, e); };
var th = window.TavernHelper || (window.TavernHelper = {});
['getVariables', 'replaceVariables', 'updateVariablesWith', 'insertOrAssignVariables', 'getCharWorldbookNames', 'getCharLorebooks',
 'getCurrentCharPrimaryLorebook', 'getChatWorldbookName', 'getGlobalWorldbookNames', 'getWorldbook', 'replaceWorldbook',
 'updateWorldbookWith', 'createWorldbookEntries', 'getLorebookEntries', 'setLorebookEntries'].forEach(function(k){ if (!th[k]) th[k] = window[k]; });
})();</script>`;
}
