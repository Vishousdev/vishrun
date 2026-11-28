import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { presetRpc } from '../preset-scripts/rpc';

// Widgets save files by clicking <a download> on data:/blob: links. Sandboxed
// frames cannot download, so the frame hands the bytes to the page, which
// stages them through Lumiverse's file transfers and downloads them natively.

export interface WidgetDownload { kind: 'vishrun-download'; name: string; mime: string; data: ArrayBuffer }

export function isWidgetDownload(p: unknown): p is WidgetDownload {
  const d = p as Partial<WidgetDownload> | null;
  return !!d && d.kind === 'vishrun-download' && typeof d.name === 'string' && typeof d.mime === 'string' && d.data instanceof ArrayBuffer;
}

// Lumiverse writes files in 1 MiB chunks; base64 keeps each under the 4 MiB message cap.
const CHUNK = 1024 * 1024;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

type Rpc = <T>(ctx: SpindleFrontendContext, op: string, args: Record<string, unknown>) => Promise<T>;

export async function saveWidgetDownload(ctx: SpindleFrontendContext, d: WidgetDownload, rpc: Rpc = presetRpc): Promise<void> {
  const files = (ctx as { files?: { download(fileId: string): void } }).files;
  if (!files) {
    console.warn('[vishrun] widget download needs Lumiverse file transfers');
    return;
  }
  const bytes = new Uint8Array(d.data);
  const fileId = await rpc<string>(ctx, 'file_start', { name: d.name, mime: d.mime, size: bytes.length });
  for (let at = 0; at < bytes.length; at += CHUNK) {
    await rpc(ctx, 'file_chunk', { fileId, offset: at, data: toBase64(bytes.subarray(at, at + CHUNK)) });
  }
  await rpc(ctx, 'file_finish', { fileId });
  files.download(fileId);
}

// Frame side: a download link click (user or script) posts the bytes instead.
export function downloadShim(): string {
  return `<script>(function(){
var sb=window.spindleSandbox;
if(!sb||typeof sb.postMessage!=='function')return;
var blobs=new Map(),make=URL.createObjectURL;
URL.createObjectURL=function(o){var u=make.apply(URL,arguments);if(o instanceof Blob)blobs.set(u,o);return u;};
function read(href){
  if(href.indexOf('data:')===0){
    var i=href.indexOf(','),meta=href.slice(5,i),body=href.slice(i+1);
    var mime=meta.split(';')[0]||'application/octet-stream',bytes;
    if(/;base64/i.test(meta)){var bin=atob(body);bytes=new Uint8Array(bin.length);for(var k=0;k<bin.length;k++)bytes[k]=bin.charCodeAt(k);}
    else bytes=new TextEncoder().encode(decodeURIComponent(body));
    return Promise.resolve({mime:mime,data:bytes.buffer});
  }
  var b=blobs.get(href);
  return b?b.arrayBuffer().then(function(d){return {mime:b.type||'application/octet-stream',data:d};}):null;
}
function save(a){
  if(!a.hasAttribute('download'))return false;
  var p=read(a.href||'');
  if(!p)return false;
  var name=a.getAttribute('download')||'download';
  p.then(function(r){sb.postMessage({kind:'vishrun-download',name:name,mime:r.mime,data:r.data});});
  return true;
}
var click=HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click=function(){if(!save(this))return click.apply(this,arguments);};
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');if(a&&save(a))e.preventDefault();},true);
})();</script>`;
}
