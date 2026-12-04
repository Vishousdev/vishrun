import { expect, test } from 'bun:test';
import { createKeyedQueue } from './keyed-queue';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('tasks for one key run one after another', async () => {
  const run = createKeyedQueue();
  const log: string[] = [];
  const a = run('m1', async () => { log.push('a start'); await tick(); log.push('a end'); });
  const b = run('m1', async () => { log.push('b start'); log.push('b end'); });
  await Promise.all([a, b]);
  expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
});

test('other keys are not delayed', async () => {
  const run = createKeyedQueue();
  const log: string[] = [];
  const a = run('m1', async () => { await tick(); log.push('m1'); });
  const b = run('m2', async () => { log.push('m2'); });
  await Promise.all([a, b]);
  expect(log).toEqual(['m2', 'm1']);
});

test('a failed task does not stop the next one', async () => {
  const run = createKeyedQueue();
  const failed = run('m1', async () => { throw new Error('x'); });
  const next = run('m1', async () => 'ok');
  await expect(failed).rejects.toThrow('x');
  expect(await next).toBe('ok');
});
