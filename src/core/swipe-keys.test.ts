import { expect, test } from 'bun:test';
import { shiftSwipeKeys } from './swipe-keys';

test('entries after the deleted swipe move down one', () => {
  expect(shiftSwipeKeys({ 0: 'a', 1: 'b', 3: 'd' }, 1)).toEqual({ 0: 'a', 2: 'd' });
});

test('entries before the deleted swipe stay', () => {
  expect(shiftSwipeKeys({ 0: 'a', 1: 'b' }, 5)).toEqual({ 0: 'a', 1: 'b' });
});

test('malformed keys are dropped', () => {
  expect(shiftSwipeKeys({ x: 'a', '-1': 'b', 2: 'c' }, 0)).toEqual({ 1: 'c' });
});
