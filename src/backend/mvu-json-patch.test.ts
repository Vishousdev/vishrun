import { expect, test } from 'bun:test';
import { applyPatchOp, extractPatchCommands, parsePatchList, pointerSegments } from './mvu-json-patch';
import { applyMessage, computeVariablesSnapshot, messageCommands, type MvuData } from './mvu-parser';

const patch = (ops: unknown[] | string) => `<UpdateVariable><Analysis>x</Analysis>\n<JSONPatch>\n${typeof ops === 'string' ? ops : JSON.stringify(ops)}\n</JSONPatch>\n</UpdateVariable>`;
const base = () => ({ w: { day: 1, place: 'home', log: ['a', 'b'] }, c: { love: 10 } }) as Record<string, unknown>;
const apply = (ops: unknown[]) => {
  const state: MvuData = { stat_data: base() };
  applyMessage(state, patch(ops));
  return state.stat_data;
};

test('pointers: leading slash optional, ~1 and ~0 unescaped', () => {
  expect(pointerSegments('/a/b~1c/d~0e')).toEqual(['a', 'b/c', 'd~e']);
  expect(pointerSegments('a/b')).toEqual(['a', 'b']);
});

test('lenient lists: code fences, JSON5 and missing commas between ops', () => {
  expect(parsePatchList('```json\n[{"op":"replace","path":"/a","value":1}]\n```')?.length).toBe(1);
  expect(parsePatchList("[{op:'replace', path:'/a', value:1,},]")?.length).toBe(1);
  expect(parsePatchList('[\n{ "op": "replace", "path": "/a", "value": 1 }\n{ "op": "remove", "path": "/b" }\n]')?.length).toBe(2);
  expect(parsePatchList('[{"path":"/a"}]')).toBeNull();
  expect(parsePatchList('not json')).toBeNull();
});

// Expected results come from Mvu.parseMessage in SillyTavern.
test('replace sets, creating missing parents', () => {
  expect(apply([{ op: 'replace', path: '/w/day', value: 2 }]).w).toEqual({ day: 2, place: 'home', log: ['a', 'b'] });
  expect(apply([{ op: 'replace', path: '/q/r/s', value: 1 }]).q).toEqual({ r: { s: 1 } });
  expect((apply([{ op: 'replace', path: '/w/log/1', value: 'B' }]).w as { log: unknown }).log).toEqual(['a', 'B']);
});

test('delta adds to existing numbers, numeric strings included; missing is a no-op', () => {
  expect(apply([{ op: 'delta', path: '/c/love', value: 5 }]).c).toEqual({ love: 15 });
  expect(apply([{ op: 'delta', path: '/c/love', value: '5' }]).c).toEqual({ love: 15 });
  expect(apply([{ op: 'delta', path: '/c/hate', value: 3 }]).c).toEqual({ love: 10 });
});

test('add and insert: array index or append, otherwise set with parents', () => {
  expect((apply([{ op: 'add', path: '/w/log/1', value: 'm' }]).w as { log: unknown }).log).toEqual(['a', 'm', 'b']);
  expect((apply([{ op: 'insert', path: '/w/log/-', value: 'z' }]).w as { log: unknown }).log).toEqual(['a', 'b', 'z']);
  expect(apply([{ op: 'add', path: '/q/x', value: 1 }]).q).toEqual({ x: 1 });
});

test('remove deletes keys and array items; missing is a no-op', () => {
  expect(apply([{ op: 'remove', path: '/w/place' }]).w).toEqual({ day: 1, log: ['a', 'b'] });
  expect((apply([{ op: 'remove', path: '/w/log/0' }]).w as { log: unknown }).log).toEqual(['b']);
  expect(apply([{ op: 'remove', path: '/w/nope' }])).toEqual(base());
});

test('move takes the value out of from and sets it at to or path', () => {
  expect(apply([{ op: 'move', from: '/w/day', to: '/w/d2' }]).w).toEqual({ d2: 1, place: 'home', log: ['a', 'b'] });
  expect(apply([{ op: 'move', from: '/w/day', path: '/w/d3' }]).w).toEqual({ d3: 1, place: 'home', log: ['a', 'b'] });
});

test('a mixed block gives the same result as MVU', () => {
  const state: MvuData = { stat_data: { w: { day: 1, place: 'home', log: ['a'] }, c: { 'a.b': { love: 10 } } } };
  applyMessage(state, patch('[\n{ "op": "add", "path": "/w/log/-", "value": "b" }\n{ "op": "insert", "path": "/w/log/0", "value": "z" },\n{ "op": "add", "path": "/w/weather", "value": "rain" },\n{ "op": "delta", "path": "/c/a.b/love", "value": 5 },\n{ "op": "remove", "path": "/w/place" },\n{ "op": "replace", "path": "/w/missing", "value": 1 },\n{ "op": "move", "from": "/w/day", "to": "/w/d2" },\n{ "op": "replace", "path": "/w/day", "value": 2 }\n]'));
  expect(state.stat_data).toEqual({ w: { d2: 1, day: 2, log: ['z', 'a', 'b'], missing: 1, weather: 'rain' }, c: { 'a.b': { love: 15 } } });
});

test('ops are reported to COMMAND_PARSED as MVU names them', () => {
  const cmds = extractPatchCommands(patch([
    { op: 'replace', path: '/w/day', value: 2 }, { op: 'delta', path: '/c/love', value: 5 },
    { op: 'add', path: '/w/log/-', value: 'x' }, { op: 'remove', path: '/w/place' }, { op: 'move', from: '/w/day', to: '/w/d2' },
  ]));
  expect(cmds.map((c) => c.type)).toEqual(['set', 'add', 'insert', 'remove', 'move']);
  expect(cmds[0].args).toEqual(['["w"]["day"]', '2']);
  expect(cmds[2].args).toEqual(['["w"]["log"]', '"-"', '"x"']);
  expect(cmds.every((c) => c.reason === 'json_patch')).toBe(true);
});

test('the replay applies JSON Patch across messages', async () => {
  const snap = await computeVariablesSnapshot([
    { content: '<UpdateVariable><initvar>\nw:\n  day: 1\n</initvar></UpdateVariable>' },
    { content: patch([{ op: 'replace', path: '/w/day', value: 2 }]) },
    { content: patch([{ op: 'delta', path: '/w/day', value: 3 }]) },
  ]);
  expect(snap.stat_data).toEqual({ w: { day: 5 } });
});

test('patches inside thinking are ignored, and both formats keep text order', () => {
  expect(extractPatchCommands('<think><JSONPatch>[{"op":"replace","path":"/a","value":1}]</JSONPatch></think>')).toEqual([]);
  const cmds = messageCommands(`<UpdateVariable>_.set('w.day', 1, 3);\n${patch([{ op: 'replace', path: '/w/day', value: 4 }])}</UpdateVariable>`);
  expect(cmds.map((c) => c.type)).toEqual(['set', 'set']);
  expect(cmds[1].reason).toBe('json_patch');
  expect(applyPatchOp({}, { op: 'replace', path: '', value: 1 })).toBe(false);
});
