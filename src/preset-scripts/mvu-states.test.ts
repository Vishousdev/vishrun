import { expect, test } from 'bun:test';
import { messageData, messageIndex, mvuAt } from './mvu-states';

const changes = [
  { index: 0, data: { stat_data: { hp: 10 } } },
  { index: 3, data: { stat_data: { hp: 7 } } },
];

test('state at a message is the last change at or before it', () => {
  expect(mvuAt(changes, 0)?.stat_data).toEqual({ hp: 10 });
  expect(mvuAt(changes, 2)?.stat_data).toEqual({ hp: 10 });
  expect(mvuAt(changes, 9)?.stat_data).toEqual({ hp: 7 });
});

test('before the first change there is no state', () => {
  expect(mvuAt([{ index: 2, data: { stat_data: {} } }], 1)).toBeNull();
});

test('states are copies', () => {
  const a = mvuAt(changes, 0)!;
  (a.stat_data as { hp: number }).hp = 99;
  expect(mvuAt(changes, 0)?.stat_data).toEqual({ hp: 10 });
});

test('message ids follow JSR', () => {
  expect(messageIndex(undefined, 5, 3)).toBe(3);
  expect(messageIndex('latest', 5, 3)).toBe(3);
  expect(messageIndex(2, 5, 3)).toBe(2);
  expect(messageIndex(-1, 5, 3)).toBe(4);
  expect(messageIndex(5, 5, 3)).toBeNull();
  expect(messageIndex(-6, 5, 3)).toBeNull();
  expect(messageIndex('x', 5, 3)).toBeNull();
  expect(messageIndex('latest', 0, -1)).toBeNull();
});

test('message data is the MVU state, or {} while there is none', () => {
  expect(messageData(changes, 3)).toEqual({ stat_data: { hp: 7 } });
  expect(messageData([], 0)).toEqual({});
  expect(messageData([{ index: 0, data: { stat_data: {} } }], 2)).toEqual({});
});
