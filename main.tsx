/* The assistant as a React app (EXPERIMENT "assistant", WEB-24): the entry.

   Loaded by Layout.astro only when the experiment is on. It takes over
   the inside of the panel (<aside id="assistant">), whose static content
   assistant.js has drawn until now; the panel itself stays that file's. */
import { createRoot } from 'react-dom/client';
import { Assistant } from './Assistant';

export function mount() {
  const panel = document.getElementById('assistant');
  if (!panel || !window.AssistantShell) return;
  createRoot(panel).render(<Assistant />);
}
