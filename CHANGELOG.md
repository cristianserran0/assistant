# Changelog

## 0.1.0

First version as its own repository. Before this it lived in `src/assistant/` and `worker/` of
[cristianserran0/cristianserrano.ar](https://github.com/cristianserran0/cristianserrano.ar);
the history of `app/` up to here is kept.

- `app/`: the chat. What a page and the assistant may ask of each other is one list
  (`app/host.ts`), and the first screen can be drawn when the page is built (`app/first.tsx`).
- `server/`: the server side for a Cloudflare Worker, and a source behind an MCP server.
- `ready/`: one script and one stylesheet for a page with no build of its own.
