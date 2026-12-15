import type { SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types';
import JQUERY_SOURCE from '../vendor/jquery-3.5.1.min.js' with { type: 'text' };
import LODASH_SOURCE from '../vendor/lodash-4.18.1.min.js' with { type: 'text' };
import ZOD_SOURCE from '../vendor/cdn/zod-3.25.76-v4.min.js.txt';
import { presetRpc } from './rpc';
import { RENDER_MARK, setRowRole, watchStAlias, type RoleOf } from './st-dom-alias';
import { matchStIds } from './st-ids';
import { trackPageNodes } from './page-nodes';
import { installStandIns } from './st-stand-ins';
import { isMvuLoader, rewriteMvuZodImport, stripMvuBundleImport } from './script-imports';
import { relaxStChildSelectors } from './st-selectors';
import { clearMvuSchema } from './mvu-schema';
import { fetchCdnBundle } from '../core/asset-injector';
import { cardGreetings, greetingIndex } from '../core/greetings';
import { getActiveCard } from '../state/active-card';
import { createSillyTavern, refreshStMeta } from './st-context';
import {
  buildThApi, emit, isStSystem, mvuAfterReply, newMvuCache, refreshCharacter, refreshMessages, refreshMvu, refreshPreset, refreshRegexes, refreshVars,
  refreshWorldbooks, TAVERN_EVENTS, toastrFor, uninjectPrompts, type RuntimeState, type ScriptButton,
} from './th-api';

// Runs JS-Slash-Runner scripts (tavern_helper) from the active preset and the
// chat's character, each after its own consent, as JS-Slash-Runner asks once
// per preset and per card. Each script gets a hidden
// same-origin frame with the JSR globals; like in SillyTavern, `$` works on
// the main page.

interface ScriptInfo { id: string; name: string; content: string; buttons: ScriptButton[]; data: Record<string, unknown> }

/** Every script of a source with its switch, as the settings page shows it. */
export interface PageScript { id: string; name: string; content: string; info: string; buttons: ScriptButton[]; enabled: boolean }

export interface PresetScripts {
  id: string;
  name: string;
  consent: boolean | null;
  all?: PageScript[];
  stIds: Record<string, string>;
  stIdsNeeded: boolean;
  scripts: ScriptInfo[];
}

export interface CharacterScripts { id: string; name: string; consent: boolean | null; scripts: ScriptInfo[]; all?: PageScript[] }

export interface ActiveScripts { preset: PresetScripts | null; character: CharacterScripts | null }

let resyncHook: (() => void) | null = null;
let scriptEventHook: ((event: string, args: unknown[]) => Promise<void>) | null = null;
let varsHook: (() => Promise<void>) | null = null;

// eventEmit from a widget reaches the running scripts, as in JS-Slash-Runner.
export function emitScriptEvent(event: string, args: unknown[]): Promise<void> {
  return scriptEventHook?.(event, args) ?? Promise.resolve();
}

// Re-reads the scripts' variables after a widget wrote them.
export function refreshScriptVars(): Promise<void> {
  return varsHook?.() ?? Promise.resolve();
}

// Re-reads switches and restarts scripts, after a change on the settings page.
export function resyncScripts(): void {
  resyncHook?.();
}

type Source = ({ kind: 'preset' } & PresetScripts) | ({ kind: 'character' } & CharacterScripts);

type RunScript = ScriptInfo & { owner: string };

// JS-Slash-Runner loads these into every script frame; scripts and the
// modules they import use them as globals.
const FRAME_LIBRARIES = [
  'https://unpkg.com/vue@3/dist/vue.global.prod.js',
  'https://unpkg.com/vue-router@4/dist/vue-router.global.prod.js',
];

async function frameLibraries(ctx: SpindleFrontendContext): Promise<string[]> {
  const bodies = await Promise.all(FRAME_LIBRARIES.map((url) => fetchCdnBundle(url, ctx).catch((e) => {
    console.warn('[vishrun] scripts: library', url, e);
    return '';
  })));
  return bodies.filter(Boolean);
}

// A row counts as rendered again when its message or its drawn text changes.
const rowKey = (row: Element, length: number) =>
  `${row.getAttribute('data-message-id')}:${length}:${row.getAttribute(RENDER_MARK) ?? ''}`;

function waitForMessages(expected: boolean, timeoutMs = 3000): Promise<void> {
  if (!expected) return Promise.resolve();
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (document.querySelector('#chat > .mes .mes_text') || Date.now() - start > timeoutMs) resolve();
      else setTimeout(check, 100);
    };
    check();
  });
}

const sourceKey = (s: Source) => `${s.kind}:${s.id}`;

// Scripts to run from a source. MagVarUpdate loaders are skipped and the
// bundle import is removed from larger scripts, since Vishrun's MVU does that job.
function runnable(src: Source): RunScript[] {
  const owner = src.kind === 'preset' ? src.id : `character:${src.id}`;
  return src.scripts
    .filter((s) => !isMvuLoader(s.content))
    .map((s) => ({ ...s, owner, content: relaxStChildSelectors(rewriteMvuZodImport(stripMvuBundleImport(s.content))) }));
}

interface Running {
  key: string;
  state: RuntimeState;
  frames: HTMLIFrameElement[];
  actions: Map<string, SpindleInputBarActionHandle>;
  stopAlias: () => void;
  stopNodes: () => void;
  stopStandIns: () => void;
  stopGlobal: () => void;
}

const FRAME_ATTR = 'data-vishrun-preset-script';

// jQuery bound to the main page, as in SillyTavern where scripts share the
// page's `$`. Built with `window` shadowed to the parent, then moved off the
// parent's globals so Lumiverse is not left with a `$`.
function jqueryForParent(source: string): string {
  return `(function(){var p=window.parent;var had$=Object.prototype.hasOwnProperty.call(p,'$'),old$=p.$;` +
    `var hadJ=Object.prototype.hasOwnProperty.call(p,'jQuery'),oldJ=p.jQuery;` +
    `(function(window){${source}\n}).call(p,p);` +
    `var jq=p.jQuery;` +
    `if(had$)p.$=old$;else delete p.$;if(hadJ)p.jQuery=oldJ;else delete p.jQuery;` +
    `window.$=window.jQuery=jq;})();`;
}

// SillyTavern's page globals, read by widgets and scripts through
// window.parent. Names the page already has are left alone.
function pageGlobals(globals: Record<string, unknown>): () => void {
  const w = window as unknown as Record<string, unknown>;
  const set = Object.keys(globals).filter((k) => !(k in w));
  for (const k of set) w[k] = globals[k];
  return () => { for (const k of set) if (w[k] === globals[k]) delete w[k]; };
}

function addScript(doc: Document, code: string, module = false): void {
  const el = doc.createElement('script');
  if (module) el.type = 'module';
  el.textContent = code;
  doc.head.appendChild(el);
}

const FA_URL = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css';

// SillyTavern ships Font Awesome 6; scripts use its icon classes.
function ensureFontAwesome(): void {
  if (document.querySelector('link[href*="fontawesome"], link[href*="font-awesome"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FA_URL;
  document.head.appendChild(link);
}

function startFrame(state: RuntimeState, script: RunScript, libraries: string[]): Promise<HTMLIFrameElement> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute(FRAME_ATTR, script.name);
    frame.style.cssText = 'display:none';
    frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
    frame.addEventListener('load', () => {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) return resolve(frame);
      addScript(doc, jqueryForParent(JQUERY_SOURCE));
      addScript(doc, LODASH_SOURCE);
      for (const lib of libraries) addScript(doc, lib);
      if (/(?<![\w$.])z(?![\w$])/.test(script.content)) addScript(doc, ZOD_SOURCE);
      const api = buildThApi(state, script, win);
      for (const [k, v] of Object.entries(api)) (win as unknown as Record<string, unknown>)[k] = v;
      // Resolves once the script body has run (modules run after their imports).
      const timer = setTimeout(() => resolve(frame), 5000);
      (win as unknown as Record<string, unknown>).__vishrunScriptDone = () => { clearTimeout(timer); resolve(frame); };
      addScript(doc, `${script.content}\n;window.__vishrunScriptDone?.();`, /\bimport\b|\bexport\b/.test(script.content));
    }, { once: true });
    document.body.appendChild(frame);
  });
}

export function installPresetScripts(ctx: SpindleFrontendContext): () => void {
  let running: Running | null = null;
  let syncing: Promise<void> | null = null;
  let again = false;
  let lastChatId = ctx.getActiveChat().chatId;
  const declined = new Set<string>();
  let greetingSwiped: (() => void) | null = null;

  const stop = () => {
    if (!running) return;
    for (const f of running.frames) f.remove();
    running.stopNodes();
    running.stopStandIns();
    for (const a of running.actions.values()) a.destroy();
    running.stopAlias();
    running.stopGlobal();
    running.state.listeners.clear();
    uninjectPrompts(running.state);
    clearMvuSchema();
    running = null;
  };

  const makeState = (info: ActiveScripts, scripts: RunScript[]): { state: RuntimeState; actions: Map<string, SpindleInputBarActionHandle> } => {
    const buttons = new Map<string, ScriptButton[]>();
    const actions = new Map<string, SpindleInputBarActionHandle>();
    const state: RuntimeState = {
      ctx,
      presetId: info.preset?.id ?? '',
      presetName: info.preset?.name ?? '',
      characterId: info.character?.id ?? null,
      preset: null,
      stIds: info.preset?.stIds ?? {},
      vars: { global: {}, chat: {}, character: {} },
      messages: [],
      character: null,
      worldbooks: { primary: null, additional: [], chat: null, global: [], all: [] },
      regexes: { character: [], global: [] },
      listeners: new Map(),
      stMeta: {},
      userName: '',
      st: null,
      mvu: newMvuCache(),
      injected: new Map(),
      getButtons: (id) => buttons.get(id) ?? [],
      setButtons: (scriptId, list) => {
        buttons.set(scriptId, list);
        const wanted = new Set(list.filter((b) => b.visible).map((b) => `${scriptId}:${b.name}`));
        for (const [key, handle] of actions) {
          if (key.startsWith(`${scriptId}:`) && !wanted.has(key)) { handle.destroy(); actions.delete(key); }
        }
        for (const b of list) {
          const key = `${scriptId}:${b.name}`;
          if (!b.visible || actions.has(key)) continue;
          const handle = ctx.ui.registerInputBarAction({ id: `ps-${actions.size}-${Date.now()}`, label: b.name });
          handle.onClick(() => emit(state, `vishrun_button:${scriptId}:${b.name}`));
          actions.set(key, handle);
        }
      },
    };
    for (const s of scripts) state.setButtons(s.id, s.buttons);
    state.st = createSillyTavern(state);
    return { state, actions };
  };

  // One-time link to the original SillyTavern file, so scripts see the
  // prompt identifiers their data refers to.
  const linkStIds = async (info: PresetScripts, state: RuntimeState): Promise<void> => {
    const res = await ctx.ui.showConfirm({
      title: 'Link the original preset file?',
      message: `Some scripts in "${info.name}" refer to entries by their SillyTavern IDs, which Lumiverse does not keep on import. ` +
        'Pick the original SillyTavern preset file (.json) once so quick switches can find their entries.',
      confirmLabel: 'Pick file',
      cancelLabel: 'Skip',
    });
    if (!res.confirmed) {
      await presetRpc(ctx, 'set_st_ids', { presetId: info.id, declined: true }).catch(() => {});
      return;
    }
    const toast = (kind: string, message: string) => void presetRpc(ctx, 'toast', { kind, message }).catch(() => {});
    try {
      const [file] = await ctx.uploads.pickFile({ accept: ['.json', 'application/json'], multiple: false });
      if (!file || !state.preset) return;
      const json = JSON.parse(new TextDecoder().decode(file.bytes));
      const result = matchStIds(json, state.preset.blocks);
      const matched = Object.keys(result.map).length;
      if (matched < Math.ceil(state.preset.blocks.length / 2)) {
        toast('error', `This file does not look like the same preset (${matched} of ${state.preset.blocks.length} entries matched).`);
        return;
      }
      await presetRpc(ctx, 'set_st_ids', { presetId: info.id, map: result.map });
      state.stIds = result.map;
      toast('success', `Linked ${matched} of ${state.preset.blocks.length} entries to the original file.`);
    } catch (e) {
      toast('error', `Could not read the preset file: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const syncOnce = async () => {
    const chatId = ctx.getActiveChat().chatId;
    const info = await presetRpc<ActiveScripts | null>(ctx, 'active_scripts', { chatId }).catch((e) => {
      console.warn('[vishrun] scripts:', e);
      return undefined;
    });
    if (info === undefined) return;
    const chatChanged = chatId !== lastChatId;
    lastChatId = chatId;

    const sources: Source[] = [];
    if (info?.preset) sources.push({ kind: 'preset', ...info.preset });
    if (info?.character) sources.push({ kind: 'character', ...info.character });
    const wanted = sources.filter((s) => runnable(s).length > 0 && !declined.has(sourceKey(s)));
    const key = wanted.map(sourceKey).join('|');

    if (running && running.key === key) {
      const st = running.state;
      const presetId = info?.preset?.id ?? '';
      if (st.presetId !== presetId) {
        st.presetId = presetId;
        st.presetName = info?.preset?.name ?? '';
        st.stIds = info?.preset?.stIds ?? {};
        await refreshPreset(st).catch(() => {});
      }
      if (chatChanged) {
        uninjectPrompts(st);
        await Promise.all([refreshVars(st), refreshMessages(st), refreshMvu(st), refreshPreset(st), refreshCharacter(st), refreshWorldbooks(st), refreshRegexes(st), refreshStMeta(st)]).catch(() => {});
        emit(st, TAVERN_EVENTS.CHAT_CHANGED, chatId);
      }
      return;
    }
    stop();
    if (!info || wanted.length === 0) return;

    const allowed: Source[] = [];
    for (const src of wanted) {
      let ok = src.consent;
      if (ok === null) {
        const names = runnable(src).map((s) => `• ${s.name}`).join('\n');
        const what = src.kind === 'preset' ? `The preset "${src.name}"` : `The character "${src.name}"`;
        const res = await ctx.ui.showConfirm({
          title: src.kind === 'preset' ? 'Run preset scripts?' : 'Run character scripts?',
          message: `${what} includes scripts:\n${names}\n\nThey can change ${src.kind === 'preset' ? 'this preset' : 'this chat'} and the page. Run them?`,
          confirmLabel: 'Run',
          cancelLabel: 'Not now',
        });
        ok = res.confirmed;
        // Both answers are kept; the settings page can change them later.
        const args = src.kind === 'preset' ? { presetId: src.id } : { characterId: src.id };
        await presetRpc(ctx, 'set_consent', { ...args, allowed: ok }).catch(() => {});
      }
      if (ok) allowed.push(src); else declined.add(sourceKey(src));
    }
    if (allowed.length === 0) return;
    // Declined sources are left out of the key on the next sync too.
    const runKey = allowed.map(sourceKey).join('|');

    const scripts = allowed.flatMap(runnable);
    const { state, actions } = makeState(info, scripts);
    // Prompts from injectPrompts belong to the page that set them.
    await presetRpc(ctx, 'inject_clear', {}).catch(() => {});
    await Promise.all([refreshPreset(state), refreshVars(state), refreshMessages(state), refreshMvu(state), refreshCharacter(state), refreshWorldbooks(state), refreshRegexes(state), refreshStMeta(state)]).catch((e) => {
      console.warn('[vishrun] scripts: initial load', e);
    });
    const presetSource = allowed.find((s) => s.kind === 'preset');
    if (presetSource && info.preset?.stIdsNeeded) await linkStIds(info.preset, state);
    ensureFontAwesome();
    const frames: HTMLIFrameElement[] = [];
    // SillyTavern emits *_MESSAGE_RENDERED when a message is drawn; Lumiverse's
    // virtual list mounts rows on scroll, so a new row or new text re-emits.
    const seen = new WeakMap<Element, string>();
    const roleOf: RoleOf = (i) => {
      const m = state.messages[i];
      return m ? { isUser: m.is_user, isSystem: isStSystem(m) } : null;
    };
    const onRows = (rows: Element[]) => {
      const fresh: Element[] = [];
      for (const row of rows) {
        const idx = Number(row.getAttribute('data-message-index'));
        const msg = state.messages[idx];
        const key = rowKey(row, msg?.content.length ?? -1);
        if (seen.get(row) === key) continue;
        seen.set(row, key);
        fresh.push(row);
      }
      if (fresh.length === 0) return;
      const needsRefresh = fresh.some((r) => !state.messages[Number(r.getAttribute('data-message-index'))]);
      void (needsRefresh ? refreshMessages(state) : Promise.resolve()).then(() => {
        for (const row of fresh) {
          const idx = Number(row.getAttribute('data-message-index'));
          const msg = state.messages[idx];
          if (!msg) continue;
          seen.set(row, rowKey(row, msg.content.length));
          setRowRole(row, roleOf(idx));
          emit(state, msg.is_user ? TAVERN_EVENTS.USER_MESSAGE_RENDERED : TAVERN_EVENTS.CHARACTER_MESSAGE_RENDERED, idx);
          if (idx === 0) greetingSwiped?.();
        }
      });
    };
    running = { key: runKey, state, frames, actions, stopAlias: () => {}, stopNodes: trackPageNodes(), stopStandIns: () => {}, stopGlobal: pageGlobals({ SillyTavern: state.st, toastr: toastrFor(ctx) }) };
    if (info.preset) {
      running.stopStandIns = installStandIns(state.preset?.prefill ?? '', (value) => {
        if (!state.presetId) return;
        void presetRpc(ctx, 'set_prefill', { presetId: state.presetId, value })
          .then(() => refreshPreset(state))
          .catch((e) => console.warn('[vishrun] scripts: prefill', e));
      });
    }
    // Like JS-Slash-Runner, scripts start once the chat is on the page, so
    // their first pass over the messages finds them.
    running.stopAlias = watchStAlias(document, onRows, roleOf);
    await waitForMessages(state.messages.length > 0);
    const libraries = await frameLibraries(ctx);
    for (const s of scripts) frames.push(await startFrame(state, s, libraries));
  };

  const sync = (): void => {
    if (syncing) { again = true; return; }
    syncing = syncOnce().finally(() => {
      syncing = null;
      if (again) { again = false; sync(); }
    });
  };

  const forward = (lumiEvent: string, stEvent: string, refresh: boolean) =>
    ctx.events.on(lumiEvent, (payload) => {
      if (!running) return;
      const st = running.state;
      void (refresh ? Promise.all([refreshMessages(st), refreshMvu(st)]) : Promise.resolve()).then(() => {
        const id = (payload as { message?: { index_in_chat?: number } } | null)?.message?.index_in_chat;
        emit(st, stEvent, typeof id === 'number' ? id : st.messages.length - 1);
      });
    });

  const unsubs = [
    ctx.events.on('SETTINGS_UPDATED', (payload) => {
      const p = (payload || {}) as { key?: unknown; keys?: unknown };
      const keys = Array.isArray(p.keys) ? p.keys : [p.key];
      if (keys.some((k) => k === 'activeChatId' || k === 'activeLoomPresetId' || k === 'activeCharacterId')) sync();
      if (running) emit(running.state, TAVERN_EVENTS.SETTINGS_UPDATED);
    }),
    // Lumiverse fires this for any preset edit, including the scripts' own
    // toggles; SillyTavern's PRESET_CHANGED only means another preset was
    // selected, which restarts the scripts through sync().
    ctx.events.on('PRESET_CHANGED', () => {
      if (running) void refreshPreset(running.state).catch(() => {});
      sync();
    }),
    ctx.events.on('CHAT_SWITCHED', () => sync()),
    watchActiveConnection(),
    forward('MESSAGE_SENT', TAVERN_EVENTS.MESSAGE_SENT, true),
    forward('MESSAGE_EDITED', TAVERN_EVENTS.MESSAGE_EDITED, true),
    forward('MESSAGE_EDITED', TAVERN_EVENTS.MESSAGE_UPDATED, false),
    forward('MESSAGE_DELETED', TAVERN_EVENTS.MESSAGE_DELETED, true),
    forward('MESSAGE_SWIPED', TAVERN_EVENTS.MESSAGE_SWIPED, true),
    ctx.events.on('MESSAGE_SWIPED', (payload) => {
      const p = payload as { action?: string; swipeId?: number; message?: { index_in_chat?: number; swipe_id?: number } } | null;
      if (!running || p?.action !== 'deleted') return;
      emit(running.state, TAVERN_EVENTS.MESSAGE_SWIPE_DELETED, { messageId: p.message?.index_in_chat, swipeId: p.swipeId, newSwipeId: p.message?.swipe_id });
    }),
    ctx.events.on('CHAT_CREATED', () => { if (running) emit(running.state, TAVERN_EVENTS.CHAT_CREATED); }),
    ctx.events.on('CHAT_DELETED', (payload) => {
      if (running) emit(running.state, TAVERN_EVENTS.CHAT_DELETED, (payload as { id?: string } | null)?.id ?? '');
    }),
    // SillyTavern swipes message 0 to change greetings; Lumiverse rewrites it.
    ctx.events.on('MESSAGE_EDITED', (payload) => {
      if (!running || (payload as { message?: { index_in_chat?: number } } | null)?.message?.index_in_chat !== 0) return;
      const st = running.state;
      const greetings = cardGreetings(getActiveCard());
      if (greetings.length < 2) return;
      const before = greetingIndex(st.messages[0]?.content, greetings);
      void refreshMessages(st).then(() => {
        const after = greetingIndex(st.messages[0]?.content, greetings);
        if (after === before || after === -1) return;
        // ST fires this once the new greeting is drawn: wait for row 0 to be
        // drawn again, or 1s when it is off screen.
        const fire = () => { clearTimeout(timer); greetingSwiped = null; emit(st, TAVERN_EVENTS.MESSAGE_SWIPED, 0); };
        const timer = setTimeout(fire, 1000);
        greetingSwiped = fire;
      });
    }),
    // A saved reply, new swipe or regeneration: MVU's update events first, as
    // MVU handles the reply before other MESSAGE_RECEIVED listeners see it.
    ctx.events.on('GENERATION_ENDED', (payload) => {
      if (!running) return;
      const st = running.state;
      const p = (payload || {}) as { messageId?: string; error?: string; generationType?: string };
      void refreshMessages(st).then(async () => {
        const idx = p.messageId ? st.messages.findIndex((m) => m.id === p.messageId) : -1;
        if (idx >= 0 && !p.error && p.generationType !== 'impersonate') await mvuAfterReply(st, idx).catch((e) => console.warn('[vishrun] MVU events', e));
        else await refreshMvu(st);
        emit(st, TAVERN_EVENTS.MESSAGE_RECEIVED, idx >= 0 ? idx : st.messages.length - 1);
      });
    }),
    // ST passes (type, options, dryRun), then fires GENERATION_AFTER_COMMANDS the same way.
    ctx.events.on('GENERATION_STARTED', (payload) => {
      if (!running) return;
      const type = String((payload as { generationType?: unknown } | null)?.generationType ?? 'normal');
      emit(running.state, TAVERN_EVENTS.GENERATION_STARTED, type, {}, false);
      emit(running.state, TAVERN_EVENTS.GENERATION_AFTER_COMMANDS, type, {}, false);
    }),
    forward('GENERATION_ENDED', TAVERN_EVENTS.GENERATION_ENDED, false),
    forward('GENERATION_STOPPED', TAVERN_EVENTS.GENERATION_STOPPED, true),
    // ST passes the activated entries; map Lumiverse's to its field names.
    ctx.events.on('WORLD_INFO_ACTIVATED', (payload) => {
      const p = payload as { chatId?: string; entries?: { id: string; comment?: string; keys?: string[]; bookName?: string; activationType?: string }[] } | null;
      if (!running || !p || p.chatId !== ctx.getActiveChat().chatId) return;
      emit(running.state, TAVERN_EVENTS.WORLD_INFO_ACTIVATED, (p.entries ?? []).map((e) => ({
        uid: e.id, comment: e.comment ?? '', key: e.keys ?? [], world: e.bookName ?? '', constant: e.activationType === 'constant',
      })));
    }),
  ];

  // SillyTavern fires these when the model or connection profile changes.
  function watchActiveConnection(): () => void {
    const s = (ctx as unknown as { state?: { subscribe(id: string, fn: (v: unknown) => void): () => void } }).state;
    if (!s?.subscribe) return () => {};
    try {
      return s.subscribe('connections.active', () => {
        if (!running) return;
        emit(running.state, TAVERN_EVENTS.CONNECTION_PROFILE_LOADED);
        emit(running.state, TAVERN_EVENTS.CHATCOMPLETION_MODEL_CHANGED);
      });
    } catch {
      return () => {};
    }
  }

  resyncHook = () => {
    declined.clear();
    stop();
    sync();
  };
  scriptEventHook = (event, args) => (running ? emit(running.state, event, ...args) : Promise.resolve());
  varsHook = () => (running ? refreshVars(running.state).catch(() => {}) : Promise.resolve());
  sync();
  return () => {
    resyncHook = null;
    scriptEventHook = null;
    varsHook = null;
    for (const u of unsubs) u();
    stop();
  };
}
