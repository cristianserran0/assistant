/* A source for the assistant that is somewhere else: an MCP server.
   mcpSource(url) gives the search() and read() the assistant asks of a
   source, each a "tools/call" over HTTP. The server needs two read-only
   tools, one that searches and one that reads a page (`tools` names them),
   which answer with these as structuredContent:

     search  { query, limit, exclude_path }  ->  { results: [{ title, path, page, text }] }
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

const VERSION = '2026-07-28';

export function mcpSource(url, { tools = { search: 'search_site', read: 'read_page' }, fetcher = fetch, client = { name: 'assistant', version: '1.0.0' } } = {}) {
  let n = 0;
  async function call(name, args) {
    const res = await fetcher(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': VERSION, 'mcp-method': 'tools/call', 'mcp-name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: ++n, method: 'tools/call',
        params: {
          name, arguments: args,
          _meta: { 'io.modelcontextprotocol/protocolVersion': VERSION, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': client },
        },
      }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    return body.result || {};
  }
  return {
    async search(question, { except = '', max = 4, chars = 7000 } = {}) {
      const out = await call(tools.search, { query: String(question).slice(0, 2000), limit: 8, ...(except ? { exclude_path: except } : {}) });
      const results = (out.structuredContent && out.structuredContent.results) || [];
      const picked = [];
      let total = 0;
      for (const r of results) {
        if (picked.length >= max) break;
        if (typeof r.text !== 'string' || total + r.text.length > chars) continue;
        picked.push({ path: r.path || null, page: r.page || null, title: String(r.title || ''), text: r.text }); total += r.text.length;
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
