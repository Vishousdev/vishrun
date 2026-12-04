import { api } from './common';
import { createKeyedQueue } from '../core/keyed-queue';
import { shiftSwipeKeys } from '../core/swipe-keys';
import type { MvuData } from '../core/mvu-data';

// Vishrun's own metadata entry on a message holds several keys (st_extra,
// mvu). A write replaces the whole entry, so each change reads the entry,
// edits its key and writes it back. Changes run one batch at a time per chat,
// with one read of the chat per batch.

type Entry = Record<string, unknown>;
// Returns the new entry, or null to leave the message untouched.
export type EntryChange = (entry: Entry, swipeId: number) => Entry | null;

const isObj = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);
const queue = createKeyedQueue();

export function updateOwnEntries(chatId: string, changes: [messageId: string, change: EntryChange][]): Promise<void> {
  return queue(chatId, async () => {
    if (changes.length === 0) return;
    const messages = await api.chat.getMessages(chatId, { light: true, includeExtra: false, ownMetadataOnly: true });
    const byId = new Map(messages.map((m) => [m.id, m]));
    for (const [messageId, change] of changes) {
      const msg = byId.get(messageId);
      if (!msg) continue;
      const own = (msg.metadata as Entry | undefined)?.vishrun;
      const next = change(isObj(own) ? { ...own } : {}, typeof msg.swipe_id === 'number' ? msg.swipe_id : 0);
      if (next) await api.chat.updateMessage(chatId, messageId, { ownMetadata: Object.keys(next).length ? next : null });
    }
  });
}

// Mvu.replaceMvuData for the message's current swipe, as ST writes
// variables[swipe_id]; read back by the replay.
export function saveMvuData(chatId: string, messageId: string, data: MvuData): Promise<void> {
  return updateOwnEntries(chatId, [[messageId, (e, swipeId) => ({ ...e, mvu: { ...(isObj(e.mvu) ? e.mvu : {}), [String(swipeId)]: data } })]]);
}

// Saved values are keyed by swipe index, so a deleted swipe renumbers them.
export function installSavedSwipeShift(): void {
  api.on('MESSAGE_SWIPED', (p) => {
    if (p.action !== 'deleted' || typeof p.swipeId !== 'number' || !p.message?.id) return;
    void updateOwnEntries(p.chatId, [[p.message.id, (e) => (isObj(e.mvu) ? { ...e, mvu: shiftSwipeKeys(e.mvu, p.swipeId) } : null)]])
      .catch((err) => console.warn('[vishrun] saved values after swipe delete', err));
  });
}
