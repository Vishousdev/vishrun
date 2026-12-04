import type { MvuData } from '../core/mvu-data';
import type { MvuStateChange } from '../backend/mvu-parser';

export type { MvuStateChange };

// JSR's message_id: undefined or 'latest' is the last non-system message,
// a negative number counts from the end. Null when out of range.
export function messageIndex(id: unknown, count: number, latest: number): number | null {
  if (id === undefined || id === 'latest') return latest >= 0 ? latest : null;
  const n = Number(id);
  if (!Number.isInteger(n) || n < -count || n >= count) return null;
  return n < 0 ? count + n : n;
}

// MVU state at message `index`: the last change at or before it, copied.
export function mvuAt(changes: MvuStateChange[], index: number): MvuData | null {
  let found: MvuStateChange | null = null;
  for (const c of changes) {
    if (c.index > index) break;
    found = c;
  }
  return found ? structuredClone(found.data) : null;
}
