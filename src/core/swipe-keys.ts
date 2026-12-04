// Values kept per swipe index. When a swipe is deleted, later swipes move down
// one, so their entries move with them and the deleted one's entry goes.
export function shiftSwipeKeys<T>(bySwipe: Record<string, T>, deleted: number): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(bySwipe)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i === deleted) continue;
    out[String(i > deleted ? i - 1 : i)] = v;
  }
  return out;
}
