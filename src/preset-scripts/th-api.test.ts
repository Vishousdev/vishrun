import { test, expect } from 'bun:test';
import { addListener, emit, type RuntimeState } from './th-api';

test('emit resolves after every listener has finished, even when one fails', async () => {
  const state = { listeners: new Map() } as unknown as RuntimeState;
  const done: string[] = [];
  addListener(state, 'ev', async () => { await new Promise((r) => setTimeout(r, 5)); done.push('slow'); });
  addListener(state, 'ev', () => { throw new Error('boom'); });
  addListener(state, 'ev', () => { done.push('fast'); });
  await emit(state, 'ev');
  expect(done.sort()).toEqual(['fast', 'slow']);
  await emit(state, 'none');
});
