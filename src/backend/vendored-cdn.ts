import tailwind from '../vendor/cdn/tailwind-browser-4.1.18.js.txt';
import react from '../vendor/cdn/react-18.3.1.min.js.txt';
import reactDom from '../vendor/cdn/react-dom-18.3.1.min.js.txt';
import react17 from '../vendor/cdn/react-17.0.2.min.js.txt';
import reactDom17 from '../vendor/cdn/react-dom-17.0.2.min.js.txt';
import arco from '../vendor/cdn/arco-web-react-2.66.18.min.js.txt';
import babel from '../vendor/cdn/babel-standalone-7.26.10.min.js.txt';
import vue from '../vendor/cdn/vue-3.5.13.global.prod.js.txt';
import vueRouter from '../vendor/cdn/vue-router-4.6.4.global.prod.js.txt';
import emojiPicker from '../vendor/cdn/emoji-picker-element-1.26.3.bundle.js.txt';
import marked from '../vendor/cdn/marked-15.0.12.min.js.txt';
import html2canvas from '../vendor/cdn/html2canvas-1.4.1.min.js.txt';
import gsap from '../vendor/cdn/gsap-3.15.0.min.js.txt';
import pinia from '../vendor/cdn/pinia-3.0.4.iife.prod.js.txt';
import asyncWaitUntil from '../vendor/cdn/async-wait-until-2.0.31.iife.js.txt';
import { ESM_HOSTS, ESM_LIBS } from '../core/esm-imports';

// Cards load these from public CDNs; the host proxy no longer serves JavaScript,
// so Vishrun ships pinned builds and answers those URLs locally.

interface VendoredLib {
  id: string;
  hosts: ReadonlySet<string>;
  path: RegExp;
  body: string;
}

const PACKAGE_CDNS = new Set(['unpkg.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com']);

const LIBS: VendoredLib[] = [
  { id: 'tailwind', hosts: new Set(['cdn.tailwindcss.com']), path: /^\/(?:[\d.]+\/?)?$/, body: tailwind },
  { id: 'react', hosts: PACKAGE_CDNS, path: /\/react(?:@18(?:\.[\d.]+)?)?\/umd\/react\.(?:production\.min|development)\.js$|\/ajax\/libs\/react\/18[\d.]*\/umd\/react\.(?:production\.min|development)\.js$/, body: react },
  { id: 'react-dom', hosts: PACKAGE_CDNS, path: /\/react-dom(?:@18(?:\.[\d.]+)?)?\/umd\/react-dom\.(?:production\.min|development)\.js$|\/ajax\/libs\/react-dom\/18[\d.]*\/umd\/react-dom\.(?:production\.min|development)\.js$/, body: reactDom },
  { id: 'react@17', hosts: PACKAGE_CDNS, path: /\/react@17(?:\.[\d.]+)?\/umd\/react\.(?:production\.min|development)\.js$|\/ajax\/libs\/react\/17[\d.]*\/umd\/react\.(?:production\.min|development)\.js$/, body: react17 },
  { id: 'react-dom@17', hosts: PACKAGE_CDNS, path: /\/react-dom@17(?:\.[\d.]+)?\/umd\/react-dom\.(?:production\.min|development)\.js$|\/ajax\/libs\/react-dom\/17[\d.]*\/umd\/react-dom\.(?:production\.min|development)\.js$/, body: reactDom17 },
  { id: 'arco', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?@arco-design\/web-react(?:@2(?:\.[\d.]+)?)?\/dist\/arco(?:\.min)?\.js$/, body: arco },
  { id: 'babel', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?@babel\/standalone(?:@7[\d.]*)?\/babel(?:\.min)?\.js$|\/ajax\/libs\/babel-standalone\/7[\d.]*\/babel(?:\.min)?\.js$/, body: babel },
  { id: 'emoji-picker-element', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?emoji-picker-element(?:@(?:\^|%5E)?1(?:\.[\d.]+)?)?\/(?:index|picker)\.js$/i, body: emojiPicker },
  // Unversioned marked.min.js on these CDNs serves 15.x.
  { id: 'marked', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?marked(?:@(?:\^|%5E)?15(?:\.[\d.]+)?)?\/marked\.min\.js$|\/ajax\/libs\/marked\/15[\d.]*\/marked\.min\.js$/, body: marked },
  { id: 'html2canvas', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?html2canvas(?:@(?:\^|%5E)?1(?:\.[\d.]+)?)?\/dist\/html2canvas(?:\.min)?\.js$|\/ajax\/libs\/html2canvas\/1[\d.]*\/html2canvas(?:\.min)?\.js$/, body: html2canvas },
  // The project's own site serves the latest release, 1.4.1.
  { id: 'html2canvas', hosts: new Set(['html2canvas.hertzen.com']), path: /^\/dist\/html2canvas(?:\.min)?\.js$/, body: html2canvas },
  { id: 'vue', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?vue(?:@3(?:\.[\d.]+)?)?\/dist\/vue\.global(?:\.prod)?\.js$|\/ajax\/libs\/vue\/3[\d.]*\/vue\.global(?:\.prod)?(?:\.min)?\.js$/, body: vue },
  // ES module URLs (core/esm-imports.ts) answered with the global builds.
  ...ESM_LIBS.map((l) => ({ id: l.id, hosts: ESM_HOSTS, path: l.path, body: ({ gsap, pinia, 'async-wait-until': asyncWaitUntil } as Record<string, string>)[l.id] })),
  { id: 'vue-router', hosts: PACKAGE_CDNS, path: /\/(?:npm\/)?vue-router(?:@4(?:\.[\d.]+)?)?\/dist\/vue-router\.global(?:\.prod)?(?:\.min)?\.js$|\/ajax\/libs\/vue-router\/4[\d.]*\/vue-router\.global(?:\.prod)?(?:\.min)?\.js$/, body: vueRouter },
];

// The bundled body for a CDN URL, or null when the URL is not one we ship.
export function vendoredBodyFor(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.host.toLowerCase();
  for (const lib of LIBS) {
    if (lib.hosts.has(host) && lib.path.test(parsed.pathname)) return lib.body;
  }
  return null;
}

export function vendoredIdFor(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.host.toLowerCase();
    return LIBS.find((l) => l.hosts.has(host) && l.path.test(parsed.pathname))?.id ?? null;
  } catch {
    return null;
  }
}
