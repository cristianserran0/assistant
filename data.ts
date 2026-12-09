/* The assistant, as a React app (EXPERIMENT "assistant", WEB-24).

   This file: what the assistant knows without the AI. The room the visitor
   is in and the featured case studies (the #guide-data block Layout.astro
   writes), the topics offered before the first question, and the written
   answers it falls back on when the AI cannot answer. The same facts and
   words as public/js/assistant.js, which runs the assistant while the
   experiment is off: change both together until one of them goes. */

export interface Piece { slug: string; title: string; client: string; years: string; label: string; role: string; category: string; href: string; thumb?: string }
export interface Room { kind: string; title?: string; label?: string; facts?: { role: string; time?: string; platforms: string } }
export interface Went { name: string; href: string }
export interface Message {
  from: 'user' | 'assistant';
  text?: string[];
  md?: string;
  read?: string | { title: string; path: string }[];
  image?: string;        // a pasted screenshot's thumbnail
  shotText?: string;     // its text, read once by the Worker
  links?: [string, string][];
  suggestions?: string[];
  see?: string[] | null;
  cards?: boolean;
  went?: Went | null;
  rateable?: boolean;
  rating?: 'up' | 'down';
  rated?: boolean;
  offline?: boolean;
  id?: string | null;
}
export interface Specimen { question: string; answer: string; read?: unknown }

let data: { room: Room; pieces: Piece[]; specimens?: Record<string, Specimen> } = { room: { kind: 'other' }, pieces: [] };
try { data = JSON.parse(document.getElementById('guide-data')!.textContent || ''); } catch { /* no data: the assistant still answers through the AI */ }
export const room = data.room;
export const pieces = data.pieces;
export const specimens = data.specimens || {};
export const here = location.pathname.replace(/\/?$/, '/');

const byCategory = (re: RegExp) => pieces.filter((p) => re.test(p.category));
/** a, b, and c (two: a and b) */
export function listed(words: string[]) {
  if (words.length < 3) return words.join(' and ');
  return words.slice(0, -1).join(', ') + ', and ' + words[words.length - 1];
}
export const client = (p: Piece) => p.client.replace(/^Globant \+ /, '');

// ---- the topics offered before the first question ----
const Q_SPECIAL = 'What’s special about this one?';
const Q_ROLE = 'What was his role?';
const Q_NOW = 'What is Cristian doing now?';
const Q_AI = 'What has Cristian designed with AI?';
const Q_SYSTEMS = 'Where has Cristian built design systems?';
const Q_LED = 'Where has Cristian led design teams?';
const STARTERS = [Q_AI, Q_SYSTEMS, Q_LED];
// (this site has a design system too, but it is no client's)
const systems = byCategory(/design system/i).filter((p) => p.slug !== 'this-site');
const led = byCategory(/leadership|operations/i);

export interface Option { q: string; title: string; icon: string }
export function blankState(): { title: string; options: Option[] } {
  if (room.kind === 'piece') {
    return { title: 'Curious about ' + room.title + '?', options: [
      { q: Q_SPECIAL, title: 'Why it matters', icon: 'sparkle' },
      { q: Q_ROLE, title: 'His role', icon: 'about' },
    ] };
  }
  return { title: 'What would you like to know?', options: [
    { q: Q_AI, title: 'AI products', icon: 'sparkle' },
    { q: Q_SYSTEMS, title: 'Design systems', icon: 'layers' },
    { q: Q_LED, title: 'Leading teams', icon: 'people' },
  ] };
}

// ---- written answers, in priority order (markdown, like the AI's) ----
type Written = { read?: string; md: string; see?: string[] | null; cards?: boolean; suggestions?: string[] };
// A list of case studies: linked when there are more than the three cards
// an answer shows; otherwise named, with the cards as the way in.
function pieceList(list: Piece[]) {
  const linked = list.length > 3;
  return list.map((p) => '- ' + (linked ? '[' + p.title + '](' + p.href + ')' : '**' + p.title + '**') + ', ' + client(p)).join('\n');
}
const pages = (list: Piece[]) => (list.length > 3 ? null : list.map((p) => p.href));
const NOW: Written = { read: '/',
  md: 'Cristian is **Head of Design at JustRelate**, in Munich, since December 2024, and is **looking for his next role**. There he:\n\n' +
      '- **Built and led the design team**, reporting directly to the CEO\n' +
      '- **Envisioned one platform** around JR Home\n' +
      '- **Led JR Coworker**, a multi-level AI assistant, from the website through the platform into each product\n\n' +
      'The rest is in his [CV](/).' };
const AI: Written = { read: '/',
  md: 'Two things: one at work, and the one you are using now.\n\n' +
      '- **JR Coworker**, at JustRelate: a multi-level AI assistant that helps people from the website, through the platform, and into each product.\n' +
      '- **This assistant**: it answers from the site’s own text, on a free AI model, and shows what it read.\n\n' +
      'How the assistant is made is in [This site](/work/this-site/).' };
const ANSWERS: (Written & { match: RegExp })[] = [
  { match: /\b(site|token|tokens|css|styleguide|code|stack|guide|agent|assistant)\b/i, read: '/work/this-site/',
    md: 'Cristian designed this site as a **small product**:\n\n' +
        '- **One token source** for colour, type, space, and effects; a build check fails on any value set anywhere else.\n' +
        '- **The markup says what things are**; the styles decide how they look.\n' +
        '- **This assistant** answers from the site’s own text, on a free AI model.\n\n' +
        'The full story is in [This site](/work/this-site/).' },
  { match: /\b(justrelate|coworker|head of design|current|currently|now)\b/i, read: NOW.read, md: NOW.md },
  { match: /\b(work|project|projects|case|portfolio|design system|design systems|kaia|openbank|google)\b/i, read: '/',
    md: 'Cristian’s featured work, each with its own case study:\n\n' + pieceList(pieces), see: pages(pieces), cards: pieces.length <= 3 },
  { match: /\b(contact|email|mail|hire|linkedin|reach|talk)\b/i, read: '/contact/',
    md: 'The quickest way to reach Cristian is **LinkedIn**; **email** works too. Both are on [Contact](/contact/).' },
  { match: /\b(cv|resume|career|experience|years|skills|background|who|what does|about)\b/i, read: '/',
    md: 'Cristian is a product designer with **17+ years** of experience.\n\n' +
        '- **Focus**: product design, design systems, and design leadership\n' +
        '- **Background**: visual and UI design\n' +
        '- **Before JustRelate**: the Kinetic Design System at Kaia Health, and Google, Disney, and Openbank through Globant\n\n' +
        'The rest is in his [CV](/).' },
];
const FALLBACK = 'Without the AI I only know a few things: Cristian’s work, his CV, how to contact him, and how this site is built. These I can answer:';

/** What the assistant can say without the AI. */
export function answer(q: string): Written {
  const t = q.trim();
  if (room.kind === 'piece' && room.facts) {
    if (t === Q_SPECIAL) return { md: room.label || '' };
    if (t === Q_ROLE || /\b(role|team|time|how long|platform)/i.test(t))
      return { md: 'On ' + room.title + ', Cristian’s role was **' + room.facts.role + '**.\n\n' +
        (room.facts.time ? '- **Time on it**: ' + room.facts.time + '\n' : '') + '- **Platforms**: ' + room.facts.platforms };
  }
  if (t === Q_NOW) return NOW;
  if (t === Q_AI) return AI;
  if (t === Q_SYSTEMS && systems.length) return { read: '/', md: 'Cristian has built design systems **from the ground up** at ' + listed(systems.map(client).map((c) => '**' + c + '**')) + ':\n\n' + pieceList(systems), see: pages(systems) };
  if (t === Q_LED && led.length) return { read: '/', md: 'Where Cristian **led teams** and set up how design works:\n\n' + pieceList(led), see: pages(led) };
  for (const a of ANSWERS) if (a.match.test(t)) return { read: a.read, md: a.md, see: a.see, cards: a.cards };
  return { md: FALLBACK, suggestions: STARTERS };
}

/** Errors are sentences, followed by what the assistant knows offline. */
export function offline(kind: string, q: string): Message {
  const reset = new Date(); reset.setUTCHours(24, 0, 0, 0);
  const why = ({
    quota: 'I’ve used up today’s free AI answers; they come back at ' + reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' your time.',
    rate: 'That’s a lot of questions at once; give me a minute.',
  } as Record<string, string>)[kind] || 'I couldn’t reach the AI just now.';
  const a = answer(q);
  return { from: 'assistant', offline: true, rateable: true, read: a.read, md: '*' + why + ' Here’s what I know offline.*\n\n' + a.md, see: a.see, cards: a.cards, suggestions: a.suggestions };
}

// ---- what the assistant did: the step line above an answer ----
// Written answers name a page by its path; the Worker sends names.
const PAGE_NAMES: Record<string, string> = { '/': 'Home', '/about/': 'About', '/contact/': 'Contact', '/work/this-site/': 'This site' };
export function readNames(r: Message['read']) {
  if (!r) return '';
  if (typeof r === 'string') return PAGE_NAMES[r] || r;
  return listed(r.map((p) => p.title).filter(Boolean));
}

/** The case studies an answer links to (or names, in `see`): at most
    three, in order, never the page the visitor is on. */
export function cardsFor(m: Message): Piece[] {
  if (m.md === undefined || m.cards === false) return [];
  const md = m.md + (m.see || []).map((h) => ' [](' + h + ')').join('');
  const found: Piece[] = [], re = /\]\((\/work\/[^)\s#?]+?)\/?\)/g;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(md)) && found.length < 3) {
    const path = hit[1] + '/';
    const p = pieces.find((x) => x.href === path);
    if (p && path !== here && !found.includes(p)) found.push(p);
  }
  return found;
}

/** An answer as plain text, for the clipboard. */
export function plainOf(m: Message) {
  if (m.md === undefined) return (m.text || []).join('\n\n');
  return m.md
    .replace(/\[([^\]]*)\]\((?:go:)?([^)\s]+)\)/g, (_all, t, u) => t + ' (' + new URL(u, location.origin).href + ')')
    .replace(/\*\*([^*]+)\*\*|\*([^*\n]+)\*/g, '$1$2')
    .replace(/^(\s*)[*•]\s+/gm, '$1- ')
    .trim();
}
