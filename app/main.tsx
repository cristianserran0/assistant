/* The assistant, started in a page:

     import { mount } from '…/main';
     const controls = mount(element, config, host);

   `element` is the space it is given (class "assistant"); config.ts says what
   it may be told, and host.ts what the page may do for it and gets back.

   The element may already hold the first screen (first.tsx), drawn when the
   page was built, with waiting.js looking after it. Taking over must then not
   cost the visitor anything: what they typed, the cursor's place in it, and a
   question already sent or picked are carried across. */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Assistant, inside } from './Assistant';
import { ask, newChat, playSpecimen, showSamples } from './store';
import { configure, type Config } from './config';
import { setHost, type Controls, type Host } from './host';

const VIEW = 'assistant-view';   // the draft and the chat's scroll, kept from page to page (Assistant.tsx)

export function mount(element: HTMLElement, site?: Partial<Config>, page?: Host): Controls {
  configure(site);
  setHost(page);
  const was = element.querySelector<HTMLTextAreaElement>('.assistant-prompt-input textarea');
  const typed = was ? was.value : '';
  const focused = !!was && document.activeElement === was;
  const caret = was ? [was.selectionStart, was.selectionEnd] : null;
  // waiting.js: a question picked, or "" for what was typed and sent
  const asked = element.getAttribute('data-asked');
  const sent = asked === '' && !!typed.trim();
  element.removeAttribute('data-asked');
  element.removeAttribute('data-waiting');
  if (typed) {
    // the input's own draft, where the app looks for it; a sent question is not a draft
    try {
      const view = JSON.parse(sessionStorage.getItem(VIEW) || '{}') || {};
      sessionStorage.setItem(VIEW, JSON.stringify({ ...view, draft: sent ? '' : typed }));
    } catch { /* no storage: the draft is lost, nothing else */ }
  }
  flushSync(() => { createRoot(element).render(<Assistant />); });
  const now = element.querySelector<HTMLTextAreaElement>('.assistant-prompt-input textarea');
  if (focused && now) {
    now.focus({ preventScroll: true });
    if (caret && !sent) now.setSelectionRange(caret[0], caret[1]);
  }
  if (sent) ask(typed); else if (asked) ask(asked);
  return {
    focus: () => inside.focus(),
    ask, newChat,
    quote: (text) => inside.quote(text),
    full: () => inside.full(),
    // (an open menu is the innermost layer: the browser closes it on the same key)
    escape: () => !!element.querySelector(':popover-open') || inside.escape(),
    shown: () => inside.shown(),
    play: playSpecimen,
    samples: showSamples,
  };
}
export type { Config, Controls, Host };
export type { Sample } from './store';
