/* What a chat is made of: a message, and what the app works out from one
   (the pages it names, its cards, its plain text), with what the assistant
   says when the AI cannot answer. What is the site's comes from config.ts. */

import { config, listed, type Card, type Proposal } from './config';

export interface Went { name: string; href: string }
export interface Message {
  from: 'user' | 'assistant';
  text?: string[];
  md?: string;
  read?: string | { title: string; path: string }[];
  image?: string;        // a pasted screenshot's thumbnail
  context?: { label: string; quote?: boolean; kind?: string }[];   // what went with the question: picked parts and selected text, as chips
  shotText?: string;     // its text, read once by the Worker
  links?: [string, string][];
  suggestions?: string[];
  see?: string[] | null;
  cards?: boolean;
  went?: Went | null;
  step?: string;         // what the assistant did besides reading, said above the answer
  rateable?: boolean;
  rating?: 'up' | 'down';
  rated?: boolean;
  offline?: boolean;
  id?: string | null;
}

export const here = () => location.pathname.replace(/\/?$/, '/');

export function blankState(): { title: string; proposals: Proposal[] } { return config().blank; }

/** Errors are sentences, followed by what the assistant knows offline. */
export function offline(kind: string, q: string): Message {
  const reset = new Date(); reset.setUTCHours(24, 0, 0, 0);
  const why = ({
    quota: 'I’ve used up today’s free AI answers; they come back at ' + reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' your time.',
    rate: 'That’s a lot of questions at once; give me a minute.',
  } as Record<string, string>)[kind] || 'I couldn’t reach the AI just now.';
  const written = config().answer;
  if (!written) return { from: 'assistant', offline: true, md: why };
  const a = written(q);
  return { from: 'assistant', offline: true, rateable: true, read: a.read, md: why + ' Here’s what I know offline.\n\n' + a.md, see: a.see, cards: a.cards, suggestions: a.suggestions };
}

// ---- what the assistant did: the step line above an answer ----
// Written answers name a page by its path; the Worker sends names.
export function readNames(r: Message['read']) {
  if (!r) return '';
  if (typeof r === 'string') return config().pageNames[r] || r;
  return listed(r.map((p) => p.title).filter(Boolean));
}

/** The site's cards an answer links to (or names, in `see`): at most
    three, in order, never the page the visitor is on. */
export function cardsFor(m: Message): Card[] {
  if (m.md === undefined || m.cards === false) return [];
  const all = config().cards;
  const md = m.md + (m.see || []).map((h) => ' [](' + h + ')').join('');
  const found: Card[] = [], re = /\]\((\/[^)\s#?]*?)\/?\)/g;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(md)) && found.length < 3) {
    const path = hit[1].replace(/\/?$/, '/');
    const p = all.find((x) => x.href === path);
    if (p && path !== here() && !found.includes(p)) found.push(p);
  }
  return found;
}

/** An answer as plain text, for the clipboard. */
export function plainOf(m: Message) {
  if (m.md === undefined) return (m.text || []).join('\n\n');
  return m.md
    .replace(/\[\^?([^\]]*)\]\((?:go:)?([^)\s]+)\)/g, (_all, t, u) => t + ' (' + new URL(u, location.origin).href + ')')
    .replace(/\*\*([^*]+)\*\*|\*([^*\n]+)\*/g, '$1$2')
    .replace(/^(\s*)[*•]\s+/gm, '$1- ')
    .trim();
}
