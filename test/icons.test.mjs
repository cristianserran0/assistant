/* Every icon the app asks for is in the design system. At run time a name
   that isn't there draws an empty icon and says nothing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { outputFiles: [{ text }] } = await build({ entryPoints: ['csds/icons/icons.ts'], bundle: true, write: false, format: 'esm', logLevel: 'silent' });
const { icons } = await import('data:text/javascript,' + encodeURIComponent(text));
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('every icon the app names is drawn', () => {
  const app = read('app/Assistant.tsx'), stream = read('app/stream.ts');
  const names = [
    ...[...app.matchAll(/<Icon\b[^>]*?\bname="([^"]+)"/g)].map((m) => m[1]),
    ...[...app.matchAll(/(?:CONTEXT_ICON|STEP_ICON)\b.* = \{(.*)\}/g)].flatMap((m) => [...m[1].matchAll(/: '([^']+)'/g)].map((n) => n[1])),
    ...[...app.matchAll(/CONTEXT_ICON\[kind\]\) \|\| '([^']+)'/g)].map((m) => m[1]),
    ...[...app.matchAll(/'(?:up|down)', '[^']+', '([^']+)'/g)].map((m) => m[1]),
    ...[...stream.matchAll(/\bicon\(([^)]*'[^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/(?:^|[?:] )'([^']+)'/g)].map((n) => n[1])),
    ...[...read('example/index.html').matchAll(/icon: '([^']+)'/g)].map((m) => m[1]),
  ];
  for (const known of ['tick', 'wave', 'pushpin', 'file-text', 'pointer', 'crosshair', 'dislike', 'chat-text']) assert.ok(names.includes(known), `the test no longer finds ${known}`);
  assert.deepEqual([...new Set(names)].filter((name) => !icons[name]), []);
});
