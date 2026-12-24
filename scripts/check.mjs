/* What keeps the assistant usable on any site:

   1. The app imports only its own files and React.
   2. Every token its stylesheet reads is defined by the design system that
      is installed: an undefined var() fails silently in a browser.

   Run here by `npm run check`, and by a site that uses the package, from
   its own folder, to check it against the design system installed there:
     node node_modules/assistant/scripts/check.mjs
     … --tokens     also lists the tokens */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../app');
const system = resolve('node_modules/csds');
const fail = (what, list) => { console.error(`✗ ${what}:\n  ${list.join('\n  ')}`); process.exit(1); };

const read = (f) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const files = readdirSync(root).filter((f) => /\.(tsx?|js)$/.test(f));
const breaks = [];
for (const file of files) {
  for (const [, spec] of read(join(root, file)).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) {
    if (/^react(-dom)?(\/|$)/.test(spec)) continue;
    const target = resolve(dirname(join(root, file)), spec);
    if (!/^\./.test(spec) || !target.startsWith(root + sep)) breaks.push(`app/${file}: "${spec}"`);
  }
}
if (breaks.length) fail('the app imports from outside it', breaks);

const tokens = readdirSync(join(system, 'tokens')).map((f) => read(join(system, 'tokens', f))).join('\n');
const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const reads = [...new Set([...read(join(root, 'assistant.css')).matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))].sort();
const missing = reads.filter((t) => !defined.has(t));
if (missing.length) fail('the assistant reads tokens the design system does not define', missing);

const { version } = JSON.parse(readFileSync(join(system, 'package.json'), 'utf8'));
console.log(`✓ the assistant: ${files.length} files import nothing from outside, and csds ${version} defines all ${reads.length} tokens it reads`);
if (process.argv.includes('--tokens')) console.log('  ' + reads.join('\n  '));
