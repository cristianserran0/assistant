/* The assistant's state, in one place.

   The chats, the open one, the answer being written, the screenshot
   waiting to be sent, and whether the page goes with the question. The
   components (Assistant.tsx) draw what is here and call the actions below;
   nothing else changes it.

   Every chat of the visit is kept in sessionStorage ("agent-chats"), the
   kept ones also in localStorage ("agent-kept"), the open one's id in
   "agent-current". (The keys still say "agent": renaming them would drop
   visitors' chats.)

   The stream itself (pacing, the word fade, the markdown) is stream.ts. */
import { useSyncExternalStore } from 'react';
import { config, type Specimen } from './config';
import { host } from './host';
import { offline, type Message } from './data';
import { stream } from './stream';

/** `name`: what the visitor called it, if they did; never sent anywhere. */
export interface Chat { id: string; name?: string; kept: boolean; updated: number; messages: Message[]; specimen?: boolean }
/** The answer in progress: its step line, and the words shown so far. */
/** What the assistant is doing: the step line's icon follows it. */
export type Doing = 'think' | 'read' | 'shot' | 'fallback' | 'went';
export interface Turn { step: string; doing: Doing; working: boolean; shown: string | null; ages: number[] }
export interface Shot { data: string; thumb: string }
/** A part of the page: its section's heading ("intro": the top), the part's own name if it is inside one, and what the chip says. */
/** …or text the visitor selected, on the page or in an answer (`quote`): then heading and part are empty. */
export interface Pick { heading: string; part: string; label: string; quote?: string; kind?: 'selection' | 'answer' | 'control' | 'part' }
export interface State {
  chats: Chat[];
  chat: Chat;
  turn: Turn | null;
  shot: Shot | null;
  picks: Pick[];        // the parts of the page the visitor pointed at (the chips in the input)
  asked: number;        // counts questions: the log pins the newest to the top
  settled: number;      // counts finished turns: the log settles its space
}

export const LIMIT = 12000;       // characters of a question (server/assistant.js, MAX_QUESTION)
export const SHOW_FROM = 10000;   // the count shows from here
/** From here on no new chat is offered (Assistant.tsx). One is never dropped to
    make room: only the visitor deletes a chat. */
export const MAX_CHATS = 20;

/* (There is no browser when the first screen is drawn: first.tsx.) */
const browser = typeof window !== 'undefined';
const local = browser ? window.localStorage : null, session = browser ? window.sessionStorage : null;
export function store(area: Storage | null, k: string, v: string | null) { try { v === null ? area!.removeItem(k) : area!.setItem(k, v); } catch { /* private mode: nothing is kept */ } }
export function read(area: Storage | null, k: string) { try { return area!.getItem(k); } catch { return null; } }
function parse<T>(v: string | null): T | null { try { return v ? JSON.parse(v) : null; } catch { return null; } }
export { local, session };

function newId() { return globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : null; }
export function blankChat(specimen = false): Chat {
  return { id: newId() || 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2), kept: false, updated: 0, messages: [], specimen };
}
function tracking() { return !!host().recorded?.(); }

function load(): State {
  let chats = parse<Chat[]>(read(session, 'agent-chats')) || [];
  (parse<Chat[]>(read(local, 'agent-kept')) || []).forEach((c) => { if (!chats.some((o) => o.id === c.id)) chats.push(c); });
  chats = chats.filter((c) => c && c.messages && c.messages.length);
  const current = read(session, 'agent-current');
  // An open chat that is not in the list is a new one, still empty (it joins
  // the list with its first message): it stays empty on the next page. Only a
  // visit that has opened none yet starts in the newest.
  const chat = chats.find((c) => c.id === current) || (current ? { ...blankChat(), id: current } : chats[0]) || blankChat();
  return { chats, chat, turn: null, shot: null, picks: [], asked: 0, settled: 0 };
}

let state = load();
const listeners = new Set<() => void>();
function set(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach((l) => l()); }
export function useAssistant(): State {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}
export const getState = () => state;

function save() {
  const own = state.chats.filter((c) => !c.specimen);
  store(session, 'agent-chats', JSON.stringify(own));
  const kept = own.filter((c) => c.kept);
  store(local, 'agent-kept', kept.length ? JSON.stringify(kept) : null);
  // (a sample's id is kept, so the next page opens in it: showSamples)
  store(session, 'agent-current', state.chat.specimen && !state.chats.some((c) => c.id === state.chat.id) ? null : state.chat.id);
}

/** Replace a chat (by id) with a changed copy. A chat joins the list with
    its first message, at the top; the others keep their places. A
    specimen (the assistant patterns page) is shown, never stored. */
function putChat(next: Chat) {
  const listedAlready = state.chats.some((c) => c.id === next.id);
  const chats = listedAlready ? state.chats.map((c) => (c.id === next.id ? next : c))
    : !next.specimen && next.messages.length ? [next, ...state.chats] : state.chats;
  set({ chats, chat: state.chat.id === next.id ? next : state.chat });
  save();
}
function chatById(id: string) { return state.chat.id === id ? state.chat : state.chats.find((c) => c.id === id); }
function sayTo(chatId: string, m: Message) {
  const c = chatById(chatId);
  if (c) putChat({ ...c, messages: [...c.messages, m].slice(-40), updated: Date.now() });
}
function patchMessage(chatId: string, m: Message, patch: Partial<Message>): Message {
  const c = chatById(chatId), next = { ...m, ...patch };
  if (c) putChat({ ...c, messages: c.messages.map((x) => (x === m ? next : x)) });
  return next;
}

// ---- asking ----
let stopTurn: (() => void) | null = null;
export function stop() { if (stopTurn) stopTurn(); }

function history() {
  return state.chat.messages.filter((m) => !m.offline).slice(-12).map((m) => {
    let content = m.md !== undefined ? m.md : (m.text || []).join('\n\n');
    // a screenshot goes as its text, read once (readShot)
    if (m.shotText) content = (content ? content + '\n\n' : '') + 'Text of the screenshot I pasted:\n' + m.shotText;
    return { role: m.from === 'user' ? 'user' : 'assistant', content };
  }).filter((m) => m.content.trim());
}
// The page always goes with a question (its address and the section in
// view; the Worker has the text), with the parts the visitor pointed at.
// A page the assistant has no knowledge of sends none (host.ts, lookingAt).
function pageContext() {
  // what goes as its own text: a selection, an earlier answer, a control, a part of a page with no index
  const quotes = state.picks.filter((p) => p.quote).map((p) => ({ kind: p.kind || 'selection', text: p.quote }));
  const place = host().lookingAt?.();
  if (!place) return quotes.length ? { quotes } : null;
  return {
    ...place,
    picks: state.picks.filter((p) => !p.quote).map(({ heading, part }) => ({ heading, part })),
    quotes,
  };
}

export function ask(text: string, skill?: string) {
  const q = text.trim(), pasted = state.shot;
  if ((!q && !pasted) || state.turn || q.length > LIMIT) return false;
  const chatId = state.chat.id;
  const asked: Message = { from: 'user', text: q ? [q] : [] };
  if (pasted) asked.image = pasted.thumb;
  // What was picked or selected goes with this question and shows on it, as
  // a screenshot does: one message carries all of it, and the input starts
  // clean. The context is taken now, since a screenshot is read first and
  // its question asked after.
  const page = pageContext();
  if (state.picks.length) asked.context = state.picks.map((p) => ({ label: p.label, kind: p.kind }));
  sayTo(chatId, asked);
  set({ shot: null, picks: [], asked: state.asked + 1 });
  if (pasted) { readShot(chatId, asked, pasted, q, page, skill); return true; }
  // "assistant patterns: short" / "assistant patterns: full": a specimen, in this chat
  const test = q.toLowerCase().match(/^assistant patterns:\s*(\w+)$/);
  streamAnswer(q, test ? config().specimens[test[1]] : undefined, page, skill);
  return true;
}

/** A written answer, streamed as the AI's, in a chat of its own, never
    stored (the buttons on /assistant-patterns/). Nothing goes to the Worker. */
export function playSpecimen(s: Specimen) {
  if (state.turn) return;
  openChat(blankChat(true));
  sayTo(state.chat.id, { from: 'user', text: [s.question] });
  set({ asked: state.asked + 1 });
  streamAnswer(s.question, s);
}

// The reply slot appears at once with a step line, in the present tense
// while the assistant works ("Thinking", then "Reading Home and About" once
// the Worker says what it read). The first revealed word settles it into
// the past tense, and the answer grows under it.
function streamAnswer(q: string, written?: Specimen, page: ReturnType<typeof pageContext> = pageContext(), skill?: string) {
  const chatId = state.chat.id;
  const id = written ? null : newId();
  let readList: { title: string; path: string }[] = [], started = false, follow: string[] | undefined;
  const turn = (patch: Partial<Turn>) => { if (state.turn) set({ turn: { ...state.turn, ...patch } }); };
  const end = () => { stopTurn = null; set({ turn: null }); };
  set({ turn: { step: 'Thinking', doing: 'think', working: true, shown: null, ages: [] } });
  stopTurn = stream({
    url: config().endpoints.ask,
    text: written ? written.answer : undefined,
    read: written ? written.read : undefined,
    body: { messages: history(), page, skill, id, chat: tracking() ? chatId : null, track: tracking() },
    onRead(list: typeof readList) {
      readList = list;
      if (!started && list.length) turn({ step: 'Reading the website', doing: 'read' });
    },
    onSuggest(list: string[]) { follow = list; },
    onReveal(shown: string, ages: number[]) {
      started = true;
      turn({ working: false, step: readList.length ? 'Read the website' : '', doing: 'read', shown, ages });
    },
    onDone(finalText: string) {
      end();
      // A go link in the answer: the assistant takes the visitor there, once,
      // now (never again when the chat is drawn later).
      const go = /\[([^\]]+)\]\(go:(\/(?!\/)[^)\s]*)\)/.exec(finalText);
      const went = go ? { name: go[1], href: go[2] } : null;
      if (finalText.trim()) sayTo(chatId, { from: 'assistant', md: finalText, read: readList, rateable: true, id, went, suggestions: written ? written.suggestions : follow });
      set({ settled: state.settled + 1 });
      if (went) { const { goTo } = host(); goTo ? goTo(went.href) : location.assign(went.href); }
    },
    onError(kind: string) {
      const m = offline(kind, q);
      const settle = (msg: Message) => { end(); sayTo(chatId, msg); set({ settled: state.settled + 1 }); };
      if (!config().answer || m.md === undefined) return settle(m);
      // The AI can't answer: the step line says the assistant is falling
      // back, then the written answer arrives at the same pace as any other.
      const fell = { ...m, step: 'Fell back to a pre-written answer' };
      turn({ step: 'Falling back to a pre-written answer', doing: 'fallback', working: true, shown: null, ages: [] });
      stopTurn = stream({
        url: '', text: m.md,
        onReveal(shown: string, ages: number[]) { turn({ working: false, step: fell.step, doing: 'fallback', shown, ages }); },
        onDone() { settle(fell); },
        onError() { settle(fell); },
      }).stop;
    },
  }).stop;
}

// A screenshot: the Worker has a vision model read its text (/api/image)
// once; that text goes with the question, to the AI and in the chat's
// history. The picture itself is never stored: only its thumbnail.
function readShot(chatId: string, asked: Message, pasted: Shot, q: string, page: ReturnType<typeof pageContext>, skill?: string) {
  const controller = new AbortController();
  set({ turn: { step: 'Reading the screenshot', doing: 'shot', working: true, shown: null, ages: [] } });
  stopTurn = () => controller.abort();
  const end = () => { stopTurn = null; set({ turn: null }); };
  fetch(config().endpoints.image, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: pasted.data }), signal: controller.signal,
  }).then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
    .then((j) => {
      end();
      const text = String(j.text || '').trim();
      patchMessage(chatId, asked, { shotText: text });
      if (!text) throw new Error('empty');
      streamAnswer(q || 'Here is a screenshot.', undefined, page, skill);
    })
    .catch((err) => {
      end();
      if (err && err.name === 'AbortError') return;
      // The picture could not be read. A question that came with it is still
      // asked, with the rest of its context, after saying so: one message
      // from the visitor gets one answer. A picture alone has nothing to ask.
      if (q) {
        sayTo(chatId, { from: 'assistant', offline: true, text: ['I couldn’t read the screenshot just now, so this answer is without it.'] });
        streamAnswer(q, undefined, page, skill);
        return;
      }
      sayTo(chatId, { from: 'assistant', offline: true, text: ['I couldn’t read the screenshot just now. You can paste its text instead.'] });
      set({ settled: state.settled + 1 });
    });
}

// ---- the input's extras ----
export function attach(shot: Shot | null) { set({ shot }); }
export const PICKS = 5;   // the most parts of the page one question carries
/** Takes a part, unless it is there already or the limit is reached:
    nothing is dropped to make room. True while there is room for more. */
export function addPick(p: Pick) {
  const same = (x: Pick) => x.heading === p.heading && x.part === p.part && x.quote === p.quote;
  if (!state.picks.some(same) && state.picks.length < PICKS) set({ picks: [...state.picks, p] });
  return state.picks.length < PICKS;
}
export function removePick(p: Pick) { set({ picks: state.picks.filter((x) => x !== p) }); }

// ---- chats ----
/** Opening a chat: an answer in flight is stopped first (and kept in the
    chat it belongs to). Each chat starts with nothing picked. */
export function openChat(c: Chat) {
  stop();
  set({ chat: c, picks: [] });
  save();
}
export function newChat() { openChat(blankChat()); }
/** Clear: this chat is deleted (from both lists) and a new, empty one opens. */
export function clearChat() {
  stop();
  const gone = state.chat.id;
  set({ chats: state.chats.filter((c) => c.id !== gone) });
  openChat(blankChat());
}
/** The visitor's own order: a chat moved to another place in the list. */
export function moveChat(from: number, to: number) {
  if (to < 0 || to >= state.chats.length || to === from) return false;
  const chats = state.chats.slice();
  chats.splice(to, 0, chats.splice(from, 1)[0]);
  set({ chats });
  save();
  return true;
}
export function toggleKeep() { putChat({ ...state.chat, kept: !state.chat.kept }); }

export const NAME_LIMIT = 80;
/** The visitor's own name for a chat. Emptied, or left as the first
    question, the chat goes by its first question again. */
export function renameChat(id: string, name: string) {
  const c = chatById(id);
  if (!c) return;
  const said = name.replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
  putChat({ ...c, name: said && said !== titleOf({ ...c, name: undefined }).slice(0, NAME_LIMIT) ? said : undefined });
}

/** A chat's title is the name the visitor gave it, or its first question, as asked; "New chat" until then. */
export function titleOf(c: Chat) {
  if (c.name) return c.name;
  const q = c.messages.find((m) => m.from === 'user');
  if (q && q.text && q.text[0]) return q.text[0].replace(/\s+/g, ' ').trim();
  return q && q.image ? 'Screenshot' : 'New chat';
}

// ---- finding a chat ----
/** Lower case, no accents, straight apostrophes, one character for each, so a
    place in the result is the same place in the text. */
function plain(text: string) {
  return text.replace(/[^\x20-\x7e]|[A-Z]/g, (c) => (c === '’' || c === '‘' ? "'" : c === '“' || c === '”' ? '"' : (c.normalize('NFD')[0] || c).toLowerCase()[0] || c));
}
/** What a message says, without its markdown, a table's header, or where its links go. */
function words(m: Message) {
  const text = m.md !== undefined ? m.md.replace(/\[\^?([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*\|.*\|[ \t]*\n[ \t]*\|[ \t:|-]+\|[ \t]*$/gm, '').replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_all, row) => row.split('|').map((c: string) => c.trim()).join(', ') + '.')
    .replace(/^\s*(?:[*•-]|#+|>)\s+/gm, '').replace(/[*`]+/g, '') : (m.text || []).join(' ');
  return text.replace(/\s+/g, ' ').trim();
}
/** A piece of text, and whether it is what was looked for. */
export type Piece = [text: string, hit: boolean];
function pieces(text: string, looked: string[]): Piece[] {
  const low = plain(text), hit = new Array<boolean>(text.length).fill(false);
  for (const w of looked) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) hit.fill(true, i, i + w.length);
  const out: Piece[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last[1] === hit[i]) last[0] += text[i]; else out.push([text[i], hit[i]]);
  }
  return out;
}
/** `line`: where the words were said, when the title doesn't have them all. */
export interface Found { chat: Chat; title: Piece[]; line: Piece[] | null }
/** The chats that have every word of the search, in their title or in what was
    said: those with it in the title first, otherwise in the visitor's order. */
export function findChats(chats: Chat[], search: string): Found[] {
  const looked = plain(search).split(/\s+/).filter(Boolean);
  if (!looked.length) return chats.map((chat) => ({ chat, title: [[titleOf(chat), false]], line: null }));
  const inTitle: Found[] = [], inside: Found[] = [];
  for (const chat of chats) {
    const name = titleOf(chat), low = plain(name), missing = looked.filter((w) => !low.includes(w));
    const title = pieces(name, looked);
    if (!missing.length) { inTitle.push({ chat, title, line: null }); continue; }
    const said = chat.messages.map(words), all = said.map(plain);
    if (!missing.every((w) => all.some((t) => t.includes(w)))) continue;
    // the message with the most of them, from a little before the first
    const score = all.map((t) => missing.filter((w) => t.includes(w)).length), best = score.indexOf(Math.max(...score));
    const at = Math.min(...missing.map((w) => all[best].indexOf(w)).filter((i) => i >= 0));
    const from = at < 16 ? 0 : said[best].indexOf(' ', at - 16) + 1 || at;
    const start = from > at ? at : from;
    inside.push({ chat, title, line: pieces((start ? '…' : '') + said[best].slice(start, start + 120), looked) });
  }
  return [...inTitle, ...inside];
}

// ---- samples ----
export interface Sample { id: string; name?: string; messages: Message[] }
/** Chats to look at, after the visitor's own, up to the most a list holds:
    never stored. Null takes them away. With a full list there is no room for
    the empty chat that may be open: the first one opens. */
export function showSamples(list: Sample[] | null) {
  const own = state.chats.filter((c) => !c.specimen);
  const chats = [...own, ...(list || []).map((c) => ({ ...c, kept: false, updated: 0, specimen: true }))].slice(0, MAX_CHATS);
  const open = chats.find((c) => c.id === state.chat.id);
  const gone = !open && state.chats.some((c) => c.id === state.chat.id);
  if (gone) stop();
  set({ chats, chat: open && !state.chat.messages.length ? open : gone || (!state.chat.messages.length && chats.length >= MAX_CHATS) ? chats[0] || blankChat() : state.chat });
  save();
}

// ---- rating an answer ----
// Only answers the Worker kept have an id (not the written fallbacks),
// and nothing is sent for a visitor who asked not to be tracked.
function sendRating(r: { id?: string | null; rating: string; reasons?: string[]; note?: string }) {
  if (!r.id || !tracking() || !navigator.sendBeacon) return;
  try { navigator.sendBeacon(config().endpoints.feedback, new Blob([JSON.stringify(r)], { type: 'application/json' })); } catch { /* not sent */ }
}
export function rate(m: Message, rating: 'up' | 'down') {
  sendRating({ id: m.id, rating });
  return patchMessage(state.chat.id, m, { rating });
}
/** The reasons and the note join the rating already sent, on the Worker. */
export function sendFeedback(m: Message, reasons: string[], note: string) {
  sendRating({ id: m.id, rating: m.rating || 'up', reasons, note });
  patchMessage(state.chat.id, m, { rated: true });
}
