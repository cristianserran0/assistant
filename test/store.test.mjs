/* Which chat opens on the next page (app/store.ts). Each load() is a page:
   the same visit's storage, the script run afresh. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles: [{ text }] } = await build({
  entryPoints: [new URL('../app/store.ts', import.meta.url).pathname],
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
});
const area = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const visit = (localStorage = area()) => ({ localStorage, sessionStorage: area() });
function load(window) {
  const module = { exports: {} };
  const { createRequire } = process.getBuiltinModule('module');
  new Function('module', 'exports', 'require', 'window', text)(module, module.exports, createRequire(import.meta.url), window);
  return module.exports;
}
const chat = (id, kept = false) => ({ id, kept, updated: 1, messages: [{ from: 'user', text: [id] }] });

test('a new chat, still empty, is the open one on the next page', () => {
  const v = visit();
  v.sessionStorage.setItem('agent-chats', JSON.stringify([chat('one'), chat('two')]));
  v.sessionStorage.setItem('agent-current', 'two');
  const first = load(v);
  assert.equal(first.getState().chat.id, 'two');
  first.newChat();
  const { id } = first.getState().chat;
  for (const page of [load(v), load(v)]) {
    assert.equal(page.getState().chat.id, id);
    assert.equal(page.titleOf(page.getState().chat), 'New chat');
    assert.equal(page.getState().chats.length, 2);
  }
});

test('after deleting a chat, the next page is empty too', () => {
  const v = visit();
  v.sessionStorage.setItem('agent-chats', JSON.stringify([chat('one'), chat('two')]));
  v.sessionStorage.setItem('agent-current', 'one');
  load(v).clearChat();
  const { chat: open, chats } = load(v).getState();
  assert.equal(open.messages.length, 0);
  assert.deepEqual(chats.map((c) => c.id), ['two']);
});

test('a new visit opens in the kept chat, or empty without one', () => {
  const v = visit();
  assert.equal(load(v).getState().chat.messages.length, 0);
  v.localStorage.setItem('agent-kept', JSON.stringify([chat('kept', true)]));
  assert.equal(load(visit(v.localStorage)).getState().chat.id, 'kept');
});

const said = (id, q, a, name) => ({ id, name, kept: false, updated: 1, messages: [{ from: 'user', text: [q] }, { from: 'assistant', md: a }] });
const show = (list) => (list || []).map(([t, hit]) => (hit ? `[${t}]` : t)).join('');
test('a search finds a chat by its name, then by what was said, and shows where', () => {
  const { findChats } = load(visit());
  const chats = [
    said('a', 'What was his role?', 'He led **design** at [Openbank](/work/openbank-design-system/), a bank in Madrid, for three years, with a team of six and one Einbürgerung.'),
    said('b', 'What’s his design experience?', 'Seventeen years.'),
    said('c', 'Something else', 'Nothing.', 'Résumé'),
  ];
  const ids = (q) => findChats(chats, q).map((f) => f.chat.id);
  assert.deepEqual(ids(''), ['a', 'b', 'c']); assert.deepEqual(ids('   '), ['a', 'b', 'c']);
  assert.deepEqual(ids('design'), ['b', 'a']);            // the name first
  assert.deepEqual(ids('DESIGN role'), ['a']);            // every word, wherever it is
  assert.deepEqual(ids("what's"), ['b']);                 // a straight apostrophe finds a curly one
  assert.deepEqual(ids('resume'), ['c']); assert.deepEqual(ids('einburgerung'), ['a']);
  assert.deepEqual(ids('openbank-design'), []);           // not in a link's address
  assert.deepEqual(ids('nobody'), []); assert.deepEqual(ids('.*('), []);
  assert.equal(show(findChats(chats, 'what')[1].title), '[What]’s his design experience?');
  assert.equal(findChats(chats, 'role')[0].line, null);
  const { line } = findChats(chats, 'madrid')[0];
  assert.match(show(line), /^….*\[Madrid\], for three years/);
  assert.ok(line.map(([t]) => t).join('').length <= 121);
  const table = [said('t', 'Q', 'Two:\n\n| System | For | Years |\n|---|---|---|\n| Kinetic | Kaia | 2021 |\n| **Site** | Him | 2026 |')];
  assert.equal(show(findChats(table, 'kinetic')[0].line), 'Two: [Kinetic], Kaia, 2021. Site, Him, 2026.');
});

test('samples fill the list after the visitor\'s own chats, and are never stored', () => {
  const v = visit();
  v.sessionStorage.setItem('agent-chats', JSON.stringify([chat('one'), chat('two')]));
  const samples = Array.from({ length: 20 }, (_, i) => ({ id: 's' + i, name: 'S' + i, messages: chat('x').messages }));
  const stored = () => JSON.parse(v.sessionStorage.getItem('agent-chats')).map((c) => c.id);
  const page = load(v);
  page.showSamples(samples);
  assert.equal(page.getState().chats.length, 20); assert.equal(page.getState().chat.id, 'one'); assert.deepEqual(stored(), ['one', 'two']);
  page.openChat(page.getState().chats[7]); page.toggleKeep();
  assert.equal(v.localStorage.getItem('agent-kept'), null); assert.deepEqual(stored(), ['one', 'two']);
  // the next page opens in the same sample, once they are there again
  const next = load(v); next.showSamples(samples);
  assert.equal(next.getState().chat.id, 's5'); assert.equal(next.getState().chat.messages.length, 1);
  next.showSamples(null);
  assert.deepEqual(next.getState().chats.map((c) => c.id), ['one', 'two']); assert.equal(next.getState().chat.id, 'one');
});

test('no chat is dropped to make room for a new one', () => {
  const v = visit(), page0 = load(v), MAX = page0.MAX_CHATS;
  v.sessionStorage.setItem('agent-chats', JSON.stringify(Array.from({ length: MAX }, (_, i) => chat('c' + i))));
  const page = load(v);
  // (the answer is never drawn or fetched here: only the list matters)
  const { fetch } = globalThis;
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, fetch: () => new Promise(() => {}) });
  page.newChat(); page.ask('One more?');
  const ids = page.getState().chats.map((c) => c.id);
  assert.equal(ids.length, MAX + 1); assert.equal(ids.at(-1), 'c' + (MAX - 1));
  page.stop();   // or its timer keeps the test running
  Object.assign(globalThis, { fetch });
});
