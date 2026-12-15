import { test, expect } from 'bun:test';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { worldbookApi } from './worldbook-api';

function ctxWith(entries: unknown[]) {
  const ops: string[] = [];
  const handlers = new Set<(p: unknown) => void>();
  const ctx = {
    getActiveChat: () => ({ chatId: 'c1' }),
    onBackendMessage: (fn: (p: unknown) => void) => { handlers.add(fn); return () => handlers.delete(fn); },
    sendToBackend: (p: { requestId: string; op: string }) => {
      ops.push(p.op);
      const result = p.op === 'wb_entries' ? entries : { entries, created: [] };
      queueMicrotask(() => { for (const h of [...handlers]) h({ type: 'vr_preset_response', requestId: p.requestId, result }); });
    },
  } as unknown as SpindleFrontendContext;
  return { ctx, ops };
}

test('a replacement that is not an array is refused instead of emptying the book', async () => {
  const { ctx, ops } = ctxWith([]);
  const wb = worldbookApi(ctx);
  await expect(wb.updateWorldbookWith('Main', () => undefined)).rejects.toThrow('must be an array');
  await expect(wb.replaceWorldbook('Main', null)).rejects.toThrow('must be an array');
  expect(ops).toEqual(['wb_entries', 'wb_entries']);
});
