import { test, expect } from 'bun:test';
import { cardGreetings, greetingIndex, swipeGreeting } from './greetings';

test('the shown greeting is found by its text', () => {
  const g = cardGreetings({ firstMes: '【Profile】', alternateGreetings: ['A\r\nline', 'B'] });
  expect(greetingIndex('【Profile】', g)).toBe(0);
  expect(greetingIndex('A\nline ', g)).toBe(1);
  expect(greetingIndex('B', g)).toBe(2);
  expect(greetingIndex('edited', g)).toBe(-1);
  expect(cardGreetings(null)).toEqual([]);
});

test('an empty first_mes is dropped when there are alternates, as in SillyTavern', () => {
  expect(cardGreetings({ firstMes: '', alternateGreetings: ['Home', 'A'] })).toEqual(['Home', 'A']);
  expect(cardGreetings({ firstMes: null, alternateGreetings: ['Home'] })).toEqual(['Home']);
  expect(cardGreetings({ firstMes: '', alternateGreetings: [] })).toEqual(['']);
  expect(cardGreetings({ firstMes: 'F', alternateGreetings: ['A'] })).toEqual(['F', 'A']);
});

test('swipeGreeting picks the greeting for a swipe_id on message 0', () => {
  const g = ['Home', 'A', 'B'];
  expect(swipeGreeting({ message_id: 0, swipe_id: 2 }, g)).toBe('B');
  expect(swipeGreeting({ message_id: 0, swipe_id: 5 }, g)).toBeUndefined();
  expect(swipeGreeting({ message_id: 1, swipe_id: 1 }, g)).toBeUndefined();
  expect(swipeGreeting({ message_id: 0, swipe_id: 1, message: 'text' }, g)).toBeUndefined();
});

test('greetingIndex matches a greeting whose self-closing tags were expanded on save', () => {
  expect(greetingIndex('<Index></Index>', ['<Index/>', 'b'])).toBe(0);
  expect(greetingIndex('text <Bar a="1"></Bar>\r\n', ['x', 'text <Bar a="1"/>'])).toBe(1);
});
