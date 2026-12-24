/* The assistant's chat as a React app: the entry.

   Loaded on every page by Layout.astro, which hands it this site's
   configuration (src/data/assistant-site.ts). It takes over the inside of the
   app (<aside id="assistant">), which until now showed the markup the
   page came with; the app itself is run by public/js/assistant-shell.js,
   which was there first.

   Taking over must not cost the visitor anything: what they typed into
   the page's own input, the cursor's place in it, and a question they
   already sent (shell.pending) are carried across. */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Assistant } from './Assistant';
import { ask } from './store';
import { configure, type Config } from './config';

const VIEW = 'guide-view';   // the draft and the chat's scroll, kept from page to page (Assistant.tsx)

/** `site`: what the site gives the assistant (config.ts). */
export function mount(site?: Partial<Config>) {
  configure(site);
  const app = document.getElementById('assistant');
  const shell = window.AssistantShell;
  if (!app || !shell) return;
  const was = app.querySelector<HTMLTextAreaElement>('.assistant-prompt-input textarea');
  const typed = was ? was.value : '';
  const focused = !!was && document.activeElement === was;
  const caret = was ? [was.selectionStart, was.selectionEnd] : null;
  // a topic picked from the blank state (its question), or what was typed and sent
  const picked = typeof shell.pending === 'string' ? shell.pending : '';
  const pending = shell.pending === true && !!typed.trim();
  shell.pending = false;
  if (typed) {
    // the input's own draft, where the app looks for it; a sent question is not a draft
    try {
      const view = JSON.parse(sessionStorage.getItem(VIEW) || '{}') || {};
      sessionStorage.setItem(VIEW, JSON.stringify({ ...view, draft: pending ? '' : typed }));
    } catch { /* no storage: the draft is lost, nothing else */ }
  }
  flushSync(() => { createRoot(app).render(<Assistant />); });
  const now = app.querySelector<HTMLTextAreaElement>('.assistant-prompt-input textarea');
  if (focused && now) {
    now.focus({ preventScroll: true });
    if (caret && !pending) now.setSelectionRange(caret[0], caret[1]);
  }
  if (pending) ask(typed); else if (picked) ask(picked);
}
