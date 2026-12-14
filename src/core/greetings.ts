// Lumiverse shows a greeting by rewriting message 0, so its swipe id stays 0.
// The greeting shown is found by matching the text against the card's
// greetings (first_mes, then alternate_greetings). Stored text has its
// self-closing tags expanded, so both sides are compared expanded.

import { expandSelfClosingTags } from './self-closing';

const norm = (s: unknown) => expandSelfClosingTags(String(s ?? '')).replace(/\r\n?/g, '\n').trim();

// SillyTavern drops an empty first_mes when the card has alternates, so the
// first alternate is swipe 0.
export function cardGreetings(card: { firstMes: string | null; alternateGreetings: string[] } | null): string[] {
  if (!card) return [];
  const all = [card.firstMes ?? '', ...card.alternateGreetings];
  return all.length > 1 && !all[0] ? all.slice(1) : all;
}

// Index of the greeting shown, or -1 when the text matches none (edited).
export function greetingIndex(content: unknown, greetings: string[]): number {
  const shown = norm(content);
  return greetings.findIndex((g) => norm(g) === shown);
}

// SillyTavern swipes of a message: message 0 holds the card greetings, with
// the one shown as swipe_id. Other messages have their own text only.
export function greetingSwipes(index: number, isUser: boolean, content: string, greetings: string[]): { swipe_id: number; swipes: string[] } {
  return index === 0 && !isUser && greetings.length > 1
    ? { swipe_id: greetingIndex(content, greetings), swipes: [...greetings] }
    : { swipe_id: 0, swipes: [content] };
}

// Greeting a setChatMessages entry selects with swipe_id on message 0, or
// undefined when the entry does not switch greetings.
export function swipeGreeting(entry: { message_id?: unknown; swipe_id?: unknown; message?: unknown }, greetings: string[]): string | undefined {
  if (Number(entry.message_id) !== 0 || typeof entry.message === 'string' || !Number.isInteger(entry.swipe_id)) return undefined;
  return greetings[entry.swipe_id as number];
}
