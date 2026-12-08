// JS-Slash-Runner styles .char-avatar / .user-avatar (and the _ forms) in
// every widget frame with the card and persona avatars. Frames only load
// data:/blob: images, so each avatar is read once through an <img>, kept as
// one blob: URL and shared by every frame. Widgets that do not use the
// classes load nothing.

import type { SpindleFrontendContext } from 'lumiverse-spindle-types';

const CHAR_RE = /(?<![\w-])char[-_]avatar(?![\w-])/;
const USER_RE = /(?<![\w-])user[-_]avatar(?![\w-])/;

export function avatarClasses(html: string): { char: boolean; user: boolean } {
  return { char: CHAR_RE.test(html), user: USER_RE.test(html) };
}

export function avatarRules(charUrl: string | null, userUrl: string | null): string {
  const rules: string[] = [];
  if (userUrl) rules.push(`.user_avatar,.user-avatar{background-image:url('${userUrl}')}`);
  if (charUrl) rules.push(`.char_avatar,.char-avatar{background-image:url('${charUrl}')}`);
  return rules.length ? `<style>${rules.join('')}</style>` : '';
}

// Same-origin image, so the canvas is not tainted.
function loadAsBlobUrl(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d')?.drawImage(img, 0, 0);
        canvas.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/webp', 0.9);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// One entry per kind: a new character or persona replaces (and frees) the old one.
const cache = new Map<'char' | 'user', { src: string; url: Promise<string | null> }>();

function avatarUrl(kind: 'char' | 'user', src: string): Promise<string | null> {
  const hit = cache.get(kind);
  if (hit?.src === src) return hit.url;
  if (hit) void hit.url.then((u) => { if (u) URL.revokeObjectURL(u); });
  const url = loadAsBlobUrl(src);
  cache.set(kind, { src, url });
  return url;
}

function activePersonaId(ctx: SpindleFrontendContext): string | null {
  try {
    const id = (ctx as unknown as { state?: { get(id: string): unknown } }).state?.get('persona.activeId');
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

export async function avatarStyle(html: string, characterId: string | null, ctx: SpindleFrontendContext): Promise<string> {
  const used = avatarClasses(html);
  const personaId = used.user ? activePersonaId(ctx) : null;
  const [charUrl, userUrl] = await Promise.all([
    used.char && characterId ? avatarUrl('char', `/api/v1/characters/${encodeURIComponent(characterId)}/avatar?size=lg`) : null,
    personaId ? avatarUrl('user', `/api/v1/personas/${encodeURIComponent(personaId)}/avatar?size=lg`) : null,
  ]);
  return avatarRules(charUrl, userUrl);
}
