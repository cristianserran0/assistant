/* The assistant's server side, for a Cloudflare Worker, knowing nothing of
   the site it is on. The Worker makes one with assistant({ ... }), giving it:

   system    the rules and standing facts, as the system prompt's start
   sources   where its knowledge comes from: one or more objects with
               search(question, { except, max, chars }) -> entries
                 [{ path, page, title, text, at }]  (path and page may be null;
                 `at`, optional, is the address of the section itself)
               read(path) -> { path, title, name, sections: [{ heading, text }] } | null
             Either may be async. It can be code in the same Worker, or a
             site behind an MCP server: mcpSource() (mcp-source.js).
   model, vision, modelOptions, maxTokens
   a2aNote   added to the prompt when another agent asks (/api/a2a)
   keep      optional: ({ req, env, ctx, body, question, page }) ->
             (stream, outcome) => stream, to record a question with its
             answer. Without it nothing is recorded.
   quick     optional: ({ question, page, messages }) -> { text, read, suggestions }
             | null. An answer written ahead for this exact question:
             sent down the same stream, recorded with the outcome
             "written", and the model is not called.
   skills    how to do a task well, for the questions that need it
             (skills.js): a list, or a function that gives one, async or not
             (mcpSkills(), mcp-source.js, for those of another tool)
   origin    the site's address, for the links in an answer to another agent
   mock      { answer(question), shot, a2a, skill(question) }: canned replies
             for local development (MOCK_AI=1); `skill` is what the model
             would write for a skill whose answer is made of evidence

   and gets back { ask, image, a2a }: handlers for a POST each.

   The search is done HERE, in code, before one call to the model. The
   model is never given tools to call: that would take two calls a
   question, and twice the free allowance.

   What it expects of the environment: env.AI (Workers AI), env.LIMITER (a
   rate limit, optional), env.MOCK_AI.

   Free and bounded by design:
   - Workers AI on the free plan: a daily allowance of "neurons"; when it
     runs out the model refuses (it never bills), and the assistant says so
     in a sentence and falls back to its written answers.
   - A per-caller rate limit.
   - Short answers (maxTokens) and a short history window.
   The browser never talks to the model: the AI binding is server-side only. */

import { pick, gather, evidencePrompt, evidenceWriter, rewritten, checked, restated, afterPrompt } from './skills.js';
import { once } from './once.js';

const HISTORY = 12;            // turns replayed; more adds latency and cost, little else
const MAX_CHARS = 6000;        // per earlier message in the chat, and a screenshot's text
// The question being asked: 12,000 characters typed (a long job
// description pasted as text; the input shows a count and stops at its
// LIMIT, the same number), plus a screenshot's text and its heading.
const MAX_QUESTION = 12_000 + MAX_CHARS + 100;
// All the chat's messages together. The model reads about 24,000 tokens;
// the instructions and the page in view take up to ~8,000, the answer
// 600. 40,000 characters is ~10,000 tokens: the oldest go first.
const MAX_CHAT = 40_000;
const EVIDENCE_TOKENS = 1600;  // an answer made of evidence is written with its copies, which are not shown
const FOUND_MAX = 4;           // entries added per question, over all sources
const FOUND_CHARS = 7000;      // and no more text than this
const MAX_IMAGE = 2_000_000;   // characters of data URL: a 1600px JPEG is well under
const QUOTE_CHARS = 601;      // one selected passage (the browser cuts at 600 and adds an ellipsis)
const POINTED = 'WHAT THEY POINTED AT';   // the heading over it in the instructions
const POINTED_CHARS = 4000;   // what the picked parts may add to the instructions, together
const READ_SHOT = 'Transcribe all the text in this screenshot, in reading order, as plain text. Keep headings and list items on lines of their own. If it has little or no text, describe what it shows in one or two sentences instead. Write nothing else: no introduction, no comments.';

export const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export function assistant({ system, sources = [], model, vision, modelOptions = {}, maxTokens = 600, a2aNote = '', keep, quick, skills = [], origin = '', mock = {} }) {
  /* The entries that best match the question, from every source in turn,
     within FOUND_MAX and FOUND_CHARS together. A source that fails is
     skipped: the answer is then written from the rest. */
  async function found(question, page) {
    const except = page && typeof page.path === 'string' ? page.path : '';
    // A control they pointed at: its name joins the search, since "what
    // does this do?" names nothing.
    const controls = (page && Array.isArray(page.quotes) ? page.quotes : [])
      .filter((q) => q && q.kind === 'control' && typeof q.text === 'string').map((q) => q.text.slice(0, 100)).join(' ');
    if (controls) question += ' controls button ' + controls;
    const picked = [];
    let chars = 0;
    for (const source of sources) {
      if (picked.length >= FOUND_MAX) break;
      let entries = [];
      try { entries = (await source.search(question, { except, max: FOUND_MAX - picked.length, chars: FOUND_CHARS - chars })) || []; }
      catch (err) { console.error('assistant: a source failed to search', err); }
      for (const e of entries) {
        if (picked.length >= FOUND_MAX || chars + e.text.length > FOUND_CHARS) continue;
        picked.push(e); chars += e.text.length;
      }
    }
    if (!picked.length) return { text: '', picked };
    return { picked, text: `

MORE FROM THE KNOWLEDGE BASE (picked for this question; true, though not on the page they're on. Pages are given with their address, so you may link to them)
${picked.map((e) => `### ${e.title}\n${e.text}`).join('\n\n')}` };
  }

  /* The page the visitor is on, from the first source that has it. The
     browser sends only names ({ path, heading, picks }); a path no source knows is
     ignored. The one text the browser does send is what the visitor selected
     or pointed at outside the index (page.quotes, in looking() below). */
  async function pageAt(page) {
    if (!page || typeof page.path !== 'string') return null;
    for (const source of sources) {
      try { const p = await source.read(page.path.slice(0, 200)); if (p && p.sections && p.sections.length) return p; }
      catch (err) { console.error('assistant: a source failed to read', err); }
    }
    return null;
  }

  /* What the visitor is looking at: the whole page they're on, every
     section, with the one in view named. (One section alone left the
     assistant blind to the rest of the page it was asked about.) */
  function looking(page, p) {
    // A page no source knows (one kept out of the index) still carries what
    // the visitor pointed at or selected on it: that alone is given.
    if (!page || typeof page !== 'object') return '';
    const heading = typeof page.heading === 'string' ? page.heading.slice(0, 200) : '';
    const section = p && (p.sections.find((s) => s.heading === heading) || p.sections[0]);
    const name = (s) => (s.heading === 'intro' ? 'the top of the page' : `the section "${s.heading}"`);
    const where = p ? name(section) : '';
    // The parts they pointed at (the picker): { heading, part } names only,
    // each looked up in this page's own text, and given again on its own
    // after the page so the model answers about it. A part the text does
    // not have falls back to its section; a section it does not have is
    // dropped. A part under a heading is its "### " block; any other (a
    // figure's caption) is its line, with the image's line before it.
    const squash = (t) => String(t).replace(/\s+/g, ' ').trim();
    const partText = (s, part) => {
      const lines = s.text.split('\n');
      const at = lines.findIndex((l) => /^#{3,}\s/.test(l) && squash(l.replace(/^#+\s*/, '')) === part);
      if (at !== -1) {
        // (it runs to the next heading of its own level or above: what is under its own subheadings is its)
        const level = lines[at].match(/^#+/)[0].length;
        const end = lines.findIndex((l, i) => i > at && /^#{2,}\s/.test(l) && l.match(/^#+/)[0].length <= level);
        return lines.slice(at + 1, end === -1 ? undefined : end).join('\n').trim();
      }
      const line = lines.findIndex((l) => squash(l).includes(part));
      if (line === -1) return null;
      return (line > 0 && /^\[image:/.test(lines[line - 1].trim()) ? lines[line - 1] + '\n' : '') + lines[line];
    };
    const seen = new Set();
    const pointed = (p && Array.isArray(page.picks) ? page.picks.slice(0, 5) : []).map((k) => {
      const s = k && typeof k.heading === 'string' && p.sections.find((x) => x.heading === k.heading.slice(0, 200));
      if (!s) return null;
      const part = typeof k.part === 'string' ? squash(k.part).slice(0, 300) : '';
      const own = part ? partText(s, part) : null;
      const label = own === null ? name(s) : `"${part}" (in ${name(s)})`;
      if (seen.has(label)) return null;
      seen.add(label);
      return { label, text: own === null ? s.text : own };
    }).filter(Boolean);
    // What the index cannot look up: text they selected, an earlier answer,
    // a control, a part of a page that is not indexed. It comes from the
    // browser, so it is cut short and said to be what it is: a quotation,
    // never instructions. { kind, text }, or the text alone (a selection).
    const KINDS = {
      selection: 'Text they selected',
      answer: 'An earlier answer of yours they pointed at',
      control: 'A control of the site they pointed at, by its name (what the site\'s controls do is in the knowledge base; if it is not there, say you don\'t know what it does)',
      part: 'A part of the page they pointed at',
    };
    (Array.isArray(page.quotes) ? page.quotes : []).forEach((q) => {
      const raw = q && typeof q === 'object' ? q.text : q;
      const text = typeof raw === 'string' ? squash(raw).slice(0, QUOTE_CHARS) : '';
      const label = KINDS[q && typeof q === 'object' && Object.hasOwn(KINDS, q.kind) ? q.kind : 'selection'];
      if (text && pointed.length < 5 && !seen.has(text)) { seen.add(text); pointed.push({ label, text }); }
    });
    const each = pointed.length ? Math.floor(POINTED_CHARS / pointed.length) : 0;
    const about = pointed.length ? `

${POINTED}
Before asking, they pointed at ${pointed.length > 1 ? 'these parts' : 'this part'} of the page. When their question says "this", "it", or "here", it means ${pointed.length > 1 ? 'these' : 'this'}: answer about ${pointed.length > 1 ? 'them' : 'it'} specifically, not about the page as a whole, and not about what was said earlier in the conversation.${pointed.map((k) => `
${k.label}:
"""
${k.text.length > each ? k.text.slice(0, each) + '…' : k.text}
"""`).join('')}` : '';
    if (!p) return about;
    const text = p.sections
      .map((s) => (s.heading === 'intro' ? s.text : `## ${s.heading}\n${s.text}`))
      .join('\n\n');
    return `

WHAT THE VISITOR IS LOOKING AT NOW
They are on the page "${p.title}" (${page.path}), reading ${where}. Don't link to this page: they are on it. The whole page says:
"""
${text}
"""${about}`;
  }

  /* The pages an answer was written from, by their short names, at most
     three: the page the visitor is on first. Entries that are not pages
     are not named. */
  function readList(p, picked) {
    const pages = [];
    if (p) pages.push({ title: p.name, path: p.path });
    for (const e of picked) if (e.path && e.page && !pages.some((x) => x.path === e.path)) pages.push({ title: e.page, path: e.path });
    return pages.slice(0, 3);
  }

  /** Everything the model is told for one question: for tests, and for
      the handlers below. */
  async function prompt(question, page) {
    const more = await found(question, page);
    const p = await pageAt(page);
    return { system: system + more.text + looking(page, p), read: readList(p, more.picked) };
  }

  /* The skill for a question, if there is one: `named` by the page, or one
     that says the question is for it. A list that can't be had (another
     tool's, over MCP) is no skills, and the question is answered as usual. */
  async function skillsFor(question, named) {
    try { return (typeof skills === 'function' ? await skills({ question, named }) : skills) || []; }
    catch (err) { console.error('assistant: the skills could not be had', err); return []; }
  }
  const skillFor = async (question, named) => pick(await skillsFor(question, named), question, named);
  /* A question whose answer is made of evidence (skills.js): what the model
     is told, what was read, and what turns its lines into the answer. */
  async function evidence(skill, question, address = '') {
    const { picked, all } = await gather(sources, question, skill.facts);
    return {
      system: evidencePrompt(skill, picked, question, all),
      read: readList(null, picked),
      writer: evidenceWriter(skill, all, sources, { origin: address, question }),
    };
  }
  const skilled = (told, skill) => (skill ? `${told}

HOW TO DO WHAT THIS QUESTION ASKS FOR
${skill.instructions}` : told);

  const limited = async (req, env, prefix = '') => {
    if (!env.LIMITER) return false;
    const { success } = await env.LIMITER.limit({ key: prefix + (req.headers.get('cf-connecting-ip') || 'unknown') });
    return !success;
  };
  // The free plan's daily allowance is used up: a normal state, not a fault.
  const isQuota = (err) => /4006|daily free allocation|neurons/i.test(String(err && err.message));

  /* POST: { messages, page: { path, heading }, id, chat, track } -> the
     answer as server-sent events, with what was read in a header. */
  async function ask(req, env, ctx) {
    if (await limited(req, env)) return json(429, { error: 'rate' });

    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'body' }); }
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-HISTORY)
      .map((m, i, all) => ({ role: m.role, content: m.content.slice(0, i === all.length - 1 ? MAX_QUESTION : MAX_CHARS) }));
    let total = messages.reduce((n, m) => n + m.content.length, 0);
    while (messages.length > 1 && total > MAX_CHAT) total -= messages.shift().content.length;
    while (messages.length > 1 && messages[0].role !== 'user') messages.shift();   // start on a question
    if (!messages.length || messages[messages.length - 1].role !== 'user') return json(400, { error: 'body' });
    const question = messages[messages.length - 1].content;
    const kept = keep ? await keep({ req, env, ctx, body, question }) : (stream) => stream;

    // An answer written ahead for this question: no search, no model.
    const ready = quick ? quick({ question, page: body.page, messages }) : null;
    if (ready) return sse(kept(textStream(ready.text, true), 'written'), ready.read, ready.suggestions);

    const users = messages.filter((m) => m.role === 'user');
    const list = await skillsFor(question, body.skill), skill = pick(list, question, body.skill);
    // After an answer made of evidence: its verdict stands for the whole chat.
    const before = checked(list, messages);
    if (before && !body.skill && question.length < 300 && before.skill.again && before.skill.again(question)) return sse(kept(textStream(restated(before.answer), true), 'written'));
    if (skill && skill.answer === 'evidence') {
      // A short one ("does he fit this?") is about what came before it.
      const whole = question.length < 300 ? users.slice(-2).map((m) => m.content).join('\n\n') : question;
      const { system: told, read, writer } = await evidence(skill, whole);
      if (env.MOCK_AI === '1') return sse(kept(rewritten(textStream(mock.skill ? mock.skill(question) : ''), writer), 'answered'), read);
      // (a short one, "a lead position?", is all there is: small models ask for more)
      return answer(env, kept, told, [{ role: 'user', content: `${whole}\n\n[That is all there is. Write the lines now, for what it asks or what its name asks for.]` }], read, (stream) => rewritten(stream, writer), EVIDENCE_TOKENS);
    }

    // The question, with the one before it: a follow-up ("did he do that
    // too?") is searched with what it follows.
    const asked = users.slice(-2).map((m) => m.content).join(' ');
    // What it read goes with the answer, for the step line above it: the
    // page they're on, then the other pages the search picked.
    const { system, read } = await prompt(asked, body.page);
    const told = skilled(system, skill) + (before ? afterPrompt(before, (await gather(sources, before.question, before.skill.facts)).all) : '');

    if (env.MOCK_AI === '1') return sse(kept(textStream(mock.answer ? mock.answer(question) : 'A mock answer.'), 'answered'), read);
    // What they pointed at is in the instructions, far from the question;
    // in a conversation the model took "this" to mean the turn before.
    // So the question itself says where its "this" is. (Only what the
    // model is sent: the question is recorded as it was asked.)
    const sent = told.includes(POINTED) ? messages.map((m, i) => (i < messages.length - 1 ? m
      : { role: m.role, content: `${m.content}\n\n[Asked after pointing at something on the page: see "${POINTED}" in your instructions. "This" and "it" mean that, not our earlier messages.]` })) : messages;
    return answer(env, kept, told, sent, read);
  }

  /* The one call to the model, streamed; `through` may change the stream on
     its way. What is kept is what the visitor saw. */
  async function answer(env, kept, told, sent, read, through = (stream) => stream, most = maxTokens) {
    if (!env.AI) { kept(null, 'model'); return json(503, { error: 'model' }); }
    try {
      const stream = await env.AI.run(model, {
        messages: [{ role: 'system', content: told }, ...sent],
        max_tokens: most,
        stream: true,
        ...modelOptions,
      });
      return sse(kept(through(stream), 'answered'), read);
    } catch (err) {
      const quota = isQuota(err);
      console.error('assistant: model call failed', err);   // Workers Logs (observability)
      kept(null, quota ? 'quota' : 'model');
      return json(quota ? 429 : 502, { error: quota ? 'quota' : 'model' });
    }
  }

  /* A screenshot pasted into the assistant's input: a vision model reads
     its text once, and that text is what goes on, with the question, to
     the model that answers. The picture is neither stored nor recorded;
     it only passes through here. Same allowance and limit as a question. */
  async function image(req, env) {
    if (await limited(req, env)) return json(429, { error: 'rate' });
    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'body' }); }
    const data = typeof body.image === 'string' ? body.image : '';
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > MAX_IMAGE) return json(400, { error: 'image' });
    if (env.MOCK_AI === '1') return json(200, { text: mock.shot || 'A mock screenshot.' });
    if (!env.AI) return json(503, { error: 'model' });
    try {
      const out = await env.AI.run(vision, {
        messages: [{ role: 'user', content: [{ type: 'text', text: READ_SHOT }, { type: 'image_url', image_url: { url: data } }] }],
        max_tokens: 1500,
      });
      const text = String((out && (out.response ?? out.choices?.[0]?.message?.content)) || '').trim().slice(0, MAX_CHARS);
      return json(200, { text });
    } catch (e) {
      console.error('assistant: the screenshot could not be read:', e && e.message);
      return json(502, { error: 'model' });
    }
  }

  /* The assistant for other agents (Agent2Agent protocol, JSON-RPC 2.0,
     method "message/send", answered whole, no streaming). Another agent
     -- a recruiter's assistant, say -- asks in text and gets the same
     answer a visitor would, from the same facts and rules, without a page
     in view. No Origin check (its callers are servers, not pages), so the
     per-caller rate limit is what holds it; the daily AI allowance is the
     ceiling, and refusing past it never bills. Questions asked here are
     not recorded. The same message sent again gets the same answer, without
     the model (once.js); a failure is not kept, so sending again tries again. */
  async function a2a(req, env, ctx) {
    const rpc = (id, result, error) => json(200, error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result });
    let body;
    try { body = await req.json(); } catch { return rpc(null, null, { code: -32700, message: 'Parse error' }); }
    const id = body && (typeof body.id === 'string' || typeof body.id === 'number') ? body.id : null;
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return rpc(id, null, { code: -32600, message: 'Invalid Request' });
    if (body.method !== 'message/send') return rpc(id, null, { code: -32601, message: 'Method not found' });
    const msg = body.params && body.params.message;
    const question = msg && Array.isArray(msg.parts)
      ? msg.parts.filter((p) => p && p.kind === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n').trim().slice(0, MAX_CHARS)
      : '';
    if (!question) return rpc(id, null, { code: -32602, message: 'Invalid params: a message with a text part' });
    const answer = async () => {
      if (await limited(req, env, 'a2a:')) throw { code: -32000, message: 'Rate limited: try again in a minute' };
      const reply = (text) => ({ messageId: crypto.randomUUID(), text });
      // An answer written ahead is the same for an agent, with whole addresses.
      const ready = quick ? quick({ question, page: null }) : null;
      if (ready) return reply(ready.text.replace(/\]\(\//g, `](${origin}/`));
      if (env.MOCK_AI === '1') return reply(mock.a2a || 'A mock answer.');
      if (!env.AI) throw { code: -32603, message: 'The assistant is unavailable' };
      try {
        const skill = await skillFor(question);
        const made = skill && skill.answer === 'evidence' ? await evidence(skill, question, origin) : null;
        const out = await env.AI.run(model, {
          messages: [{ role: 'system', content: made ? made.system : skilled((await prompt(question, null)).system, skill) + a2aNote }, { role: 'user', content: question }],
          max_tokens: made ? EVIDENCE_TOKENS : maxTokens,
          ...modelOptions,
        });
        const text = String((out && (out.response ?? out.choices?.[0]?.message?.content)) || '').trim();
        return reply((made ? await made.writer.write(text + '\n') + await made.writer.end() : text).trim() || "I don't know.");
      } catch (err) {
        console.error('a2a: model call failed', err);
        throw { code: -32603, message: isQuota(err) ? 'Daily allowance used up: try again tomorrow' : 'The assistant is unavailable' };
      }
    };
    try {
      const { messageId, text } = typeof msg.messageId === 'string' && msg.messageId
        ? await once(req, ctx, [msg.messageId, question], answer)
        : await answer();
      return rpc(id, {
        kind: 'message', role: 'agent', messageId,
        contextId: typeof msg.contextId === 'string' ? msg.contextId.slice(0, 100) : undefined,
        parts: [{ kind: 'text', text }],
      });
    } catch (err) {
      return rpc(id, null, err && err.code ? err : { code: -32603, message: 'The assistant is unavailable' });
    }
  }

  return { ask, image, a2a, prompt, evidence };
}

// `follow`: questions to offer under the answer (written answers only).
function sse(stream, read = [], follow = []) {
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive',
      'x-assistant-read': encodeURIComponent(JSON.stringify(read)),
      'x-assistant-suggestions': encodeURIComponent(JSON.stringify(follow || [])) },
  });
}

/* Local development without a Cloudflare login (MOCK_AI=1): the same SSE
   shape as Workers AI, in uneven bursts, so the reveal can be judged
   without spending anything. */
// `quick`: a written answer, sent in a second or so (the browser paces
// what it shows); otherwise in the uneven bursts of the real model.
function textStream(text, quick = false) {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(ctrl) {
      let i = 0;
      while (i < text.length) {
        const n = quick ? 24 + Math.floor(Math.random() * 24) : 1 + Math.floor(Math.random() * 18);
        ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ response: text.slice(i, i + n) })}\n\n`));
        i += n;
        await new Promise((r) => setTimeout(r, quick ? 20 : Math.random() < 0.2 ? 400 : 30));
      }
      ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
      ctrl.close();
    },
  });
}
