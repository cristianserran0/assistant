// @ts-nocheck -- moved as it was from the script it used to be (plain JavaScript); typed when it is next changed
/* The assistant's answers as they arrive: streaming, a steady reveal,
   always-valid markdown. Three ideas:

   1. Arrival is decoupled from reveal. Chunks land in bursts; words appear
      one every WORD_MS, whatever the network does. Completion drains at the
      same pace -- it never snaps the rest in.
   2. Raw syntax never shows. The revealed prefix is trimmed of a ragged
      edge (cleanTrailingMarkdown) and rendered as markdown on every tick.
   3. The caller owns scrolling and messages; this file only reveals.

   Markdown is rendered by building DOM nodes (textContent, createElement),
   never by assigning HTML, so nothing the model writes can inject markup.
   Links are allowed only to this site's paths and to http(s). The
   components (Assistant.tsx) hand it a node to draw into: the same words
   are drawn again on every tick, which is this file's job, not React's. */
import { config } from './config';

var WORD_MS = 60;     // one word every 60 ms: a steady reading pace
var READ_AFTER_MS = 1100;    // the least the thinking step shows before what was read
var WORDS_AFTER_MS = 2400;   // the least before an answer's first word
var FADE_MS = 280;    // how long a new word takes to fade in (CSS .word)

// ---- 1. reveal ticker + network ----
export function stream(opts) {
  var controller = new AbortController();
  var stopped = false, done = false, failed = false;
  var buffer = '';
  var revealed = 0, times = [];          // words on screen, and when each appeared
  var alive = true, rafId = 0, lastTick = 0, poll = 0;

  // Words with the whitespace before them, so newlines (lists,
  // paragraphs) survive. A word still arriving isn't revealable yet.
  function words() { return buffer.match(/\s*\S+/g) || []; }
  function revealable(w) { return done || /\s$/.test(buffer) ? w.length : Math.max(0, w.length - 1); }
  function shown() {
    var w = words(), raw = w.slice(0, revealed).join(''), text = raw;
    // a table row shows whole: the line being written waits until the next one starts
    if (revealed < w.length || !done) text = holdTableRow(text);
    var out = cleanTrailingMarkdown(hideIncompleteLink(text));
    // A TABLE'S ROW FILLS AS IT IS WRITTEN: the row being written is shown
    // as far as it has got (PART), its cells still to come as skeletons.
    // (Not the header, and not the line under it.) Where the whole row has
    // already arrived it goes along (after SEP), so the row has its final
    // size from its first word.
    var filling = '', line = '';
    if (text.length < raw.length && ROW.test(lastLine(text))) {
      line = raw.slice(text.length).replace(/^\n/, '');
      if (line.indexOf('\n') >= 0) line = '';
      else line = cleanTrailingMarkdown(hideIncompleteLink(line));
    }
    // A table's columns are sized by all its rows. The rows that have
    // arrived but are not shown yet go in unseen (GHOST), so the columns
    // take their final widths from the first row and do not move as the
    // rest appear.
    // What has arrived also says whether the table is over: a line after it
    // that is no row, or the end of the answer. Once its last row is shown
    // (no ghosts left) the table is told so (LAST), and waits for no more.
    if (ROW.test(lastLine(out))) {
      var ghosts = [], over = done || !ROW.test(lastLine(text));
      if (text.length < raw.length && ROW.test(lastLine(text))) {
        var rest = buffer.slice(text.length).split('\n');
        for (var i = 0; i < rest.length && ROW.test(rest[i]) && (i < rest.length - 1 || done); i++) ghosts.push(GHOST + rest[i]);
        over = done || i < rest.length - 1 || (!!rest[i] && !/^\s*\|/.test(rest[i]));
      }
      // (under the header, the line being held is the one that divides: the row after it is the next)
      var next = ghosts.length && DIVIDER.test(ghosts[0].slice(1)) ? ghosts[1] : ghosts[0], whole = next ? next.slice(1) : '';
      if (next !== ghosts[0]) line = '';
      if (whole || (line && !/^\s*\|?[\s:|-]*$/.test(line))) filling = '\n' + PART + (whole && /^\s*\|?\s*$/.test(line) ? '' : line) + SEP + whole;
      out += filling;
      if (ghosts.length) out += '\n' + ghosts.join('\n');
      else if (over) out += '\n' + LAST;
    }
    return out;
  }
  function ages(now) {
    var out = [];
    for (var i = times.length - 1; i >= 0 && now - times[i] < FADE_MS; i--) out.unshift(now - times[i]);
    return out;
  }

  // Started on send, not on first chunk: it idles while there's nothing.
  // An answer written ahead arrives at once; the steps still take their
  // time, so it is thought about as any other: "Thinking" stays at least
  // READ_AFTER_MS, and no word shows before WORDS_AFTER_MS. The AI's own
  // answers are rarely that quick, so for them this changes little.
  var began = performance.now();
  function tick(now) {
    if (!alive) return;                  // a stale frame can't revive a stopped ticker
    var w = words();
    if (now - began >= WORDS_AFTER_MS && now - lastTick >= WORD_MS && revealed < revealable(w)) {
      revealed += 1; lastTick = now; times.push(now);
      opts.onReveal(shown(), ages(now));
    }
    rafId = requestAnimationFrame(tick);
  }
  function stopTicker() { alive = false; cancelAnimationFrame(rafId); clearInterval(poll); }
  rafId = requestAnimationFrame(tick);

  // Completion: the network is done AND the reveal has caught up.
  poll = setInterval(function () {
    if (!done || failed || stopped) return;
    if (revealed >= words().length) {
      stopTicker();
      if (!buffer.trim()) return fail('empty');
      opts.onDone(shown(), false);
    }
  }, 50);

  function fail(kind) {
    if (stopped || failed) return;
    failed = true; stopTicker(); opts.onError(kind);
  }

  // A written answer (the assistant patterns page): the same reveal, fed in
  // uneven bursts like the network, so the patterns can be judged
  // streaming without calling the model.
  if (opts.text !== undefined) {
    // As the Worker does: what was read arrives first, then the words.
    var at = 0, source = opts.text;
    setTimeout(function () { if (!stopped && opts.onRead) opts.onRead(opts.read || []); }, 700);
    setTimeout(function feed() {
      if (stopped || failed) return;
      if (at >= source.length) { done = true; return; }
      var n = 1 + Math.floor(Math.random() * 18);
      buffer += source.slice(at, at + n); at += n;
      setTimeout(feed, Math.random() < 0.15 ? 300 : 30);
    }, 1800);
    return { stop: stopNow };
  }

  fetch(opts.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts.body),
    signal: controller.signal,
  }).then(function (res) {
    if (!res.ok) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        fail(j.error || (res.status === 429 ? 'rate' : 'model'));
      });
    }
    // what the Worker read for this answer (server/assistant.js, x-assistant-read)
    if (opts.onRead) {
      // (not named read: that is the reading loop below, and a var of
      // the same name would replace it -- every answer failed that way)
      var pages = [];
      try { pages = JSON.parse(decodeURIComponent(res.headers.get('x-assistant-read') || '%5B%5D')); } catch (e) {}
      // not before the thinking step has had its moment (READ_AFTER_MS)
      setTimeout(function () { if (!stopped && !failed) opts.onRead(Array.isArray(pages) ? pages : []); }, Math.max(0, READ_AFTER_MS - (performance.now() - began)));
    }
    // questions to offer under a written answer (x-assistant-suggestions)
    if (opts.onSuggest) {
      var follow = [];
      try { follow = JSON.parse(decodeURIComponent(res.headers.get('x-assistant-suggestions') || '%5B%5D')); } catch (e) {}
      if (!stopped && Array.isArray(follow) && follow.length) opts.onSuggest(follow);
    }
    // SSE with a persistent line buffer: chunks split mid-line, and a
    // naive split per chunk would silently drop text.
    var reader = res.body.getReader(), decoder = new TextDecoder(), pending = '';
    function read() {
      return reader.read().then(function (r) {
        if (stopped) return;
        if (r.done) { done = true; return; }
        pending += decoder.decode(r.value, { stream: true });
        var lines = pending.split('\n');
        pending = lines.pop();           // keep the partial line for next time
        lines.forEach(function (line) {
          var s = line.trim();
          if (s.indexOf('data:') !== 0) return;
          var payload = s.slice(5).trim();
          if (payload === '[DONE]') return;
          // The OpenAI-style shape {choices:[{delta:{content}}]} first:
          // Workers AI's own {response} beside it is sometimes a number
          // (" 2021" arrives as 2021, its space gone: "Dec2021").
          try {
            var j = JSON.parse(payload);
            var c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
            buffer += typeof c === 'string' ? c : typeof j.response === 'string' ? j.response : j.response != null ? String(j.response) : '';
          } catch (e) {}
        });
        return read();
      });
    }
    return read();
  }).catch(function (err) {
    if (stopped || (err && err.name === 'AbortError')) return;   // stopping is not an error
    fail('network');
  });

  // Stop, in this order: guard late handlers, cancel the fetch, freeze
  // the reveal, leave a clean, valid partial.
  function stopNow() {
    if (stopped || failed) return;
    stopped = true;
    controller.abort();
    stopTicker();
    opts.onDone(shown(), true);
  }
  return { stop: stopNow };
}

// ---- 2. never show raw syntax ----
// Copied as-is from the brief.
export function cleanTrailingMarkdown(text) {
  var lines = text.replace(/\s+$/, '').split('\n');
  while (lines.length) {
    var last = lines[lines.length - 1].trim();
    if (last === '' || /^#{1,6}$/.test(last) || /^([-*_])\1{0,2}$/.test(last) ||
        /^[-*•]$/.test(last) || /^\d+[.)]$/.test(last) || /^#{1,6}\s*$/.test(last)) {
      lines.pop();
    } else break;
  }
  var out = lines.join('\n');
  // Inside a code block still being written, marks are code: nothing to close.
  if ((out.match(/^\s*```/gm) || []).length % 2) return out;
  // Outside code blocks and quoted code, close what is open.
  var prose = out.replace(/^\s*```[\s\S]*?^\s*```.*$/gm, '').replace(/`[^`\n]*`/g, '');
  if ((prose.match(/\*\*/g) || []).length % 2) out += '**';
  if ((prose.replace(/\*\*/g, '').match(/\*/g) || []).length % 2) out += '*';
  if ((prose.match(/`/g) || []).length % 2) out += '`';
  return out;
}
// While streaming, the last line is still being written; a table row
// with half its cells would draw a ragged row, so it waits.
function holdTableRow(text) {
  var cut = text.lastIndexOf('\n');
  return /^\s*\|/.test(text.slice(cut + 1)) ? text.slice(0, cut + 1) : text;
}
// Added to the brief's trimmer: a link still arriving ("[the wo" or
// "[the work](/wo") is held back until it's complete.
/** The last line that has anything on it. */
function lastLine(text) { var l = text.replace(/\s+$/, '').split('\n'); return l[l.length - 1] || ''; }
// Marks a table row that is there for the columns' widths only (shown()).
var GHOST = '\u0000';
// Marks a table row shown while it is still being written; after SEP, the whole row where it has arrived.
var PART = '\u0001', SEP = '\u0003';
// A line after a table's rows: no more rows are coming (shown()).
var LAST = '\u0002';
function hideIncompleteLink(text) {
  return text.replace(/\[[^\]\n]*$/, '').replace(/\[[^\]\n]*\]\([^)\s]*$/, '');
}

// ---- markdown -> DOM (paragraphs, lists, headings, bold, italic, code, links) ----
var INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g;
// A link the model wrote: kept only if it goes somewhere of the site's --
// one of its pages (not the bare "/", which models use as a placeholder),
// or an address the site allows (config.ts, `links`). Anything else shows
// as plain text: a visitor who talks the model into writing a link to
// some other site (prompt injection) gets words, not a link. So does a
// link to the page the visitor is already on (the prompt says so too;
// this holds when the model forgets).
function here(u) {
  var trim = function (p) { return p.replace(/[?#].*$/, '').replace(/\/?$/, '/'); };
  return u.charAt(0) === '/' && trim(u) === trim(location.pathname);
}
var PAGE = /^\/(?!\/)/;
function safeHref(u) {
  var allowed = config().links;
  return u !== '/' && !here(u) && (PAGE.test(u) || (allowed && allowed.test(u))) ? u : null;
}
export function renderInline(parent, text) {
  var at = 0, m;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text))) {
    if (m.index > at) parent.appendChild(document.createTextNode(text.slice(at, m.index)));
    var node;
    var from = m[1] !== undefined && /^\^(.+)$/.exec(m[1]);
    if (from && PAGE.test(m[2])) {
      // [^CV](/#skills) -- where what was just said comes from: the system's
      // source chip. On the page the visitor is on, it takes them to the part.
      node = document.createElement('a'); node.className = 'source'; node.href = m[2]; node.textContent = from[1];
      if (here(m[2])) node.setAttribute('data-go', '');
      else if (/\.(pdf|txt)$/i.test(node.pathname)) node.target = '_blank';
    } else if (m[1] !== undefined) {
      // go:/path#section -- the assistant taking the visitor somewhere
      // (the page moves: host.ts, goTo): a link of this site, any page,
      // the one they are on included.
      var go = /^go:(\/(?!\/)[^\s]*)$/.exec(m[2]);
      var href = go ? go[1] : safeHref(m[2]);
      if (href) {
        node = document.createElement('a'); node.href = href; node.textContent = m[1];
        if (go) node.setAttribute('data-go', '');
        // another site, or a file, opens in a new tab
        else if (/^http/.test(node.protocol) && (node.host !== location.host || /\.pdf$/i.test(node.pathname))) node.target = '_blank';
      } else node = document.createTextNode(from ? from[1] : m[1]);
    } else if (m[3] !== undefined) {   // ***both***
      node = document.createElement('strong'); var em = document.createElement('em'); em.textContent = m[3]; node.appendChild(em);
    } else if (m[4] !== undefined) { node = document.createElement('strong'); node.textContent = m[4]; }
    else if (m[5] !== undefined) { node = document.createElement('em'); node.textContent = m[5]; }
    else { node = document.createElement('code'); node.textContent = m[6]; }
    parent.appendChild(node);
    at = INLINE.lastIndex;
  }
  if (at < text.length) parent.appendChild(document.createTextNode(text.slice(at)));
}
// Line by line, into blocks: paragraphs, headings, lists, quotes, code
// blocks, tables and rules (their spacing is one rhythm, in
// assistant.css). Runs of "- " or "1. " lines become a list even straight
// after a sentence with no blank line (models write it that way); other
// lines gather into paragraphs, and a blank line ends one. Headings are
// h3 (# and ##) and h4 (### and smaller): the assistant's own title is the h2.
var BULLET = /^\s*[-*•]\s+/, NUMBER = /^\s*\d+[.)]\s+/, FENCE = /^\s*```\s*([\w+#.-]*)\s*$/,
    RULE = /^\s*([-*_])(\s*\1){2,}\s*$/, QUOTE = /^\s*>\s?(.*)$/, HEADING = /^\s*(#{1,6})\s+(.*)$/,
    ROW = /^\s*\|/, DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
function make(tag, cls) { var n = document.createElement(tag); if (cls) n.className = cls; return n; }
// THE ROWS BEING WRITTEN, MADE SEAMLESS. After the columns are known, each
// cell of a table still being written is dressed for how far it has got
// (data-got): what is not written yet is there unseen, holding the cell's
// final size; a cell not reached wears a skeleton; and what changes fades:
// a row's skeletons in, a cell's skeleton out as its words or mark come in.
// The block is drawn again every tick, so when each thing first showed is
// remembered (memo) and every animation is set to its age (a negative
// delay): it carries on instead of restarting. The skeletons' pulse is set
// to the clock for the same reason.
function veil(table, memo) {
  var now = performance.now(), r = -1;
  function age(key) { if (!memo[key]) memo[key] = now; return now - memo[key]; }
  function bar(box, n, state, old) {
    var w = box.appendChild(make('span')), b = w.appendChild(make('span', 'skeleton'));
    w.setAttribute('data-wait', state); w.setAttribute('aria-hidden', 'true');
    if (state) w.style.animationDelay = (-old) + 'ms';
    if (n) b.setAttribute('data-length', 'short');
    b.textContent = '\u00a0'; b.style.animationDelay = '-' + Math.round(now) + 'ms';
  }
  [].forEach.call(table.tBodies[0].rows, function (tr) {
    if (tr.hasAttribute('data-ghost')) return;
    r++;
    var born = tr.hasAttribute('data-skeleton') || tr.hasAttribute('data-filling') ? age('row' + r) : FADE_MS;
    [].forEach.call(tr.cells, function (td, n) {
      var box = td.firstElementChild, got = td.getAttribute('data-got'), key = r + ':' + n;
      if (!box) return;
      if (got === 'no') { memo[key + 'w'] = true; box.setAttribute('data-unseen', ''); bar(box, n, born < FADE_MS ? 'in' : '', born); return; }
      if (got && got !== 'all') unseeAfter(box, +got);
      if (!memo[key + 'w']) return;                 // it never wore a skeleton: nothing to cross-fade
      var old = age(key);
      if (old >= FADE_MS) return;
      if (box.hasAttribute('data-mark')) [].forEach.call(box.children, function (x) { x.setAttribute('data-arriving', ''); x.style.animationDelay = (-old) + 'ms'; });
      bar(box, n, 'out', old);
    });
  });
}
// A cell's words after the first `count` are there unseen.
function unseeAfter(box, count) {
  var walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), nodes = [], seen = 0;
  while (walk.nextNode()) nodes.push(walk.currentNode);
  nodes.forEach(function (node) {
    var parts = node.nodeValue.split(/(\s+)/), keep = '', rest = '';
    parts.forEach(function (part) {
      if (/\S/.test(part)) seen++;
      if (seen > count) rest += part; else keep += part;
    });
    if (!rest) return;
    var hid = make('span'); hid.setAttribute('data-unseen', ''); hid.textContent = rest;
    node.parentNode.insertBefore(hid, node.nextSibling);
    node.nodeValue = keep;
  });
}
function cells(line) { return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); }
// WHAT IS DRAWN IS KEPT. An answer is a run of blocks, set apart by empty
// lines (a paragraph, a list, a table, a code block). A streaming answer
// is drawn again every tick, and only what changed is: a block whose
// text is the same as last time keeps its nodes, untouched, so whatever
// the reader did to it stays (a table sorted, scrolled, or unpinned; text
// selected), and a block still being written is the only one redrawn.
// A BLOCK IS FINISHED once another follows it, or the answer has ended
// (use): from then its tables can be sorted and pinned; until then they
// show the same controls, not yet available.
// When the answer ends, its message is drawn in a new node: the blocks
// just streamed move across to it instead of being drawn once more.
// (with: { use, icon } -- use: the answer has ended. icon(name): one of
// the site's icons, as a node.)
var drawn = new WeakMap();   // per node drawn into: its blocks { src, done, nodes }
var streamed = null;         // the answer last drawn while streaming: { target, blocks }
function blocksOf(md) {
  var out = [], lines = [], code = false;
  md.split('\n').forEach(function (line) {
    var bare = line.charAt(0) === GHOST || line.charAt(0) === PART ? line.slice(1) : line;
    if (code) { lines.push(line); if (/^\s*```\s*$/.test(bare)) code = false; return; }
    if (FENCE.test(bare)) code = true;
    if (!bare.trim()) { if (lines.length) out.push(lines.join('\n')); lines = []; return; }
    lines.push(line);
  });
  if (lines.length) out.push(lines.join('\n'));
  return out;
}
function finish(block, icon) {
  block.done = true;
  block.nodes.forEach(function (node) {
    if (node.nodeType !== 1) return;
    [].forEach.call(node.querySelectorAll('.data-table-frame'), function (frame) {
      // the row still to come goes with the writing (this block is kept, not drawn again)
      [].forEach.call(frame.querySelectorAll('tr[data-skeleton], [data-wait]'), function (x) { x.parentNode.removeChild(x); });
      [].forEach.call(frame.querySelectorAll('table[aria-busy]'), function (t) { t.removeAttribute('aria-busy'); });
      [].forEach.call(frame.querySelectorAll('th button'), function (b) { b.disabled = false; });
      useTable(frame, icon);
    });
  });
}
export function renderMarkdown(target, md, opts) {
  var use = !!(opts && opts.use), icon = (opts && opts.icon) || function () { return make('span'); };
  var before = drawn.get(target);
  if (!before && use && streamed && streamed.target !== target && !streamed.target.isConnected) { before = streamed.blocks; streamed = null; }
  before = before || [];
  var list = blocksOf(md), blocks = list.map(function (src, i) {
    var done = use || i < list.length - 1, old = before[i];
    if (old && old.src === src) { before[i] = null; if (done && !old.done) finish(old, icon); return old; }
    // (memo: what a block being written remembers from one drawing to the next -- when things first showed)
    var box = make('div'), memo = (old && old.memo) || {};
    drawBlock(box, src, done, icon, memo);
    return { src: src, done: done, memo: memo, nodes: [].slice.call(box.childNodes) };
  });
  before.forEach(function (old) { if (old) old.nodes.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); }); });
  var at = target.firstChild;
  blocks.forEach(function (block) {
    block.nodes.forEach(function (n) { if (n === at) at = at.nextSibling; else target.insertBefore(n, at); });
  });
  while (at) { var next = at.nextSibling; target.removeChild(at); at = next; }
  drawn.set(target, blocks);
  if (!use) streamed = { target: target, blocks: blocks };
}
function drawBlock(target, md, use, icon, memo) {
  memo = memo || {};
  var tables = [];
  var p = null, list = null, listOrdered = false, quote = null, qp = null, table = null, code = null;
  function end() { p = null; list = null; quote = null; qp = null; table = null; }
  md.split('\n').forEach(function (line) {
    if (line === LAST) { if (table) table.setAttribute('data-last', ''); return; }
    var ghost = line.charAt(0) === GHOST, part = line.charAt(0) === PART;
    if (ghost || part) line = line.slice(1);
    // inside a code block, every line is code until the closing fence
    if (code) {
      if (/^\s*```\s*$/.test(line)) code = null;
      else code.textContent += (code.textContent ? '\n' : '') + line;
      return;
    }
    var fence = line.match(FENCE);
    if (fence) {
      end();
      var box = make('div', 'assistant-code');
      if (fence[1]) box.appendChild(make('span')).textContent = fence[1];
      var pre = make('pre');                 // it wraps (base.css): nothing scrolls sideways
      code = pre.appendChild(make('code'));
      box.appendChild(pre);
      target.appendChild(box);
      return;
    }
    if (!line.trim()) { end(); return; }
    if (RULE.test(line)) { end(); target.appendChild(make('hr')); return; }
    var h = line.match(HEADING);
    if (h) { end(); var head = make(h[1].length <= 2 ? 'h3' : 'h4'); renderInline(head, h[2]); target.appendChild(head); return; }
    var q = line.match(QUOTE);
    if (q) {
      if (!quote) { end(); quote = target.appendChild(make('blockquote')); }
      if (!q[1].trim()) { qp = null; return; }
      if (qp) qp.appendChild(make('br')); else qp = quote.appendChild(make('p'));
      renderInline(qp, q[1]);
      return;
    }
    if ((part && table) || ROW.test(line)) {     // (a row being written may have nothing of its own yet: PART, then SEP)
      if (!part && DIVIDER.test(line)) {            // the line under the header row; it may say how a column lines up (---: or :---)
        if (table) table.setAttribute('data-said', cells(line).map(function (c) { return /^:-+:$/.test(c) ? '' : /:$/.test(c) ? 'e' : /^:/.test(c) ? 's' : ''; }).join(','));
        return;
      }
      if (!table) {
        end();
        // the system's data table in its frame (data-table.css), placed by .assistant-table
        // (the system's dataset has a toolbar with a search; the assistant's tables leave it out for now)
        var place = make('div', 'assistant-table'), frame = place.appendChild(make('div', 'data-table-frame')),
            scroll = frame.appendChild(make('div', 'data-table-scroll'));
        scroll.tabIndex = 0;
        table = scroll.appendChild(make('table', 'data-table'));
        target.appendChild(place);
        watchTable(frame, table);
        if (use) tables.push(frame);
        var row = table.appendChild(make('thead')).appendChild(make('tr'));
        // a header sorts by its column: a button around its word; the first one is followed by the pin
        cells(line).forEach(function (c, n) {
          var th = row.appendChild(make('th')), b = th.appendChild(make('button'));
          th.scope = 'col'; b.type = 'button'; b.disabled = !use;
          renderInline(b, c);
          // the arrow's place is kept from the start, so sorting never moves the columns
          var arrow = b.appendChild(make('span')); arrow.setAttribute('aria-hidden', 'true'); arrow.setAttribute('data-way', 'arrow-up');
          arrow.appendChild(icon('arrow-up'));
          if (n) return;
          var pin = th.appendChild(make('button', 'data-table-pin'));
          pin.type = 'button'; pin.disabled = !use; pin.setAttribute('aria-pressed', 'true');
          pin.setAttribute('aria-label', 'Keep the first column in view');
          pin.appendChild(icon('pushpin'));
        });
        table.appendChild(make('tbody'));
        return;
      }
      var tr = table.tBodies[0].appendChild(make('tr'));
      if (ghost) { tr.setAttribute('data-ghost', ''); tr.setAttribute('aria-hidden', 'true'); }
      // (a cell's text sits in a box of its own: in a row that is there unseen, a ghost
      // or one the filter left out, the box has no height and still gives the column its width)
      if (part) {
        // each cell says how far it has got (veil() below hides the rest and puts the skeletons):
        // 'no' not reached, a number of words shown so far, or 'all'
        var bits = line.split(SEP), written = bits[0].trim() ? cells(bits[0]) : [], whole = bits[1] ? cells(bits[1]) : null;
        tr.setAttribute('data-filling', '');
        if (whole) tr.setAttribute('data-whole', '');
        [].forEach.call(table.tHead.rows[0].cells, function (th, n) {
          var td = tr.appendChild(make('td')), box = td.appendChild(make('div'));
          var reached = n < written.length && (!!written[n] || n < written.length - 1), got = 'all';
          if (!reached) got = 'no';
          else if (whole && n === written.length - 1) {
            var try_ = make('div'); cell(try_, written[n], icon);
            if (!try_.hasAttribute('data-mark')) got = String((try_.textContent.match(/\S+/g) || []).length);
          }
          td.setAttribute('data-got', got);
          if (whole) cell(box, whole[n] || '', icon);
          else if (reached) cell(box, written[n], icon);
          else box.textContent = '\u00a0';
        });
        return;
      }
      var written = cells(line);
      written.forEach(function (c) { cell(tr.appendChild(make('td')).appendChild(make('div')), c, icon); });
      return;
    }
    var ordered = NUMBER.test(line);
    if (ordered || BULLET.test(line)) {
      if (!list || listOrdered !== ordered) {
        end();
        list = target.appendChild(make(ordered ? 'ol' : 'ul')); listOrdered = ordered;
      }
      p = null;
      renderInline(list.appendChild(make('li')), line.replace(ordered ? NUMBER : BULLET, ''));
      return;
    }
    list = null; quote = null; table = null;
    if (p) p.appendChild(make('br'));
    else p = target.appendChild(make('p'));
    renderInline(p, line);
  });
  // A TABLE STILL BEING WRITTEN ends in a row of skeletons, where its next
  // row will be: there from the moment its header is, and gone once its
  // last row is shown and what has arrived says no more are coming (LAST),
  // or the table is finished (another block follows, or the answer ended).
  // This block is drawn again every tick, so each skeleton's pulse is set
  // to the clock (a negative delay): it carries on instead of restarting.
  if (!use && table && !table.hasAttribute('data-last') && !table.tBodies[0].querySelector('tr[data-filling]')) {
    var body = table.tBodies[0], wait = make('tr');
    wait.setAttribute('data-skeleton', ''); wait.setAttribute('aria-hidden', 'true');
    [].forEach.call(table.tHead.rows[0].cells, function () {
      var td = wait.appendChild(make('td')); td.setAttribute('data-got', 'no');
      td.appendChild(make('div')).textContent = '\u00a0';
    });
    body.insertBefore(wait, body.querySelector('tr[data-ghost]'));
    table.setAttribute('aria-busy', 'true');
  }
  var veiled = use ? null : table;
  // what each column is, from all its cells (see "what a cell is")
  [].forEach.call(target.querySelectorAll('.data-table'), function (t) {
    var rows = [].slice.call(t.tBodies[0].rows).filter(function (tr) { return !tr.hasAttribute('data-skeleton') && (!tr.hasAttribute('data-filling') || tr.hasAttribute('data-whole')); }), said = (t.getAttribute('data-said') || '').split(','),
        wait = t.tBodies[0].querySelector('tr[data-skeleton], tr[data-filling]:not([data-whole])');
    [].forEach.call(t.tHead.rows[0].cells, function (th, i) {
      var tds = rows.map(function (tr) { return tr.cells[i]; }).filter(Boolean);
      // a column holding a sentence (40 characters or more in any cell) keeps a reading width (data-long),
      // so in a table that scrolls it is not squeezed into a tall, narrow strip
      if (tds.some(function (td) { return td.textContent.trim().length >= 40; })) tds.forEach(function (td) { td.setAttribute('data-long', ''); });
      var full = tds.map(function (td) { return td.firstElementChild; }).filter(function (b) { return b && !b.hasAttribute('data-empty'); });
      var marks = full.filter(function (b) { return b.hasAttribute('data-mark'); }).length;
      if (marks) {
        // a column of yes and no: whatever else is written in it is in between
        if (marks * 2 >= full.length) full.forEach(function (b) { if (!b.hasAttribute('data-mark')) between(b, icon); });
        return;
      }
      if (said[i] === 's' || !amounts(full.map(function (b) { return b.textContent.trim(); }), th.textContent.trim(), said[i] === 'e')) return;
      th.setAttribute('data-number', '');
      tds.forEach(function (td) { td.setAttribute('data-number', ''); });
      if (wait && wait.cells[i]) wait.cells[i].setAttribute('data-number', '');
    });
  });
  if (veiled) veil(veiled, memo);
  tables.forEach(function (frame) { useTable(frame, icon); });
}

// Where a table stands in its frame, said on the frame for its styles
// (data-table.css): whether it scrolls, whether columns are cut at either
// edge, and whether the first column is held in place (while it scrolls
// and its pin is on). Measured when it is
// drawn, when its size changes, and as it scrolls. A table still being
// written is drawn again every tick: one observer for all of them, which
// lets go of a table once it has left the page.
function flag(node, name, on) { if (on) node.setAttribute(name, ''); else node.removeAttribute(name); }
function measureTable(frame) {
  var scroll = frame.querySelector('.data-table-scroll'), first = scroll && scroll.querySelector('th');
  if (!scroll || !first) return;
  var room = scroll.scrollWidth - scroll.clientWidth, at = Math.abs(scroll.scrollLeft);
  flag(frame, 'data-scrolls', room > 1);
  flag(frame, 'data-hold', room > 1 && !frame.hasAttribute('data-unpinned'));
  flag(frame, 'data-scrolled', at > 1);
  flag(frame, 'data-more', at < room - 1);
}
var tableSizes = typeof ResizeObserver === 'function' ? new ResizeObserver(function (entries) {
  entries.forEach(function (e) {
    var frame = e.target.closest('.data-table-frame');
    if (!e.target.isConnected || !frame) { tableSizes.unobserve(e.target); return; }
    measureTable(frame);
    frame.setAttribute('data-live', '');
  });
}) : null;
function watchTable(frame, table) {
  var scroll = frame.querySelector('.data-table-scroll');
  scroll.addEventListener('scroll', function () { measureTable(frame); }, { passive: true });
  if (tableSizes) { tableSizes.observe(scroll); tableSizes.observe(table); }
}

// A finished table is used like any table: a header sorts by its column
// (ascending, descending, then the order it was written in). Numbers
// sort as numbers. The pin lets go of the first column or holds it.
// WHAT A CELL IS, AND WHAT A COLUMN IS. Told from the text alone.
// - Text, as written.
// - A mark: a cell that is a tick or a cross is drawn as the icon and read
//   out as Yes or No; "~" is in between. Words may follow the sign
//   ("✓ from 2026"). In a column that is mostly marks, a cell of words
//   alone ("Only in EU") is in between too. It sorts no, in between, yes.
// - Nothing: empty or only a dash; quieter, and last however the column
//   is sorted.
// - AN AMOUNT OR A NAME. A number can say how much (a price, a weight, a
//   count), to be compared: its column lines up on the right and sorts by
//   value. Or it can only name something (a year, a postcode, a version):
//   that is text, on the left. A column is amounts when every cell in it
//   is a number and:
//     the writer said so, with "---:" under its header (":---" says text); or
//     its cells share one unit, currency, or percent sign ("1,299 €",
//     "13.5 h", "98%"); cells in different units ("512 GB", "1 TB") cannot
//     be compared as written, and stay text; or
//     they are bare numbers and nothing says they are names: not all years
//     (1900 to 2099), none starting with a zero, and the header is not a
//     name's (Year, Code, ID, Version…). A header that asks how much
//     (Price, Count, Score…) settles it the other way.
var PARTS = /^[-+]?\s?([$€£])?\s?(\d[\d.,]*)\s*(%|€|\$|£|[a-zA-Zµ″"]{1,4})?$/,
    SIGN = /^(?:([✓✔✅☑])|([✗✘❌✕])|(~|◐))\uFE0F?(?:\s+(\S.*))?$/, NONE = /^[-–—]?$/,
    HOW_MUCH = /\b(price|cost|amount|total|sum|count|qty|quantity|score|rating|weight|size|length|height|width|depth|speed|rate|share|visits|views)\b/i,
    A_NAME = /\b(year|released|launched|founded|since|date|id|code|zip|postcode|postal|version|phone|ref|sku|isbn)\b|#|\bno\.?$/i,
    SAID = { yes: 'Yes', partly: 'Partly', no: 'No' };
function sign(box, mark, icon) {
  box.setAttribute('data-mark', mark);
  var s = make('span'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', SAID[mark]);
  s.appendChild(icon(mark === 'yes' ? 'tick' : mark === 'no' ? 'close' : 'wave'));
  box.insertBefore(s, box.firstChild);
}
function cell(box, text, icon) {
  var m = text.match(SIGN);
  if (m) {
    if (m[4]) renderInline(box.appendChild(make('span')), m[4]);
    sign(box, m[1] ? 'yes' : m[2] ? 'no' : 'partly', icon);
    return;
  }
  if (NONE.test(text)) box.setAttribute('data-empty', '');
  renderInline(box, text);
}
// Words in a column of marks: in between, with the words kept.
function between(box, icon) {
  var note = make('span');
  while (box.firstChild) note.appendChild(box.firstChild);
  box.appendChild(note);
  sign(box, 'partly', icon);
}
function amounts(texts, head, said) {
  var parts = texts.map(function (t) { return t.match(PARTS); }), units = {};
  if (!texts.length || parts.some(function (m) { return !m; })) return false;
  if (said) return true;
  parts.forEach(function (m) { units[(m[1] || m[3] || '').toLowerCase()] = 1; });
  units = Object.keys(units);
  if (units.length > 1) return false;
  if (units[0] || HOW_MUCH.test(head)) return true;
  if (A_NAME.test(head)) return false;
  return !texts.every(function (t) { return /^(19|20)\d\d$/.test(t); }) && !texts.some(function (t) { return /^0\d/.test(t); });
}
// A cell's value for sorting: an amount, a mark's place, text, or null for nothing.
function valueOf(td) {
  var box = td && td.firstElementChild, mark = box && box.getAttribute('data-mark'), text = td ? td.textContent.trim() : '';
  if (mark) return mark === 'yes' ? 1 : mark === 'no' ? 0 : 0.5;
  if (!td || (box && box.hasAttribute('data-empty'))) return null;
  return td.hasAttribute('data-number') ? parseFloat(text.replace(/[^\d.-]/g, '')) : text;
}
function useTable(frame, icon) {
  var table = frame.querySelector('table'), body = table.tBodies[0],
      heads = [].slice.call(table.tHead.rows[0].cells), rows = [].slice.call(body.rows), col = -1, dir = 0;
  function draw() {
    var list = rows.slice();
    if (dir) list.sort(function (a, b) {
      var x = valueOf(a.cells[col]), y = valueOf(b.cells[col]);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;   // nothing comes last, either way
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
    list.forEach(function (tr) { body.appendChild(tr); });
    heads.forEach(function (th, i) {
      if (i === col && dir) th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
      var b = th.querySelector('button'), arrow = b.querySelector('span[aria-hidden]'), way = i === col && dir ? (dir > 0 ? 'arrow-up' : 'arrow-down') : '';
      if (way && arrow.getAttribute('data-way') !== way) { arrow.textContent = ''; arrow.appendChild(icon(way)); arrow.setAttribute('data-way', way); }
    });
    measureTable(frame);
  }
  heads.forEach(function (th, i) {
    th.querySelector('button').addEventListener('click', function () {
      if (col !== i) { col = i; dir = 1; } else dir = dir === 1 ? -1 : dir === -1 ? 0 : 1;
      draw();
    });
  });
  var pin = frame.querySelector('.data-table-pin');
  if (pin) pin.addEventListener('click', function () {
    var on = frame.hasAttribute('data-unpinned');
    flag(frame, 'data-unpinned', !on); pin.setAttribute('aria-pressed', String(on));
    measureTable(frame);
  });
}

// The newest words fade in. Every tick draws the block being written
// again, so each fading word gets a negative animation-delay for its age:
// its fade carries on from where it was instead of restarting. (A block
// that was kept still has its words as they were: counted, left alone.) (Set through the
// CSSOM, which the CSP allows.)
var seen = new WeakMap();   // per answer being written: when each of its words first showed
export function fadeNewest(root, ageList) {
  // Which words are new is read from what is drawn, not from what was
  // revealed: a revealed word may still be held back (a table row waits
  // to be whole, a link to be complete), and marks like "|" or "-" are
  // words to the reveal but draw nothing. Counting those faded words that
  // were already there, again and again: the flicker. A row let go at
  // once fades in whole.
  var now = performance.now(), times = seen.get(root);
  if (!times) { times = []; seen.set(root, times); }
  var nodes = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    var n = walk.currentNode;
    if (/\S/.test(n.nodeValue) && !(n.parentElement && n.parentElement.closest('[data-ghost], [data-unseen], [data-wait]'))) nodes.push(n);
  }
  var at = 0;
  nodes.forEach(function (node) {
    if (node.parentElement && node.parentElement.className === 'word') { if (at >= times.length) times.push(now); at++; return; }
    var parts = node.nodeValue.split(/(\s+)/), frag = [], fresh = false;
    parts.forEach(function (part) {
      if (!/\S/.test(part)) { frag.push(document.createTextNode(part)); return; }
      if (at >= times.length) times.push(now);
      var age = now - times[at++];
      if (age < FADE_MS) {
        var s = document.createElement('span');
        s.className = 'word'; s.textContent = part;
        s.style.animationDelay = (-age) + 'ms';
        frag.push(s); fresh = true;
      } else frag.push(document.createTextNode(part));
    });
    if (!fresh) return;
    var parent = node.parentNode;
    frag.forEach(function (x) { parent.insertBefore(x, node); });
    parent.removeChild(node);
  });
  times.length = at;   // fewer words than before (a held line): forget the rest
}
