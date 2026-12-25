/* Finding words in the open chat (the find bar, Assistant.tsx): in the text as
   it reads on screen, whatever markup is inside it. "design system" is found
   when only "design" is bold. */
import { plain } from './store';

/** A place in a row of texts: from a character of one to a character of another. */
export type Place = [from: number, at: number, to: number, until: number];
const flat = (text: string) => plain(text).replace(/\s/g, ' ');

/** Where the words are, in texts that read as one line. */
export function places(texts: string[], search: string): Place[] {
  const looked = flat(search).trim().replace(/ +/g, ' ');
  if (!looked) return [];
  const all = flat(texts.join('')), out: Place[] = [];
  const spot = (i: number): [number, number] => {
    let n = 0;
    while (i >= texts[n].length) i -= texts[n++].length;
    return [n, i];
  };
  for (let i = all.indexOf(looked); i >= 0; i = all.indexOf(looked, i + looked.length)) {
    const [from, at] = spot(i), [to, last] = spot(i + looked.length - 1);
    out.push([from, at, to, last + 1]);
  }
  return out;
}

/** The same, in what an element shows. What is there only for a screen reader is left out. */
export function findIn(root: Element, search: string): Range[] {
  if (!search.trim()) return [];
  const out: Range[] = [], blocks = new Map<Element, Element | null>();
  // the box a text belongs to: texts in one box read on, those in two don't
  const blockOf = (el: Element): Element | null => {
    if (blocks.has(el)) return blocks.get(el)!;
    const { display } = getComputedStyle(el);
    const seen = el.checkVisibility({ visibilityProperty: true }) && !(display !== 'inline' && display !== 'contents' && (el as HTMLElement).offsetWidth <= 1);
    const block = !seen ? null : el === root || (display !== 'inline' && display !== 'contents') ? el : blockOf(el.parentElement!);
    blocks.set(el, block);
    return block;
  };
  let run: Text[] = [], box: Element | null = null;
  const end = () => {
    for (const [from, at, to, until] of places(run.map((t) => t.data), search)) {
      const range = document.createRange();
      range.setStart(run[from], at); range.setEnd(run[to], until);
      out.push(range);
    }
    run = [];
  };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) { if (n.nodeName === 'BR') end(); continue; }
    const block = blockOf(n.parentElement!);
    if (block !== box) { end(); box = block; }
    if (block && (n as Text).data) run.push(n as Text);
  }
  end();
  return out;
}

/** Marks them: all in one way, the one you are on in another. */
export function markFound(found: Range[], current: number) {
  if (typeof Highlight !== 'function' || !CSS.highlights) return;   // an older browser: counted and scrolled to, not marked
  CSS.highlights.delete('find'); CSS.highlights.delete('find-current');
  if (!found.length) return;
  CSS.highlights.set('find', new Highlight(...found.filter((_r, i) => i !== current)));
  CSS.highlights.set('find-current', new Highlight(found[current]));
}

/** Scrolls one into view, in the middle, unless it is well in view already. */
export function reveal(range: Range, log: HTMLElement) {
  const at = range.getBoundingClientRect(), box = log.getBoundingClientRect(), room = at.height * 2;
  // in something that scrolls sideways (a wide table), that first
  for (let el = range.startContainer.parentElement; el && el !== log; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue;
    const b = el.getBoundingClientRect();
    if (at.left < b.left || at.right > b.right) el.scrollLeft += (at.left + at.right - b.left - b.right) / 2;
  }
  if (at.top >= box.top + room && at.bottom <= box.bottom - room) return;
  log.scrollBy({ top: (at.top + at.bottom - box.top - box.bottom) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
