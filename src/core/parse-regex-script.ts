import type { RawRegexScript } from '../lumiverse/fetch-character';
import { classifyTrigger, type TriggerKind } from './classify-trigger';

export interface CompiledScript {
  id: string;
  scriptName: string;
  findRe: RegExp;
  replaceString: string;
  /**
   * Trigger classification — drives pipeline routing in inject-into-message
   * and tag-interceptor. See `classify-trigger.ts` for what each kind means
   * and why the old `isPlaceholder: boolean` was insufficient (Pacifica
   * surfaced the bug: paired-tag shape with no capture groups).
   */
  kind: TriggerKind;
  sourceIndex: number;
  /** Rendered by the host's own regex row: skipped at the top level, kept for nested expansion. */
  native?: boolean;
}

/**
 * Strip a markdown code fence wrapping the entire string.
 *
 * Tolerates:
 *  - optional language hint (case-insensitive: ```html, ```HTML, ```)
 *  - leading/trailing whitespace around the whole block
 *  - trailing whitespace on the opening line (after the language hint)
 *  - CRLF or LF line endings
 *
 * Pass-through (returns input unchanged) when:
 *  - no fence at all
 *  - opening fence with no matching close
 *  - any other shape we can't unambiguously unwrap
 */
const FENCE_RE = /^\s*```[A-Za-z]*[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```\s*$/;

export function stripCodeFence(s: string): string {
  if (!s) return s;
  const m = s.match(FENCE_RE);
  return m ? decodeCharRefs(m[1]) : s;
}

// SillyTavern renders the fenced block and JS-Slash-Runner reads it back with
// .text(), so character references in the code come out decoded (a script's
// '&lt;' string becomes '<'). Numeric and the common named ones are decoded;
// other named ones still decode wherever the frame parses them as HTML.
const NAMED_REFS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
export function decodeCharRefs(s: string): string {
  if (s.indexOf('&') === -1) return s;
  return s.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+));/g, (ref, dec: string, hex: string, name: string) => {
    if (name) return NAMED_REFS[name] ?? ref;
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ref;
  });
}

/**
 * Parse a JS-style regex literal `/pattern/flags` out of a card's findRegex
 * source. Some cards (e.g. ↦/↤-delimited capture scripts) author their
 * findRegex with the literal delimiters intact; passing such a string raw
 * to `new RegExp` makes the slashes part of the pattern and the regex
 * never matches anything.
 *
 * As in SillyTavern, the pattern runs to the last `/`, so an unescaped `/`
 * inside it (`</tag>`) is kept; escape sequences are preserved as-is.
 * Flags are validated against the JS-supported set; anything else falls
 * through to "not a literal" so we don't silently misinterpret a pattern
 * that happens to start with `/`.
 *
 * Returns `{ pattern, flags }` — `flags` is `''` when the input wasn't a
 * literal (caller treats the whole input as the pattern).
 */
export function parseRegexLiteral(s: string): { pattern: string; flags: string } {
  const m = s.match(/^\s*\/([\s\S]+)\/([gimsuy]*)\s*$/);
  if (!m || !m[1]) return { pattern: s, flags: '' };
  return { pattern: m[1], flags: m[2] };
}

/**
 * Merge user flags from a regex literal with the default `gs` Vishrun
 * relies on. `g` is required for `matchAll`-style scanning in the render
 * pipeline; `s` (dotAll) is needed so paired-tag scripts whose inner
 * content spans lines still match. Duplicates are deduped.
 */
export function mergeFlags(userFlags: string): string {
  const set = new Set<string>(['g', 's']);
  for (const f of userFlags) set.add(f);
  return Array.from(set).join('');
}

// Self-closing custom tags in a findRegex pattern: `<TAG/>`, `<TAG />`,
// `<TAG attr="val"/>`, or regex-written `<TAG\s*\/\s*>`, TAG uppercase-first.
const SELF_CLOSING_RE = /<([A-Z][a-zA-Z0-9_-]*)(\s[^>]*?)?(?:\\s\*|\s)*\\?\/(?:\\s\*)?>/g;

// Rewrite self-closing tags in the pattern to paired form so the compiled regex
// matches content after backend expansion (see expandSelfClosingTags).
export function rewriteSelfClosingToPaired(src: string): string | null {
  SELF_CLOSING_RE.lastIndex = 0;
  if (!SELF_CLOSING_RE.test(src)) return null;
  SELF_CLOSING_RE.lastIndex = 0;
  return src.replace(SELF_CLOSING_RE, (_m, tag: string, attrs: string | undefined) => `<${tag}${attrs ? attrs.trimEnd() : ''}></${tag}>`);
}

/**
 * Compile raw regex_scripts into a usable form.
 *  - Drops disabled scripts.
 *  - Drops `promptOnly` scripts. Those belong to SillyTavern's prompt
 *    pipeline (what reaches the LLM), not the display pipeline that
 *    Vishrun owns.
 *  - Drops scripts whose `placement` is set and excludes 2 (render-side).
 *  - Rewrites self-closing tag findRegex (`<TAG/>`) to paired form
 *    (`<TAG></TAG>`) so the tag interceptor pipeline can handle it.
 *  - Builds findRe with `new RegExp(pattern, flags)`.
 *  - Strips markdown code fence around replaceString.
 *  - Drops scripts whose findRegex fails to compile (with debug log).
 */
export function compileScripts(rawScripts: RawRegexScript[]): CompiledScript[] {
  const out: CompiledScript[] = [];
  for (let i = 0; i < rawScripts.length; i++) {
    const s = rawScripts[i];
    if (s.disabled) continue;
    if (s.promptOnly) continue;
    if (Array.isArray(s.placement) && !s.placement.includes(2)) continue;
    const src = s.findRegex;
    if (!src || typeof src !== 'string') continue;
    const replace = stripCodeFence(s.replaceString ?? '');

    const parsed = parseRegexLiteral(src);
    const pattern = rewriteSelfClosingToPaired(parsed.pattern) ?? parsed.pattern;
    const { flags } = parsed;
    let re: RegExp;
    try {
      re = new RegExp(pattern, mergeFlags(flags));
    } catch (err) {
      console.debug(`[vishrun] script "${s.scriptName ?? '(unnamed)'}" findRegex failed to compile:`, err);
      continue;
    }

    const kind = classifyTrigger(re);
    if (kind === 'unknown') {
      console.debug(
        `[vishrun] script "${s.scriptName ?? '(unnamed)'}" has unrecognized trigger shape ` +
        `(not placeholder, paired-tag, nor delimited-capture) — will not render. findRegex: ${src}`,
      );
    }

    out.push({
      id: s.id ?? `idx-${i}`,
      scriptName: s.scriptName ?? '(unnamed)',
      findRe: re,
      replaceString: replace,
      kind,
      sourceIndex: i,
    });
  }
  return out;
}
