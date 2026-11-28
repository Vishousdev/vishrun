import { expect, test } from 'bun:test';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { downloadShim, isWidgetDownload, saveWidgetDownload } from './download-bridge';

test('a widget download is staged in 1 MiB chunks and downloaded natively', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const downloads: string[] = [];
  const ctx = { files: { download: (id: string) => downloads.push(id) } } as unknown as SpindleFrontendContext;
  const rpc = async <T,>(_c: SpindleFrontendContext, op: string, args: Record<string, unknown>) => {
    calls.push([op, args]);
    return (op === 'file_start' ? 'f1' : 0) as T;
  };
  const data = new Uint8Array(2.5 * 1024 * 1024).fill(7).buffer;
  await saveWidgetDownload(ctx, { kind: 'vishrun-download', name: 'shot.png', mime: 'image/png', data }, rpc);
  expect(calls.map(([op, a]) => op === 'file_chunk' ? `chunk@${a.offset}` : op)).toEqual(
    ['file_start', 'chunk@0', 'chunk@1048576', 'chunk@2097152', 'file_finish']);
  expect(calls[0][1]).toEqual({ name: 'shot.png', mime: 'image/png', size: 2621440 });
  expect(atob(calls[1][1].data as string).length).toBe(1048576);
  expect(downloads).toEqual(['f1']);
});

test('without Lumiverse file transfers nothing is sent', async () => {
  let sent = 0;
  const rpc = async <T,>() => { sent++; return '' as T; };
  await saveWidgetDownload({} as SpindleFrontendContext, { kind: 'vishrun-download', name: 'a', mime: 'x', data: new ArrayBuffer(1) }, rpc);
  expect(sent).toBe(0);
});

test('frame: a scripted <a download> click posts the bytes instead of downloading', async () => {
  const posted: unknown[] = [];
  const w = window as unknown as { spindleSandbox?: unknown };
  w.spindleSandbox = { postMessage: (m: unknown) => posted.push(m) };
  const original = HTMLAnchorElement.prototype.click;
  const makeUrl = URL.createObjectURL;
  try {
    new Function(downloadShim().replace(/^<script>|<\/script>$/g, ''))();
    const a = document.createElement('a');
    a.download = 'note.txt';
    a.href = 'data:text/plain;base64,aGk=';
    a.click();
    await Promise.resolve();
    expect(posted.length).toBe(1);
    const m = posted[0];
    expect(isWidgetDownload(m)).toBe(true);
    const d = m as { name: string; mime: string; data: ArrayBuffer };
    expect([d.name, d.mime, new TextDecoder().decode(d.data)]).toEqual(['note.txt', 'text/plain', 'hi']);
  } finally {
    HTMLAnchorElement.prototype.click = original;
    URL.createObjectURL = makeUrl;
    delete w.spindleSandbox;
  }
});
