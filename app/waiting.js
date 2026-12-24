/* While the assistant's app loads, its first screen (first.tsx) already takes
   what the visitor does. A plain script, to run right after the element, not
   deferred:

     <aside class="assistant" data-waiting> … first screen … </aside>
     <script src="…/waiting.js"></script>

   What it notes is left on the element for mount() (main.tsx), which takes
   over and removes data-waiting:
     data-asked=""       what is in the input was sent
     data-asked="…"      this question was picked */
(function () {
  var app = document.querySelector('.assistant[data-waiting]');
  if (!app) return;
  function waiting() { return app.hasAttribute('data-waiting'); }
  var input = app.querySelector('.assistant-prompt-input textarea'), blank = app.querySelector('.assistant-empty');

  // A chat is open from an earlier page: the blank state would show for a
  // moment in its place, so it is hidden until the app draws the chat. The
  // input then says what it says in a chat. (The keys are store.ts's.)
  try {
    var current = sessionStorage.getItem('agent-current');
    var open = current && (JSON.parse(sessionStorage.getItem('agent-chats')) || []).filter(function (c) { return c.id === current; })[0];
    if (open && open.messages && open.messages.length) {
      if (blank) blank.hidden = true;
      if (input) input.placeholder = input.getAttribute('data-placeholder-chat') || input.placeholder;
    }
  } catch (e) {}

  app.addEventListener('keydown', function (e) {
    if (!waiting() || e.target !== input || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (input.value.trim()) app.setAttribute('data-asked', '');
  });
  app.addEventListener('submit', function (e) {
    if (!waiting()) return;
    e.preventDefault();
    app.setAttribute('data-asked', '');
  });
  app.addEventListener('click', function (e) {
    var b = waiting() && e.target.closest && e.target.closest('.assistant-proposals button[data-q]');
    if (b) app.setAttribute('data-asked', b.getAttribute('data-q'));
  });
})();
