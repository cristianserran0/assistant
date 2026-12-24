/* What a site gives the assistant.

   The app in this folder knows nothing of the site it is on: no page, no
   name, no address. Everything of the site's comes in here, once, through
   mount(site) (main.tsx). Every part is optional: with none, the assistant
   still asks the AI and shows its answers, with no topics, no cards, no
   icons, and nothing to say when the AI cannot answer.

   Nothing in this folder imports from outside it (scripts/check-assistant.mjs
   fails the build if one does). The assistant around the app is the site's too:
   its markup, its styles, and window.AssistantShell. */

/** A prompt proposal: a question the assistant offers. (What the visitor
    sends is a prompt, and where they write it is the prompt input.) Under an
    answer they travel as "suggestions", the name in the stream's header and in
    the chats visitors have saved. */
export interface Proposal { q: string; icon: string }
/** A page an answer may show as a card under it, when it links to it. */
export interface Card { href: string; title: string; sub?: string; thumb?: string }
/** An answer written by hand (markdown, like the AI's). */
export interface Written { read?: string | { title: string; path: string }[]; md: string; see?: string[] | null; cards?: boolean; suggestions?: string[] }
/** A written answer played as the AI's, for testing. */
export interface Specimen { question: string; answer: string; read?: unknown; suggestions?: string[] }

export interface Config {
  /** Where the questions, the screenshots, and the ratings go. */
  endpoints: { ask: string; image: string; feedback: string };
  /** The input's placeholder once a chat has begun. */
  placeholder: string;
  /** The blank state: a title, and the questions under it. */
  blank: { title: string; proposals: Proposal[] };
  /** Drawings by name, as raw SVG content (24 x 24). */
  icons: Record<string, { outline: string; filled?: string }>;
  /** Addresses outside the site an answer may link to. Pages of the site
      itself ("/…") always may; anything else shows as plain text. */
  links: RegExp | null;
  /** The pages shown as cards under an answer that links to them. */
  cards: Card[];
  /** What the assistant says when the AI cannot answer. */
  answer: ((question: string) => Written) | null;
  /** Names for the pages a written answer says it read, by path. */
  pageNames: Record<string, string>;
  specimens: Record<string, Specimen>;
}

const defaults: Config = {
  endpoints: { ask: '/api/ask', image: '/api/image', feedback: '/api/feedback' },
  placeholder: 'Ask a question',
  blank: { title: 'What would you like to know?', proposals: [] },
  icons: {},
  links: null,
  cards: [],
  answer: null,
  pageNames: {},
  specimens: {},
};
let current = defaults;
export const config = () => current;
export function configure(site: Partial<Config> = {}) {
  current = { ...defaults, ...site, endpoints: { ...defaults.endpoints, ...site.endpoints } };
}

/** a, b, and c (two: a and b) */
export function listed(words: string[]) {
  if (words.length < 3) return words.join(' and ');
  return words.slice(0, -1).join(', ') + ', and ' + words[words.length - 1];
}
