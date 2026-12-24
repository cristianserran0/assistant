/* Makes ready/assistant.js and ready/assistant.css: the assistant for a page
   with no build of its own. They are committed, so a page can take them from
   a tag as they are.

     npm run ready                       makes them
     node scripts/ready.mjs --check      fails if the committed ones are old

   The design system's reset and bare-element styles would restyle the page
   around the assistant, so here they are held inside it (@scope). */
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const note = (what) => `/* The assistant, ${what}. Made by scripts/ready.mjs: change its source, not this.\n   MIT, https://github.com/cristianserran0/assistant */`;
const common = { bundle: true, minify: true, write: false, legalComments: 'none', external: ['/fonts/*'] };

const js = await build({ ...common, entryPoints: ['ready/entry.tsx'], format: 'iife', globalName: 'Assistant', target: 'es2022', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, banner: { js: note('with React inside') } });
const css = await build({ ...common, entryPoints: ['ready/entry.css'], banner: { css: note('its styles, and what it needs of the design system') }, plugins: [{
  name: 'inside-only',
  setup(b) {
    b.onLoad({ filter: /csds\/core\/base\.css$/ }, ({ path }) => ({ loader: 'css', contents: `@scope (.assistant) {\n@layer reset { :scope { box-sizing: border-box; } }\n${readFileSync(path, 'utf8')}\n}` }));
    // The colours need no attribute on <html> here, and light or dark is the
    // page's to say (color-scheme): the assistant is in the mode around it.
    b.onLoad({ filter: /csds\/tokens\/color\.css$/ }, ({ path }) => {
      const contents = readFileSync(path, 'utf8').replace('[accent="blue"] {', ':root, [accent="blue"] {').replace(/^:root\s*\{ color-scheme: light dark; \}.*$/m, '');
      if (/:root\s*\{ color-scheme/.test(contents) || !contents.includes(':root, [accent="blue"]')) throw new Error('csds/tokens/color.css has changed: see scripts/ready.mjs');
      return { loader: 'css', contents };
    });
  },
}] });

const made = { 'ready/assistant.js': js.outputFiles[0].text, 'ready/assistant.css': css.outputFiles[0].text };
for (const [file, text] of Object.entries(made)) {
  if (process.argv.includes('--check')) {
    let was = ''; try { was = readFileSync(file, 'utf8'); } catch { /* not made yet */ }
    if (was !== text) { console.error(`✗ ${file} is not what the source makes: npm run ready`); process.exit(1); }
  } else writeFileSync(file, text);
}
console.log('✓ ready-made: ' + Object.entries(made).map(([f, t]) => `${f} ${Math.round(Buffer.byteLength(t) / 1024)} KB`).join(', '));
