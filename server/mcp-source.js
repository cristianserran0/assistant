/* A source for the assistant that is somewhere else: an MCP server.
   mcpSource(url) gives the search() and read() the assistant asks of a
   source, each a "tools/call" over HTTP. The server needs two read-only
   tools, one that searches and one that reads a page (`tools` names them),
   which answer with these as structuredContent:

     search  { query, limit, exclude_path }  ->  { results: [{ title, path, page, text, at }] }
     read    { path }  ->  { path, title, name, sections: [{ heading, text }] }

     assistant({ sources: [mcpSource('https://example.com/mcp')], ... })

   For knowledge in the same Worker, give the assistant that code directly:
   it saves a request for the same result.

   Requests are sent in the 2026-07-28 form (the version in _meta and in
   the headers), which a stateless server of an earlier revision also
   answers. A server that insists on "initialize" and a session first is
   not supported. The server is asked for its best eight and the bounds
   (max, chars) are applied here, as the local source applies them.
   `fetcher` is fetch, or a service binding's. */

import { skill } from './skills.js';

const VERSION = '2026-07-28';

/* One request to the server: its result, or a throw. */
function client(url, { fetcher = fetch, client: who = { name: 'assistant', version: '1.0.0' } } = {}) {
  let n = 0;
  return async (method, params, name) => {
    const res = await fetcher(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': VERSION, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: ++n, method,
        params: {
          ...params,
          _meta: { 'io.modelcontextprotocol/protocolVersion': VERSION, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': who },
        },
      }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${name || method}: ${body.error.message}`);
    return body.result || {};
  };
}

export function mcpSource(url, { tools = { search: 'search_site', read: 'read_page' }, ...options } = {}) {
  const request = client(url, options);
  const call = (name, args) => request('tools/call', { name, arguments: args }, name);
  return {
    async search(question, { except = '', max = 4, chars = 7000 } = {}) {
      const out = await call(tools.search, { query: String(question).slice(0, 2000), limit: 8, ...(except ? { exclude_path: except } : {}) });
      const results = (out.structuredContent && out.structuredContent.results) || [];
      const picked = [];
      let total = 0;
      for (const r of results) {
        if (picked.length >= max) break;
        if (typeof r.text !== 'string' || total + r.text.length > chars) continue;
        picked.push({ path: r.path || null, page: r.page || null, title: String(r.title || ''), text: r.text, ...(r.at ? { at: r.at } : {}) }); total += r.text.length;
      }
      return picked;
    },
    async read(path) {
      const out = await call(tools.read, { path });
      const p = out.structuredContent;
      return out.isError || !p || !Array.isArray(p.sections) ? null : { path: p.path, title: p.title, name: p.name, sections: p.sections };
    },
  };
}

/* The skills of a tool that is somewhere else, for assistant({ skills }):
   MCP's Skills extension (io.modelcontextprotocol/skills), where the tool
   writes a SKILL.md and its server offers it.

     skills: mcpSkills('https://example.com/mcp', { use: {
       'check-fit': { when: (question) => …, answer: 'evidence' },
     } })

   `use` names the skills this site takes, each with what skill() (skills.js)
   may be told. Nothing else the server offers is ever loaded: a skill is
   instructions, so a site takes only those it has read. It is asked for when
   a question needs it, and kept for an hour. The file must be the one the
   server's list describes (size and SHA-256), or it is not used. */
const HOUR = 3_600_000;
export function mcpSkills(url, { use = {}, ...options } = {}) {
  const request = client(url, options), kept = new Map();
  async function load(name) {
    const had = kept.get(name);
    if (had && Date.now() - had.at < HOUR) return had.skill;
    let entry, cursor;
    do {
      const page = await request('skills/list', cursor ? { cursor } : {});
      entry = (page.skills || []).find((s) => s.frontmatter && s.frontmatter.name === name);
      cursor = page.nextCursor;
    } while (!entry && cursor);
    if (!entry) throw new Error(`no skill "${name}" at ${url}`);
    const { contents = [] } = await request('resources/read', { uri: entry.uri }, entry.uri);
    const text = contents[0] && contents[0].text;
    const listed = Array.isArray(entry.resources) && entry.resources.find((r) => r.uri === entry.uri);
    const bytes = new TextEncoder().encode(text || '');
    const digest = 'sha256:' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!text || !listed || listed.size !== bytes.length || listed.digest !== digest) throw new Error(`the skill "${name}" is not the file its server describes`);
    const made = skill(text, use[name]);
    if (made.name !== name) throw new Error(`the skill "${name}" calls itself "${made.name}"`);
    kept.set(name, { skill: made, at: Date.now() });
    return made;
  }
  return async ({ question = '', named } = {}) => {
    const name = Object.hasOwn(use, named || '') ? named : Object.keys(use).find((k) => use[k].when && use[k].when(question));
    return name ? [await load(name)] : [];
  };
}
