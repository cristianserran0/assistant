# Assistant

The AI assistant of [cristianserrano.ar](https://cristianserrano.ar), by Cristian Serrano, as an app of its own. It is the chat and its server side, and it knows nothing of the site it is on: a site gives it its words, its knowledge, and its rules.

It never speaks first. It answers from what the site knows, shows its answers word by word, and says so when it cannot reach the AI.

## What is in it

| Folder | What |
|---|---|
| `app/` | The chat, a React app: conversations, streaming answers with tables, lists, and cards, screenshots, and feedback on an answer. |
| `server/` | Its server side, for a Cloudflare Worker with Workers AI: it searches the site's sources, asks the model once, and streams the answer. |
| `ready/` | The chat as one script and one stylesheet, for a page with no build of its own. |
| `example/` | A plain page that uses `ready/`. |

Its look comes from the [design system](https://github.com/cristianserran0/design-system), `csds`.

## Using it in a plain page

Take `ready/assistant.js` and `ready/assistant.css` from a tag, and serve them with the page:

```html
<link rel="stylesheet" href="assistant.css">
<div id="assistant" class="assistant" data-app="embedded" role="region" aria-label="Assistant"></div>
<script src="assistant.js"></script>
<script>
  Assistant.mount(document.getElementById('assistant'), { placeholder: 'Ask about tea' });
</script>
```

Give the element a height; the assistant fills it, and changes its layout by its own width. It follows the page's `color-scheme`. Its tokens are custom properties on `:root`, so a page with its own `--space-4` or `--text-default` would clash, and rules the page writes for bare elements (`button { … }`) also reach inside.

## Using it in a build

```
npm install github:cristianserran0/assistant#v0.2.0 github:cristianserran0/design-system#v0.4.0 react react-dom
```

```js
import { mount } from 'assistant/app/main';
import 'assistant/app/assistant.css';   // after the design system's files, in the same layers

const controls = mount(element, config, host);
```

The app is TypeScript source, compiled with the site.

- **`config`** is what a site tells it: its topics, its icons, the links an answer may carry, and what to say without the AI. See [`app/config.ts`](app/config.ts).
- **`host`** is what the page may do for it: say what the visitor is looking at, take them somewhere, let them point at a part of the page, or close it. Everything is optional, and what is missing is not offered. See [`app/host.ts`](app/host.ts).
- **`controls`** is what the page gets back: ask a question, start a new chat, quote selected text.

### There with the page

`firstScreen()` in [`app/first.tsx`](app/first.tsx) draws the first screen as HTML when the page is built, with the same components, so nothing moves when the app takes over. [`app/waiting.js`](app/waiting.js) keeps what the visitor types, sends, or picks until then.

## The server side

```js
import { assistant } from 'assistant/server/assistant.js';

const { ask, image, a2a } = assistant({
  system: 'You are the assistant of a tea shop. …',
  sources: [shop],                // search(question, limits) and read(path)
  model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
});
// ask: POST /api/ask · image: POST /api/image · a2a: for other agents (Agent2Agent)
// each is called with (request, env, ctx)
```

A source is code in the same Worker, or a site behind an MCP server, with `mcpSource(url)` from `assistant/server/mcp-source.js`. The search is done in code before one call to the model, which is never given tools to call: a question costs one call. A site can also have answers written ahead (`quick`), which cost none.

An agent that sends a message again, with the same `messageId`, within ten minutes gets the first answer, and the model is not called again. If the first is still being written, it waits for it. A failure is not kept. [`server/once.js`](server/once.js) says what this does not promise.

### Skills

A skill is how to do one task well, written by the site as a `SKILL.md` ([Agent Skills](https://agentskills.io)), so the same file can be offered to other agents. It is used for the questions that need it and costs the others nothing.

```js
import { skill } from 'assistant/server/skills.js';

assistant({ …, skills: [
  skill(CHECK_TEA, { when: (question) => /does this tea/i.test(question), answer: 'evidence' }),
] });
```

With `answer: 'evidence'` the model names each thing, copies the words that show it, and says it in a sentence. The visitor reads that sentence with its source beside it, once the server has found the words in the sources, that they are about the thing, and that the sentence adds nothing to them. What fails is said to be missing. The verdict on top is worked out from what was found, not written by the model. See [`server/skills.js`](server/skills.js).

`mcpSkills(url, { use })` takes the skills of another tool from its MCP server, only those named in `use`.

[`server/writing.js`](server/writing.js) has the rules on how to write an answer that hold for any site, for a site to put in its `system`.

## Checks

```
npm run check    # types; what the app imports; the tokens it reads; ready/ is up to date
npm test
npm run ready    # makes ready/ again after a change
```

## Credits and licence

Code: MIT, see `LICENSE`. The ready-made script includes React (MIT) and icons from Solar, by 480 Design (CC BY 4.0).
