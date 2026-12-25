/* The page around the assistant: what it may do for it (Host), and what it
   gets back (Controls). This is the whole of what the two know of each
   other; the words and data are config.ts.

     const controls = mount(element, config, host);

   Every part of Host is optional, and what is missing is not offered: with
   no close there is no Close button, with no pick no target button, with no
   rail the chats are in the header's menu. */
import type { Pick } from './store';
import type { Specimen } from './config';
import type { Sample } from './store';

/** A set of keys: as shown in a tooltip ("Esc"), and for aria-keyshortcuts ("Escape"). */
export interface Keys { show: string; aria: string }

export interface Host {
  /** Where the visitor is, sent with a question: "this" is what is in front
      of them. Null where the assistant has no knowledge of the page. */
  lookingAt?: () => { path: string; heading?: string } | null;

  /** Take the visitor to a place on the site ("/work/x/#section"), because
      they asked to be. Without it, the browser goes there. */
  goTo?: (href: string) => void;
  /** A link to a page of the site was followed in the conversation (`go`: one
      made to take them somewhere). True: the page has taken care of it.
      False, or without this, the browser follows it. */
  follow?: (href: string, link: { go: boolean }) => boolean;

  /** Let the visitor point at a part of the page. `done` gets what they
      picked, or null, and how: "escape", or "more" when there is more to come.
      Called again while picking, it ends. */
  pick?: (done: (found: Pick | null, how?: string) => void, byKeyboard: boolean) => void;

  /** Close the assistant: the space it sits in is the page's. */
  close?: () => void;
  /** The keys that close it, for the button's tooltip. */
  closeKeys?: Keys;

  /** An element of the page to draw the list of chats in, while it shows. */
  rail?: HTMLElement;

  /** May this visitor's questions and ratings be kept? Not without this. */
  recorded?: () => boolean;

  /** Passes the assistant's own icons, as raw SVG, through the page's
      Trusted Types policy, where it has one. Nothing a visitor or the model
      wrote ever goes this way. */
  html?: (svg: string) => string;
}

export interface Controls {
  /** Put the cursor in the prompt input. */
  focus: () => void;
  /** Ask a question, as if typed. False if it could not be asked now. `skill`
      names the one the site's server is to use for it (server/skills.js). */
  ask: (question: string, skill?: string) => boolean;
  newChat: () => void;
  /** Add text the visitor selected to the next question. */
  quote: (text: string) => void;
  /** Null while there is room for another quote, or else why not, in words. */
  full: () => string | null;
  /** Escape was pressed: closes the assistant's own menu or dialog. False if none is open. */
  escape: () => boolean;
  /** It was out of sight and now shows, or has another size. */
  shown: () => void;
  /** Play a written answer as the AI's, in a chat that is not kept. */
  play: (specimen: Specimen) => void;
  /** Show chats that are not the visitor's after theirs, to see a full list
      (20 at most). They are never stored. Null takes them away. */
  samples: (chats: Sample[] | null) => void;
}

let current: Host = {};
export const host = () => current;
export function setHost(page: Host = {}) { current = page; }

/* An icon passed through html() once: the same drawing is the same object. */
const drawn = new Map<string, string>();
export function safe(svg: string) {
  if (!drawn.has(svg)) drawn.set(svg, current.html ? current.html(svg) : svg);
  return drawn.get(svg)!;
}
