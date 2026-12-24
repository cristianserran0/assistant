/* The first screen: drawn without a browser, and only with what it is given. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

let firstScreen;
before(async () => {
  const { outputFiles } = await build({ entryPoints: ['app/first.tsx'], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', external: ['react', 'react-dom'] });
  const module = { exports: {} };
  const { createRequire } = await import('node:module');
  new Function('module', 'exports', 'require', outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  ({ firstScreen } = module.exports);
});

test('it holds the title, the proposals, and the prompt input', () => {
  const html = firstScreen({ blank: { title: 'Ask about tea', proposals: [{ q: 'Is <green> best?', icon: 'x' }] }, placeholder: 'More about tea' });
  assert.match(html, /Ask about tea/);
  assert.match(html, /data-q="Is &lt;green&gt; best\?"/);
  assert.match(html, /<textarea[^>]*data-placeholder-chat="More about tea"/);
});

test('it offers only what the page can do', () => {
  assert.doesNotMatch(firstScreen(), /data-assistant-close|data-pick/);
  const all = firstScreen({}, { close: true, pick: true });
  assert.match(all, /data-assistant-close/);
  assert.match(all, /data-pick/);
});
