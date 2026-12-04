import { test, expect } from 'bun:test';
import { computeMessageStates, computeVariablesSnapshot, savedMvuOf } from './mvu-parser';

const INIT = '<UpdateVariable><initvar>\na:\n  hp: 10\n  mp: 5\n</initvar></UpdateVariable>';
const hp = (n: number) => `<UpdateVariable>_.add('a.hp', ${n});</UpdateVariable>`;
const saved = (bySwipe: Record<string, unknown>) => ({ vishrun: { mvu: bySwipe } });

test('saved values replace the result of their message and later replies build on them', async () => {
  const snap = await computeVariablesSnapshot([
    { content: INIT, index_in_chat: 0 },
    { content: hp(1), swipes: [hp(1)], swipe_id: 0, metadata: saved({ 0: { stat_data: { a: { hp: 50, mp: 5 } } } }) },
    { content: hp(2) },
  ]);
  expect(snap.stat_data).toEqual({ a: { hp: 52, mp: 5 } });
});

test('saved values belong to one swipe; another swipe replays its text', async () => {
  const snap = await computeVariablesSnapshot([
    { content: INIT },
    { content: '', swipes: [hp(1), hp(3)], swipe_id: 1, metadata: saved({ 0: { stat_data: { a: { hp: 99 } } } }) },
  ]);
  expect(snap.stat_data).toEqual({ a: { hp: 13, mp: 5 } });
});

test('saved values win over a hand edit of the same message', async () => {
  const snap = await computeVariablesSnapshot([
    { content: INIT },
    { content: hp(1000), metadata: saved({ 0: { stat_data: { a: { hp: 7, mp: 5 } } } }) },
  ]);
  expect(snap.stat_data.a).toEqual({ hp: 7, mp: 5 });
});

test('without saved values the result is unchanged', async () => {
  const msgs = [{ content: INIT }, { content: hp(1) }, { content: 'plain' }, { content: hp(2), metadata: { other: { mvu: { 0: { stat_data: {} } } } } }];
  expect((await computeVariablesSnapshot(msgs)).stat_data).toEqual({ a: { hp: 13, mp: 5 } });
});

test('message states list only the messages that change the state', async () => {
  const changes = await computeMessageStates([
    { content: INIT }, { content: 'no markup' }, { content: hp(1) }, { content: 'still nothing' },
  ]);
  expect(changes.map((c) => c.index)).toEqual([0, 2]);
  expect(changes[1].data.stat_data).toEqual({ a: { hp: 11, mp: 5 } });
});

test('the first message carries the seed even without markup', async () => {
  const changes = await computeMessageStates([{ content: 'greeting' }, { content: 'reply' }], undefined, { a: { hp: 1 } });
  expect(changes).toEqual([{ index: 0, data: { stat_data: { a: { hp: 1 } } } }]);
});

test('markup that changes nothing adds no entry', async () => {
  const changes = await computeMessageStates([
    { content: INIT }, { content: "<UpdateVariable>_.set('a.hp', 10, 10);</UpdateVariable>" }, { content: "<UpdateVariable>_.set('missing', 1, 2);</UpdateVariable>" },
  ]);
  expect(changes.map((c) => c.index)).toEqual([0]);
});

test('message states are copies, not shared with the replay', async () => {
  const changes = await computeMessageStates([{ content: INIT }, { content: hp(1) }]);
  expect(changes[0].data.stat_data).toEqual({ a: { hp: 10, mp: 5 } });
});

test('savedMvuOf ignores malformed entries', () => {
  expect(savedMvuOf({ metadata: saved({ 0: 'x' }) })).toBeNull();
  expect(savedMvuOf({ metadata: saved({ 0: { other: 1 } }) })).toBeNull();
  expect(savedMvuOf({ swipe_id: 2, metadata: saved({ 2: { stat_data: { b: 1 } } }) })?.stat_data).toEqual({ b: 1 });
});
