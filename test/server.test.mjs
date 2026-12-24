/* The server side, without a model: what it asks of its sources, what it
   refuses, and what it sends down. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistant } from '../server/assistant.js';
import { mcpSource } from '../server/mcp-source.js';

const page = { path: '/tea/', title: 'Tea', name: 'Tea', sections: [{ heading: 'intro', text: 'Leaves and water.' }, { heading: 'Green', text: 'Steep at 80 degrees.' }] };
const source = {
  asked: [],
  search(q, o) { this.asked.push([q, o]); return [{ path: '/tea/#green', page: 'Tea', title: 'Green', text: 'Steep at 80 degrees.' }]; },
  read: (path) => (path === '/tea/' ? page : null),
};
const post = (body) => new Request('https://example.com/api/ask', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const ctx = { waitUntil() {} };
/* a model that keeps what it was asked and says one thing */
const model = (seen) => ({ run: async (name, input) => { seen.push({ name, ...input }); return new Response('data: {"response":"Hot water."}\n\ndata: [DONE]\n\n').body; } });
const ask = (messages, extra) => post({ messages, ...extra });
const user = (content) => [{ role: 'user', content }];

test('a question reaches the model with the rules, what was found, and the page in view', async () => {
  const seen = [];
  const { ask: handler } = assistant({ system: 'RULES', sources: [source], model: 'm' });
  const res = await handler(ask(user('How hot?'), { page: { path: '/tea/', heading: 'Green' } }), { AI: model(seen) }, ctx);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Hot water/);
  const system = seen[0].messages[0].content;
  assert.ok(system.startsWith('RULES'));
  assert.match(system, /Steep at 80 degrees/);
  assert.equal(seen[0].messages.at(-1).content, 'How hot?');
  assert.equal(seen.length, 1, 'one call to the model a question');
});

test('an answer written ahead does not call the model', async () => {
  const seen = [];
  const { ask: handler } = assistant({ system: '', model: 'm', quick: ({ question }) => (question === 'Hi' ? { text: 'Hello there.', suggestions: ['More?'] } : null) });
  const res = await handler(ask(user('Hi')), { AI: model(seen) }, ctx);
  const text = (await res.text()).split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)).response).join('');
  assert.equal(text, 'Hello there.');
  assert.deepEqual(JSON.parse(decodeURIComponent(res.headers.get('x-assistant-suggestions'))), ['More?']);
  assert.equal(seen.length, 0);
});

test('a used-up allowance, a broken body, and too many questions are told apart', async () => {
  const { ask: handler } = assistant({ system: '', model: 'm' });
  const env = (message) => ({ AI: { run: async () => { throw new Error(message); } } });
  assert.equal((await handler(ask(user('Hi')), env('4006: you have used up your daily free allocation of 10,000 neurons'), ctx)).status, 429);
  assert.equal((await handler(ask(user('Hi')), env('something else'), ctx)).status, 502);
  assert.equal((await handler(post('{nope'), env(''), ctx)).status, 400);
  const limited = await handler(ask(user('Hi')), { ...env(''), LIMITER: { limit: async () => ({ success: false }) } }, ctx);
  assert.deepEqual([limited.status, (await limited.json()).error], [429, 'rate']);
});

test('a source that fails does not stop the answer', async () => {
  const seen = [], quiet = console.error; console.error = () => {};
  const { ask: handler } = assistant({ system: '', sources: [{ search() { throw new Error('down'); }, read: () => null }, source], model: 'm' });
  const res = await handler(ask(user('How hot?')), { AI: model(seen) }, ctx);
  console.error = quiet;
  assert.equal(res.status, 200);
  assert.match(seen[0].messages[0].content, /Steep at 80 degrees/);
});

test('a source behind an MCP server', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    const { params } = JSON.parse(init.body); calls.push(params.name);
    return Response.json({ jsonrpc: '2.0', id: 1, result: { structuredContent: params.name === 'read_page' ? page : { results: [{ path: '/tea/', page: 'Tea', title: 'Tea', text: 'Leaves.' }, { path: '/x/', title: 'Long', text: 'x'.repeat(9000) }] } } });
  };
  const s = mcpSource('https://example.com/mcp', { fetcher });
  assert.deepEqual((await s.search('tea')).map((e) => e.title), ['Tea'], 'what is too long is left out');
  assert.equal((await s.read('/tea/')).sections.length, 2);
  assert.deepEqual(calls, ['search_site', 'read_page']);
});
