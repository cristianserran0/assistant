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
