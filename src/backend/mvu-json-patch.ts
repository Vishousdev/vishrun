import JSON5 from 'json5';
import { maskThinking, type MvuCommand } from './mvu-commands';

// MVU's JSON Patch dialect: <JSONPatch>[{ "op": ..., "path": "/a/b", ... }]</JSONPatch>.
// Applied with MagVarUpdate's rules (checked against Mvu.parseMessage in ST):
//   replace  sets the value, creating missing parents
//   delta    adds to an existing number (numeric strings count); missing: no-op
//   add/insert  array: insert at index or append at "-"; otherwise set, creating parents
//   remove   deletes the key or array item; missing: no-op
//   move     takes the value out of `from` and sets it at `to` / `path`
// For COMMAND_PARSED the ops are reported as MVU names them: set, add,
// insert, delete, move.

export interface PatchOp { op: string; path?: string; to?: string; from?: string; value?: unknown }
type Obj = Record<string, unknown>;

const BLOCK_RE = /<(json_?patch)>([\s\S]*?)<\/\1>/gi;

const isCollection = (v: unknown): v is Obj | unknown[] => v !== null && typeof v === 'object';

// JSON Pointer to segments, with ~1 and ~0 unescaped; the leading / is optional.
export function pointerSegments(pointer: string | undefined): string[] {
  if (!pointer) return [];
  const body = pointer.startsWith('/') ? pointer.slice(1) : pointer;
  return body.split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

// MVU's bracket path form, as COMMAND_PARSED listeners receive it.
function bracketPath(segs: string[]): string {
  return segs.map((s) => `["${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`).join('');
}

function stripFence(s: string): string {
  return s.trim().replace(/^```(?:json5?|ya?ml)?\s*/i, '').replace(/\s*```$/, '').trim();
}

function isOps(v: unknown): v is PatchOp[] {
  return Array.isArray(v) && v.every((o) => !!o && typeof o === 'object' && !Array.isArray(o)
    && typeof (o as PatchOp).op === 'string'
    && (typeof (o as PatchOp).path === 'string' || ((o as PatchOp).op === 'move' && typeof (o as PatchOp).to === 'string')));
}

// Strict JSON, then JSON5, then with commas restored between objects, as
// models often drop them.
export function parsePatchList(raw: string): PatchOp[] | null {
  const text = stripFence(raw);
  for (const attempt of [text, text.replace(/\}\s*(?=\{)/g, '},')]) {
    for (const parse of [JSON.parse, JSON5.parse]) {
      try {
        const v = parse(attempt);
        if (isOps(v)) return v;
      } catch { /* next */ }
    }
  }
  return null;
}

function reported(o: PatchOp, index: number): MvuCommand | null {
  const segs = pointerSegments(o.path ?? o.to);
  const path = bracketPath(segs);
  const value = JSON.stringify(o.value);
  const base = { index, full_match: JSON.stringify(o), reason: 'json_patch', patch: o };
  switch (o.op) {
    case 'replace': return { ...base, type: 'set', args: [path, value] };
    case 'delta': return { ...base, type: 'add', args: [path, value] };
    case 'add':
    case 'insert': {
      const key = segs[segs.length - 1] ?? '';
      return { ...base, type: 'insert', args: [bracketPath(segs.slice(0, -1)), /^\d+$/.test(key) ? key : JSON.stringify(key), value] };
    }
    case 'remove': return { ...base, type: 'remove', args: [path] };
    case 'move': return { ...base, type: 'move', args: [bracketPath(pointerSegments(o.from)), path] };
    default: return null;
  }
}

// Commands from every JSON Patch block outside thinking, at the block's offset.
export function extractPatchCommands(text: string): MvuCommand[] {
  if (!/<json_?patch>/i.test(text)) return [];
  const visible = maskThinking(text);
  const out: MvuCommand[] = [];
  BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BLOCK_RE.exec(visible)) !== null) {
    const ops = parsePatchList(text.slice(m.index + m[1].length + 2, m.index + m[0].length - m[1].length - 3));
    for (const o of ops ?? []) {
      const cmd = reported(o, m.index);
      if (cmd) out.push(cmd);
    }
  }
  return out;
}

// ---- applying ----

function getIn(root: unknown, segs: string[]): unknown {
  let cur = root;
  for (const s of segs) {
    if (!isCollection(cur)) return undefined;
    cur = (cur as Obj)[s];
  }
  return cur;
}

// Like lodash set: missing parents become objects, or arrays before a numeric key.
function setIn(root: Obj, segs: string[], value: unknown): void {
  let cur: Obj = root;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!isCollection(cur[segs[i]])) cur[segs[i]] = /^\d+$/.test(segs[i + 1]) ? [] : {};
    cur = cur[segs[i]] as Obj;
  }
  cur[segs[segs.length - 1]] = value;
}

function removeIn(root: Obj, segs: string[]): boolean {
  const parent = getIn(root, segs.slice(0, -1));
  const key = segs[segs.length - 1];
  if (Array.isArray(parent) && /^\d+$/.test(key)) {
    if (Number(key) >= parent.length) return false;
    parent.splice(Number(key), 1);
    return true;
  }
  if (!isCollection(parent) || !Object.prototype.hasOwnProperty.call(parent, key)) return false;
  delete (parent as Obj)[key];
  return true;
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// Applies one op to stat_data in place; false when it changes nothing.
export function applyPatchOp(stat: Obj, o: PatchOp): boolean {
  const segs = pointerSegments(o.path ?? o.to);
  if (segs.length === 0) return false;
  switch (o.op) {
    case 'replace':
      setIn(stat, segs, clone(o.value));
      return true;
    case 'delta': {
      const cur = getIn(stat, segs);
      const delta = typeof o.value === 'string' && o.value.trim() !== '' ? Number(o.value) : o.value;
      if (typeof cur !== 'number' || typeof delta !== 'number' || !Number.isFinite(delta)) return false;
      setIn(stat, segs, parseFloat((cur + delta).toPrecision(12)));
      return true;
    }
    case 'add':
    case 'insert': {
      const parent = getIn(stat, segs.slice(0, -1));
      const key = segs[segs.length - 1];
      if (Array.isArray(parent) && (key === '-' || /^\d+$/.test(key))) {
        if (key === '-') parent.push(clone(o.value));
        else parent.splice(Number(key), 0, clone(o.value));
        return true;
      }
      setIn(stat, segs, clone(o.value));
      return true;
    }
    case 'remove':
      return removeIn(stat, segs);
    case 'move': {
      const from = pointerSegments(o.from);
      const value = getIn(stat, from);
      if (from.length === 0 || value === undefined || !removeIn(stat, from)) return false;
      setIn(stat, segs, value);
      return true;
    }
    default:
      return false;
  }
}
