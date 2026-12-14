// Widgets built for JS-Slash-Runner may import CDN libraries as ES modules
// (`import {gsap} from 'https://cdn.jsdelivr.net/npm/gsap@3/+esm'`). Widget
// sandboxes only run inline scripts, so for the libraries Vishrun bundles the
// import is answered by the library's global build: the statement becomes a
// read of that global, and a `<script src>` for the same URL goes before the
// module, which the external-script step serves from the bundled copy.

export const ESM_HOSTS: ReadonlySet<string> = new Set(['cdn.jsdelivr.net', 'testingcf.jsdelivr.net']);

export interface EsmLib {
  id: string;
  path: RegExp;
  /** Object holding the named exports once the global build has run. */
  named: string;
  /** Value of the default export. */
  default: string;
}

export const ESM_LIBS: readonly EsmLib[] = [
  // The UMD build puts its exports on window.
  { id: 'gsap', path: /^\/npm\/gsap@3(?:\.[\d.]+)?\/\+esm$/, named: 'window', default: 'window.gsap' },
  { id: 'pinia', path: /^\/npm\/pinia@3(?:\.[\d.]+)?\/\+esm$/, named: 'window.Pinia', default: 'window.Pinia' },
  { id: 'async-wait-until', path: /^\/npm\/async-wait-until@2(?:\.[\d.]+)?\/\+esm$/, named: 'window.asyncWaitUntil', default: 'window.asyncWaitUntil.default' },
];

export function esmLibFor(url: string): EsmLib | null {
  try {
    const u = new URL(url);
    if (!ESM_HOSTS.has(u.host.toLowerCase())) return null;
    return ESM_LIBS.find((l) => l.path.test(u.pathname)) ?? null;
  } catch {
    return null;
  }
}

const MODULE_RE = /(<script\b[^>]*\btype\s*=\s*["']module["'][^>]*>)([\s\S]*?)(<\/script>)/gi;
const IMPORT_RE = /\bimport\s*(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\}|\*\s*as\s+([\w$]+))?\s*from\s*(['"])(https?:\/\/[^'"]+)\4\s*;?/g;

function bindings(lib: EsmLib, def: string | undefined, named: string | undefined, ns: string | undefined): string {
  const out: string[] = [];
  if (def) out.push(`${def}=${lib.default}`);
  if (ns) out.push(`${ns}=${lib.named}`);
  for (const spec of (named ?? '').split(',')) {
    const m = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(spec);
    if (!m) continue;
    out.push(`${m[2] ?? m[1]}=${m[1] === 'default' ? lib.default : `${lib.named}.${m[1]}`}`);
  }
  return out.length ? `const ${out.join(',')};` : '';
}

export function rewriteEsmImports(html: string): string {
  if (html.indexOf('+esm') === -1) return html;
  return html.replace(MODULE_RE, (full, open: string, body: string, close: string) => {
    const urls: string[] = [];
    const next = body.replace(IMPORT_RE, (stmt, def: string | undefined, named: string | undefined, ns: string | undefined, _q: string, url: string) => {
      const lib = esmLibFor(url);
      if (!lib) return stmt;
      if (!urls.includes(url)) urls.push(url);
      return bindings(lib, def, named, ns);
    });
    if (!urls.length) return full;
    return urls.map((u) => `<script src="${u}"></script>`).join('') + open + next + close;
  });
}
