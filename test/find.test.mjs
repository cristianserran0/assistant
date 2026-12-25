/* Where words are in the text of a chat (app/find.ts). In a page it is checked by hand. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles: [{ text }] } = await build({
  entryPoints: [new URL('../app/find.ts', import.meta.url).pathname],
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
});
const module = { exports: {} };
const area = { getItem: () => null, setItem() {}, removeItem() {} };
new Function('module', 'exports', 'require', 'window', text)(module, module.exports, createRequire(import.meta.url), { localStorage: area, sessionStorage: area });
const { places } = module.exports;

test('words are found across the markup inside a line', () => {
  assert.deepEqual(places(['The ', 'design', ' system'], 'design system'), [[1, 0, 2, 7]]);
  assert.deepEqual(places(['design'], 'design'), [[0, 0, 0, 6]]);
  assert.deepEqual(places(['', 'a b', '', ' a'], 'a'), [[1, 0, 1, 1], [3, 1, 3, 2]]);
});
test('case, accents, curly apostrophes, and line breaks do not matter', () => {
  assert.equal(places(['What’s his R\u00c9SUM\u00c9?'], "what's his resume").length, 1);
  assert.equal(places(['design\nsystem'], '  design   system ').length, 1);
});
test('nothing looked for, or not there, finds nothing; signs are only signs', () => {
  assert.deepEqual(places(['abc'], '  '), []); assert.deepEqual(places([], 'a'), []);
  assert.deepEqual(places(['abc'], '.*'), []); assert.equal(places(['aaaa'], 'aa').length, 2);
});
