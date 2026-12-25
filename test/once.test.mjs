/* An agent's message sent twice: one call to the model, one answer. */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { assistant } from '../server/assistant.js';
import { once } from '../server/once.js';

/* Cloudflare's cache, as far as once() uses it */
let store;
beforeEach(() => {
  store = new Map();
  globalThis.caches = { default: {
    match: async (k) => store.get(k.url)?.clone(),
    put: async (k, r) => { store.set(k.url, r); },
    delete: async (k) => store.delete(k.url),
  } };
});
afterEach(() => { delete globalThis.caches; });

const send = (messageId, text = 'How hot?', contextId) => new Request('https://tea.example/api/a2a', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { messageId, contextId, parts: [{ kind: 'text', text }] } } }) });
const make = (run) => {
  const calls = [];
  const { a2a } = assistant({ system: '', model: 'm' });
  return { calls, a2a, env: { AI: { run: async () => { calls.push(1); return run ? run(calls.length) : { response: `Answer ${calls.length}` }; } } } };
};
const text = (j) => j.result.parts[0].text;

test('the same message again gets the same answer, without the model', async () => {
  const { a2a, env, calls } = make();
  const first = await (await a2a(send('m1', 'How hot?', 'a'), env)).json();
  const second = await (await a2a(send('m1', 'How hot?', 'b'), env)).json();
  assert.equal(calls.length, 1);
  assert.equal(second.result.messageId, first.result.messageId);
  assert.equal(text(second), 'Answer 1');
  assert.equal(second.result.contextId, 'b');
});

test('another id, another text, or no id is another question', async () => {
  const { a2a, env, calls } = make();
  for (const m of [['m1'], ['m2'], ['m1', 'How long?'], [undefined], [undefined]]) await a2a(send(...m), env);
  assert.equal(calls.length, 5);
});

test('sent again while the first is being written, it waits for that one', async () => {
  let runs = 0;
  const work = async () => { runs++; await new Promise((r) => setTimeout(r, 60)); return 'done'; };
  const req = send('m1');
  const first = once(req, null, ['m1'], work, { look: 10 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await once(req, null, ['m1'], work, { look: 10 }), 'done');
  assert.equal(await first, 'done');
  assert.equal(runs, 1);
});

test('a failure is not kept: sending again tries again', async () => {
  const quiet = console.error; console.error = () => {};
  const { a2a, env, calls } = make((n) => { if (n === 1) throw new Error('down'); return { response: 'Now it works' }; });
  const first = await (await a2a(send('m1'), env)).json();
  assert.deepEqual(first.error, { code: -32603, message: 'The assistant is unavailable' });
  assert.equal(text(await (await a2a(send('m1'), env)).json()), 'Now it works');
  console.error = quiet;
  assert.equal(calls.length, 2);
});

test('a caller over the limit is told so, but still gets an answer it already has', async () => {
  const { a2a, env } = make();
  let left = 1;
  env.LIMITER = { limit: async () => ({ success: left-- > 0 }) };
  await a2a(send('m1'), env);
  assert.equal(text(await (await a2a(send('m1'), env)).json()), 'Answer 1');
  assert.equal((await (await a2a(send('m2'), env)).json()).error.code, -32000);
});

test('the answer is finished when its caller has gone, and the message is not stored', async () => {
  const { a2a, env } = make();
  const after = [];
  await a2a(send('m1', 'a secret question'), env, { waitUntil: (p) => after.push(p) });
  await Promise.all(after);
  const [[url, kept]] = [...store];
  assert.equal(after.length, 1);
  assert.doesNotMatch(url + await kept.clone().text(), /secret|m1/);
  assert.equal(kept.headers.get('cache-control'), 'max-age=600');
});

test('without a cache, or with one that fails, it still answers', async () => {
  const quiet = console.error; console.error = () => {};
  const down = async () => { throw new Error('cache down'); };
  globalThis.caches = { default: { match: down, put: down, delete: down } };
  const { a2a, env } = make();
  assert.equal(text(await (await a2a(send('m1'), env)).json()), 'Answer 1');
  delete globalThis.caches;
  assert.equal(text(await (await a2a(send('m1'), env)).json()), 'Answer 2');
  console.error = quiet;
});

test('an agent gets the answer written ahead, with whole addresses, and no model call', async () => {
  const { a2a } = assistant({ system: '', model: 'm', origin: 'https://tea.example', quick: ({ question }) => (question === 'How hot?' ? { text: 'See [Tea](/tea/).' } : null) });
  const out = await (await a2a(send('m9'), { AI: { run: async () => { throw new Error('called'); } } })).json();
  assert.match(JSON.stringify(out), /See \[Tea\]\(https:\/\/tea\.example\/tea\/\)\./);
});
