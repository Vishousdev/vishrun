import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { presetRpc } from './rpc';
import {
  fromLorebookPatch, fromWorldbookEntry, hostIdOf, planReplace, toLorebookEntry, toWorldbookEntry,
  type ApplyPlan, type HostEntry,
} from './worldbook-format';

// JSR worldbook and lorebook functions, for scripts and widget frames. Each
// call reads the book fresh, so concurrent edits elsewhere are not
// overwritten from a stale copy. clone moves results into the caller's realm.
export function worldbookApi(ctx: SpindleFrontendContext, clone: <T>(v: T) => T = (v) => v) {
  const rpc = <T>(op: string, args: Record<string, unknown>) =>
    presetRpc<T>(ctx, op, { chatId: ctx.getActiveChat().chatId, ...args });
  const entriesOf = (name: unknown) => rpc<HostEntry[]>('wb_entries', { name: String(name ?? '') });
  const applyTo = (name: unknown, plan: Partial<ApplyPlan>) =>
    rpc<{ entries: HostEntry[]; created: string[] }>('wb_apply', { name: String(name ?? ''), create: [], update: [], delete: [], ...plan });
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  // A replacement that is not an array would empty the book.
  const replacement = (v: unknown): unknown[] => {
    if (!Array.isArray(v)) throw new Error('worldbook entries must be an array');
    return v;
  };
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

  return {
    getWorldbook: async (name: unknown) => clone((await entriesOf(name)).map(toWorldbookEntry)),
    replaceWorldbook: async (name: unknown, entries: unknown) =>
      clone((await applyTo(name, planReplace(await entriesOf(name), replacement(entries)))).entries.map(toWorldbookEntry)),
    updateWorldbookWith: async (name: unknown, fn: (e: unknown[]) => unknown) => {
      const cur = await entriesOf(name);
      const next = await fn(clone(cur.map(toWorldbookEntry)));
      const r = await applyTo(name, planReplace(cur, replacement(next)));
      return clone(r.entries.map(toWorldbookEntry));
    },
    createWorldbookEntries: async (name: unknown, entries: unknown) => {
      const r = await applyTo(name, { create: list(entries).map(fromWorldbookEntry) });
      const all = r.entries.map(toWorldbookEntry);
      return clone({ worldbook: all, new_entries: all.filter((e) => r.created.includes(String(e.uid))) });
    },
    deleteWorldbookEntries: async (name: unknown, predicate: (e: unknown) => unknown) => {
      const cur = await entriesOf(name);
      const gone = cur.filter((e) => predicate(clone(toWorldbookEntry(e))));
      const r = await applyTo(name, { delete: gone.map((e) => e.id) });
      return clone({ worldbook: r.entries.map(toWorldbookEntry), deleted_entries: gone.map(toWorldbookEntry) });
    },
    getLorebookEntries: async (name: unknown) => clone((await entriesOf(name)).map(toLorebookEntry)),
    setLorebookEntries: async (name: unknown, entries: unknown) => {
      const cur = await entriesOf(name);
      const update = list(entries)
        .filter((e): e is Record<string, unknown> => isObj(e) && hostIdOf(e.uid, cur) !== null)
        .map((e) => ({ id: hostIdOf(e.uid, cur) as string, patch: fromLorebookPatch(e) }));
      const r = await applyTo(name, { update });
      return clone(r.entries.map(toLorebookEntry));
    },
    createLorebookEntries: async (name: unknown, entries: unknown) => {
      const r = await applyTo(name, { create: list(entries).map(fromLorebookPatch) });
      return clone({ entries: r.entries.map(toLorebookEntry), new_uids: r.created });
    },
    deleteLorebookEntries: async (name: unknown, uids: unknown) => {
      const cur = await entriesOf(name);
      const gone = list(uids).map((u) => hostIdOf(u, cur)).filter((id): id is string => id !== null);
      const r = await applyTo(name, { delete: gone });
      return clone({ entries: r.entries.map(toLorebookEntry), delete_occurred: gone.length > 0 });
    },
  };
}
