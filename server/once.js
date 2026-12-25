/* A message sent twice is answered once. An agent that gave up waiting sends
   its message again, with the same messageId (Agent2Agent asks for one on every
   message); without this, the model would run again and spend the allowance twice
   for one answer.

   once(req, ctx, parts, work) -> what work() gave, now or the first time.
     parts   what makes it the same message: its id and its text. The text too,
             so a caller that numbers every message "1" still gets each answered.
     work    async; what it returns is kept for KEEP seconds. If it throws,
             nothing is kept, and sending again tries again.

   Kept in Cloudflare's cache, which needs no binding and costs nothing, under a
   hash: neither the message nor who sent it is stored, only the answer. While the
   first is being written a marker stands in its place, and the second waits for
   it. With ctx, the first is finished even if its caller has gone, which is when
   it will be asked for again.

   What it does not promise: the cache is one data centre's, so a retry that
   lands in another is a new question, and so are two sent in the same instant.
   Good enough to save an allowance; not for something that must never happen
   twice, such as a payment. */

const KEEP = 600;       // seconds an answer is kept
const WORKING = 30;     // seconds a marker stands: longer than an answer takes
const LOOK = 1000;      // milliseconds between looks, while the first is written

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function once(req, ctx, parts, work, { look = LOOK } = {}) {
  const cache = globalThis.caches && globalThis.caches.default;
  if (!cache) return work();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)));
  const name = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = new Request(new URL(`/api/kept/${name}`, req.url).href);
  const put = (body, seconds) => cache.put(key, Response.json(body, { headers: { 'cache-control': `max-age=${seconds}` } }));
  // the cache failing is no reason not to answer
  const quietly = (p) => p.catch((err) => { console.error('once: the cache failed', err); return undefined; });
  const kept = async () => { const r = await cache.match(key); return r && r.json(); };

  const until = Date.now() + WORKING * 1000;
  for (let found = await quietly(kept()); found; found = await quietly(kept())) {
    if ('answer' in found) return found.answer;
    if (Date.now() > until) break;
    await wait(look);
  }
  const doing = (async () => {
    await quietly(put({ working: true }, WORKING));
    try {
      const answer = await work();
      await quietly(put({ answer }, KEEP));
      return answer;
    } catch (err) {
      await quietly(cache.delete(key));
      throw err;
    }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(doing.catch(() => {}));
  return doing;
}
