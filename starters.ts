/* The blank state: a question, no greeting, and the topics offered before
   the first question. On a case study they are about that piece.

   Kept apart from data.ts, and free of the page (no document, no window),
   because it is drawn twice: by Layout.astro into the page itself at build
   time, so the panel is complete before the app has loaded, and by the app
   (Assistant.tsx). Both must give the same markup. */

export interface Option { q: string; title: string; icon: string }

export const Q_SPECIAL = 'What\u2019s special about this one?';
export const Q_ROLE = 'What was his role?';
export const Q_AI = 'What has Cristian designed with AI?';
export const Q_SYSTEMS = 'Where has Cristian built design systems?';
export const Q_LED = 'Where has Cristian led design teams?';

/** `piece`: the title of the case study the visitor is on, if they are on one. */
export function starters(piece?: string): { title: string; options: Option[] } {
  if (piece) {
    return { title: 'Curious about ' + piece + '?', options: [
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
