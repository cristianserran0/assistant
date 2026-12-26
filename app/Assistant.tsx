/* The assistant, as React components.

   What is on screen is drawn from the state in store.ts, and styled by
   assistant.css, where the markup each part expects is documented. The same
   components draw the first screen into the page when it is built
   (first.tsx), so what shows before this has loaded is not a copy.

   Not React's: where the assistant sits and what the page does for it
   (host.ts), and an answer's markdown and its word fade (stream.ts), which
   is drawn into a node handed to it. */
import { createPortal, flushSync } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { config } from './config';
import { host, safe, type Controls } from './host';
import { findIn, markFound, reveal } from './find';
import { fadeNewest, renderInline, renderMarkdown } from './stream';
import { blankState, cardsFor, plainOf, type Message } from './data';
import {
  LIMIT, MAX_CHATS, NAME_LIMIT, PICKS, SHOW_FROM, addPick, ask, attach, clearChat, findChats, moveChat, newChat, openChat, rate, read, removePick, renameChat, sendFeedback,
  session, stop, store, titleOf, toggleKeep, useAssistant, type Chat, type Doing, type Piece, type State, type Turn,
} from './store';

/* What the page can ask of the app (host.ts, Controls), filled in by the
   components as they mount. */
export const inside: Pick<Controls, 'focus' | 'escape' | 'shown' | 'quote' | 'full'> = {
  focus() {}, escape: () => false, shown() {}, quote() {}, full: () => null,
};

// Carried across pages for the session: where the conversation was
// scrolled to, and anything half-typed (read on arrival: main.tsx).
const VIEW = 'assistant-view';
function view(): { top?: number; bottom?: boolean; draft?: string } { try { return JSON.parse(read(session, VIEW) || '') || {}; } catch { return {}; } }
function saveView(patch: object) { store(session, VIEW, JSON.stringify({ ...view(), ...patch })); }

// ---- icons ----
// The site's set (config.ts). The drawings are raw SVG, so they pass through
// the page's Trusted Types policy (host.ts, html): only the site's own
// drawings, nothing a visitor or the model wrote.
function Icon({ name, twin = false, filled = false, ...rest }: { name: string; twin?: boolean; filled?: boolean; [key: string]: unknown }) {
  const d = config().icons[name] || { outline: '' };
  const html = twin && d.filled ? '<g class="icon-outline">' + d.outline + '</g><g class="icon-filled">' + d.filled + '</g>'
    : filled && d.filled ? d.filled : d.outline;
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" data-angular={/^(arrow|chevron)-/.test(name) ? '' : undefined} {...rest} dangerouslySetInnerHTML={{ __html: safe(html) }} />;
}
/** The assistant's own four-point star. */
function Star(props: { className?: string }) {
  return (
    <svg {...props} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M8 2.25Q9.5 6.5 13.75 8 9.5 9.5 8 13.75 6.5 9.5 2.25 8 6.5 6.5 8 2.25Z" />
    </svg>
  );
}

/** One of the site's icons as a node, for what stream.ts draws outside React (a table's tools). */
function iconNode(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  if (/^(arrow|chevron)-/.test(name)) svg.setAttribute('data-angular', '');
  svg.innerHTML = safe((config().icons[name] || { outline: '' }).outline);
  return svg;
}
// ---- text drawn by stream.ts into a node of ours ----
function Markdown({ md }: { md: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    renderMarkdown(node, md, { use: true, icon: iconNode });   // the answer has ended
  }, [md]);
  return <div className="assistant-md" ref={ref} />;
}
/** What the visitor wrote keeps its shape: line breaks, **bold**, *italic*, `code`. */
function Inline({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.textContent = '';
    renderInline(node, text);
  }, [text]);
  return <p ref={ref} />;
}

// ---- the header: the open chat's title with the list of chats; More; Close ----
function placeUnder(menu: HTMLElement, button: Element, side: 'left' | 'right') {
  // A popover lives in the top layer, so it's placed by hand under its button (CSSOM: CSP-safe).
  const r = button.getBoundingClientRect();
  menu.style.top = Math.round(r.bottom + 6) + 'px';
  if (side === 'left') menu.style.left = Math.round(r.left) + 'px';
  else menu.style.right = Math.round(window.innerWidth - r.right) + 'px';
}
/* Renaming the open chat: its title becomes a field, in place. Enter, or
   leaving the field, keeps the name; Escape does not. */
function NameField({ chat, done }: { chat: Chat; done: (focus: boolean) => void }) {
  const field = useRef<HTMLInputElement>(null), over = useRef(false);
  useLayoutEffect(() => { const f = field.current!; f.focus(); f.setSelectionRange(0, f.value.length, 'backward'); f.scrollLeft = 0; }, []);   // all of it selected, its start in view
  const finish = (keep: boolean, focus: boolean) => {
    if (over.current) return;   // the field leaving the page blurs it once more
    over.current = true;
    if (keep) renameChat(chat.id, field.current!.value);
    done(focus);
  };
  return (
    <input className="field assistant-name" ref={field} type="text" aria-label="Chat name" defaultValue={titleOf(chat)} maxLength={NAME_LIMIT} autoComplete="off"
      onBlur={() => finish(true, false)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') { e.preventDefault(); finish(true, true); }
        // only the field: the same key would close the assistant
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false, true); }
      }} />
  );
}
/* The chats: the assistant's nav. One list, drawn in the menu under the
   header's title, or in a rail where the host has one (host.rail): never
   both, since its order is changed by dragging and from the keyboard.
   `picked`: a chat was chosen (the menu closes). `search`: a field over the
   list, by a chat's name (csds, dropdown.css). `rail`:
   it is drawn beside other lists, so it has a label; alone in a menu it has none. */
const Marked = ({ of }: { of: Piece[] }) => <>{of.map(([text, hit], i) => (hit ? <mark key={i}>{text}</mark> : text))}</>;
function ChatList({ state, focusInput, picked, rail, search }: { state: State; focusInput: () => void; picked: () => void; rail: boolean; search: boolean }) {
  const { chats, chat } = state, full = chats.length >= MAX_CHATS;
  // ---- the search ----
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const looking = search && !!query.trim();
  const found = findChats(chats, looking ? query : '');
  // the menu opens with the whole list, whatever was typed the last time
  useEffect(() => {
    const menu = field.current?.closest<HTMLElement>('[popover]');
    const fresh = (e: Event) => { if ((e as ToggleEvent).newState === 'open') flushSync(() => { setQuery(''); setStatus(''); }); };
    menu?.addEventListener('beforetoggle', fresh);
    return () => menu?.removeEventListener('beforetoggle', fresh);
  }, [search]);
  const look = (text: string) => {
    setQuery(text);
    const n = text.trim() ? findChats(chats, text).length : -1;
    setStatus(n < 0 ? '' : n ? `${n} of ${chats.length} chats` : 'No chats found');
  };
  const choose = (c: Chat) => { picked(); if (c.id !== chat.id) openChat(c); };
  const searchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const row = list.current!.querySelector<HTMLElement>(looking ? '.menu-item' : '.menu-item[aria-current]') || list.current!.querySelector<HTMLElement>('.menu-item');
    if (e.key === 'ArrowDown' && row) { e.preventDefault(); row.focus(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (looking && found[0]) choose(found[0].chat); }
    // Escape empties the search first, and closes the menu when it is empty
    else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); look(''); }
  };
  // ---- arranging the chats ----
  // Dragged with a mouse, or on touch after a moment's hold (a quick swipe
  // still scrolls the list); with the keyboard, Alt and the arrow keys move
  // the focused chat, and the arrow keys alone go from chat to chat. New
  // chat is not in the list: it stays last, under its line.
  const list = useRef<HTMLUListElement>(null), fresh = useRef<HTMLButtonElement>(null), dragged = useRef(false);
  const [status, setStatus] = useState('');
  // (a list that is searched shows some of the chats: their order can't be changed then)
  const count = useRef(chats.length); count.current = looking ? 0 : chats.length;
  useEffect(() => {
    const L = list.current!;
    const ms = (name: string) => { const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return (parseFloat(v) || 0) * (/ms$/.test(v) ? 1 : 1000); };
    const items = () => Array.from(L.children) as HTMLElement[];
    const itemOf = (t: EventTarget | null) => { const li = (t as Element).closest && (t as Element).closest('li'); return li && li.parentNode === L ? li as HTMLElement : null; };
    // Move an item, the others gliding to their new places (FLIP: measured
    // before and after, animated back to zero). The order is the store's:
    // it is changed there, and drawn at once so the list can be measured.
    const moveItem = (li: HTMLElement, to: number) => {
      const all = items(), from = all.indexOf(li);
      if (to < 0 || to >= all.length || to === from) return false;
      const before = all.map((n) => n.getBoundingClientRect().top);
      flushSync(() => { moveChat(from, to); });
      const time = ms('--duration-fast');
      all.forEach((n, i) => {
        if (n === li || !time) return;
        const dy = before[i] - n.getBoundingClientRect().top;
        if (dy) n.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: time, easing: 'ease' });
      });
      return true;
    };
    const key = (e: globalThis.KeyboardEvent) => {
      const li = itemOf(e.target);
      if (!li || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const all = items(), at = all.indexOf(li), to = at + (e.key === 'ArrowUp' ? -1 : 1);
      if (e.altKey) {
        if (count.current && moveItem(li, to)) {
          (li.firstChild as HTMLElement).focus();
          li.scrollIntoView({ block: 'nearest' });   // it has the focus already, so that alone may not scroll
          setStatus(li.textContent + ': ' + (to + 1) + ' of ' + all.length);
        }
      } else if (all[to]) (all[to].firstChild as HTMLElement).focus();
      else if (to < 0) field.current?.focus();
      else if (to >= all.length && fresh.current && !fresh.current.hidden) fresh.current.focus();
    };
    // `y`: where the pointer went down; `at`: where it is; `grab`: how far
    // under the row's top it holds it; `box`: what scrolls, the list or
    // something around it; `owed`: scrolling not yet a whole pixel.
    let drag: { li: HTMLElement; id: number; y: number; at: number; grab: number; box: HTMLElement; owed: number; touch: boolean; live: boolean; hold: number } | null = null;
    const scroller = () => {
      for (let n: HTMLElement | null = L; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
      return L;
    };
    // Where the pointer has the row, kept inside what shows of the list. Its
    // middle past a neighbour's middle: they swap.
    const place = () => {
      const { li, box, at, grab } = drag!;
      const list = L.getBoundingClientRect(), seen = box.getBoundingClientRect(), height = li.offsetHeight;
      if (!height) return;   // hidden: nothing has a place
      const first = Math.max(list.top, seen.top), last = Math.min(list.bottom, seen.bottom) - height;
      // (and between the first place and the last: past them it would make the list longer)
      const all = items(), end = all[all.length - 1];
      const top = Math.max(all[0].offsetTop, Math.min(end.offsetTop + end.offsetHeight - height, Math.max(first, Math.min(last, at - grab)) - list.top - L.clientTop + L.scrollTop)), mid = top + height / 2;
      for (let moved = true; moved;) {
        moved = false;
        const below = li.nextElementSibling as HTMLElement | null, above = li.previousElementSibling as HTMLElement | null, index = items().indexOf(li);
        if (below && mid >= below.offsetTop + below.offsetHeight / 2) moved = moveItem(li, index + 1);
        else if (above && mid <= above.offsetTop + above.offsetHeight / 2) moved = moveItem(li, index - 1);
      }
      li.style.translate = '0 ' + (top - li.offsetTop) + 'px';    // CSSOM: CSP-safe
    };
    // Held against an edge, the list scrolls on: two rows a second, up to ten
    // with the row a whole row past it. Only the way the row was dragged, so
    // one that is cut by the edge can be picked up without a jump.
    const follow = (before: number) => requestAnimationFrame((now) => {
      if (!drag || !drag.live) return;
      if (!drag.li.offsetHeight) return finish();   // the menu has closed
      const { box, at, y, grab, li } = drag, seen = box.getBoundingClientRect(), height = li.offsetHeight;
      const past = at > y ? Math.max(0, at - grab + height - seen.bottom) : -Math.max(0, seen.top - at + grab);
      if (past) {
        drag.owed += Math.sign(past) * height * (2 + 8 * Math.min(1, Math.abs(past) / height)) * Math.min(now - before, 50) / 1000;
        const whole = Math.trunc(drag.owed);
        drag.owed -= whole; box.scrollTop += whole;
      } else drag.owed = 0;
      place();   // (the list can also have been scrolled with a wheel)
      follow(now);
    });
    const start = () => {
      if (!drag) return;
      drag.live = true; dragged.current = true; drag.box = scroller();
      drag.li.setAttribute('data-dragging', '');
      L.setAttribute('data-arranging', '');
      // the list has the pointer, not the row, which loses it when it changes places
      try { L.setPointerCapture(drag.id); } catch { /* the pointer is gone */ }
      follow(performance.now());
    };
    const down = (e: PointerEvent) => {
      const li = itemOf(e.target);
      if (!li || e.button !== 0 || count.current < 2) return;
      dragged.current = false;
      drag = { li, id: e.pointerId, y: e.clientY, at: e.clientY, grab: e.clientY - li.getBoundingClientRect().top, box: L, owed: 0, touch: e.pointerType !== 'mouse', live: false, hold: 0 };
      // touch: a hold starts it (a quick move is a scroll); mouse: moving does
      if (drag.touch) drag.hold = window.setTimeout(start, 350);
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.at = e.clientY;
      if (!drag.live) {
        if (Math.abs(drag.at - drag.y) < 4) return;
        if (drag.touch) { clearTimeout(drag.hold); drag = null; return; }   // it was a scroll
        start();
      }
      place();
    };
    // touch: once a drag has started, the list must not scroll under it
    const touch = (e: TouchEvent) => { if (drag && drag.live) e.preventDefault(); };
    const drop = (e: PointerEvent) => { if (drag && e.pointerId === drag.id) finish(); };
    const finish = () => {
      if (!drag) return;
      clearTimeout(drag.hold);
      const li = drag.li, live = drag.live;
      drag = null;
      if (!live) return;
      const dy = parseFloat(li.style.translate.split(' ')[1]) || 0;
      li.style.translate = '';
      li.removeAttribute('data-dragging');
      L.removeAttribute('data-arranging');
      const time = ms('--duration-fast');
      if (dy && time) li.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: time, easing: 'ease' });
      setTimeout(() => { dragged.current = false; }, 0);   // after the click this release makes
    };
    L.addEventListener('keydown', key); L.addEventListener('pointerdown', down); L.addEventListener('pointermove', move);
    // the browser took the pointer: the drag ends there
    const lost = (e: PointerEvent) => { if (e.target === L) drop(e); };
    L.addEventListener('lostpointercapture', lost);
    L.addEventListener('touchmove', touch, { passive: false }); L.addEventListener('pointerup', drop); L.addEventListener('pointercancel', drop);
    return () => {
      L.removeEventListener('keydown', key); L.removeEventListener('pointerdown', down); L.removeEventListener('pointermove', move);
      L.removeEventListener('lostpointercapture', lost); L.removeEventListener('touchmove', touch); L.removeEventListener('pointerup', drop); L.removeEventListener('pointercancel', drop);
    };
  }, []);
  return (
    <>
      {search ? (
        <div className="menu-search">
          <Icon name="search" />
          <input className="field" data-type="ghost" type="search" placeholder="Search chats" aria-label="Search chats" autoComplete="off" spellCheck={false} enterKeyHint="go"
            ref={field} value={query} onChange={(e) => look(e.target.value)} onKeyDown={searchKey} />
          <button type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" aria-label="Clear search" onClick={() => { look(''); field.current!.focus(); }}><Icon name="close" /></button>
        </div>
      ) : rail && <p className="menu-label">Chats</p>}
      <ul className="menu" data-chat-list ref={list} aria-label="Chats">
        {!found.length && looking && <li className="menu-empty">No chats found</li>}
        {found.map(({ chat: c, title }, i) => (
          <li key={c.id}>
            <button type="button" className="menu-item" aria-current={c.id === chat.id ? 'true' : undefined} data-active={looking && !i ? '' : undefined} aria-describedby={count.current > 1 ? 'assistant-chats-how' : undefined}
              onClick={(e) => {
                if (dragged.current) { e.preventDefault(); return; }   // the end of a drag, not a choice
                choose(c);
              }}>
              <Icon name="chat-square" twin /><span><Marked of={title} /></span>{c.id === chat.id && <Icon name="tick" data-mark />}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="menu-item" data-chat-new hidden={!chat.messages.length} ref={fresh}
        aria-disabled={full || undefined} aria-description={full ? `${MAX_CHATS} chats at most. Delete one to start another.` : undefined}
        onKeyDown={(e) => { const last = list.current && list.current.lastElementChild; if (e.key === 'ArrowUp' && last) { e.preventDefault(); (last.firstChild as HTMLElement).focus(); } }}
        onClick={() => { if (full) return; picked(); newChat(); focusInput(); }}>
        <Icon name="add" /><span>New chat</span>
      </button>
      {/* for screen readers: how to move a chat, and where it went */}
      <p id="assistant-chats-how" hidden>Alt and the arrow keys move it.</p>
      <p className="assistant-chats-status" role="status">{status}</p>
    </>
  );
}
/* The host's rail, while it shows. */
function useRail(): HTMLElement | null {
  const [rail, setRail] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = host().rail;
    if (!el) return;
    const look = () => setRail(el.getClientRects().length ? el : null);
    look();
    const seen = new ResizeObserver(look);
    seen.observe(document.documentElement); seen.observe(el.parentElement!);
    return () => seen.disconnect();
  }, []);
  return rail;
}

function Header({ state, inert, focusInput, onFind, more }: { state: State; inert: boolean; focusInput: () => void; onFind: () => void; more: RefObject<HTMLButtonElement | null> }) {
  const { chats, chat } = state;
  const title = useRef<HTMLButtonElement>(null), chatsMenu = useRef<HTMLDivElement>(null);
  const moreMenu = useRef<HTMLDivElement>(null);
  // what a chat with nothing in it yet has no use for, and why
  const none = !chat.messages.length, locked = none ? { 'aria-disabled': true, 'aria-description': 'Nothing in this chat yet.' } as const : {};
  const { close, closeKeys } = host();
  useEffect(() => {
    const a = chatsMenu.current!, b = moreMenu.current!;
    const onA = (e: Event) => { if ((e as ToggleEvent).newState === 'open') placeUnder(a, title.current!, 'left'); };
    const onB = (e: Event) => { if ((e as ToggleEvent).newState === 'open') placeUnder(b, more.current!, 'right'); };
    a.addEventListener('beforetoggle', onA); b.addEventListener('beforetoggle', onB);
    return () => { a.removeEventListener('beforetoggle', onA); b.removeEventListener('beforetoggle', onB); };
  }, []);
  const [renaming, setRenaming] = useState<string | null>(null);   // the id of the chat being renamed
  const named = (focus: boolean) => {
    flushSync(() => setRenaming(null));
    const t = title.current;
    if (!t) return;
    const v = getComputedStyle(t).getPropertyValue('--duration-interaction').trim();
    t.animate([{ opacity: 0 }, { opacity: 1 }], { duration: (parseFloat(v) || 0) * (/ms$/.test(v) ? 1 : 1000) });   // the title fades back in
    if (focus) t.focus();
  };
  const hide = (menu: HTMLElement | null) => { if (menu && menu.matches(':popover-open')) menu.hidePopover(); };

  const rail = useRail();
  // The menu's search: on from as many chats as the design system says. Not in
  // a rail, which is always there and has the height for a long list.
  const from = useRef(0);
  if (!from.current && typeof window !== 'undefined') from.current = +getComputedStyle(document.documentElement).getPropertyValue('--menu-search-min') || Infinity;
  const search = !rail && chats.length >= (from.current || Infinity);
  const list = <ChatList state={state} focusInput={focusInput} picked={() => hide(chatsMenu.current)} rail={!!rail} search={search} />;
  return (
    <header className="assistant-header" inert={inert}>
      {/* No chats yet: no title at all. Then the open chat's, "New chat" while it is empty. */}
      <h2 hidden={!chats.length}>
        {renaming === chat.id && <NameField key={chat.id} chat={chat} done={named} />}
        {/* with a rail, only the chat's name: the list is there already */}
        <button type="button" className="assistant-title" popoverTarget="assistant-chats" aria-haspopup="true" ref={title} hidden={renaming === chat.id} disabled={!!rail}>
          <span data-chat-title>{titleOf(chat)}</span>
          {!rail && <Icon name="chevron-down" />}
        </button>
      </h2>
      <div className="dropdown assistant-chats" id="assistant-chats" popover="auto" ref={chatsMenu}>
        {!rail && list}
      </div>
      <div className="assistant-actions">
        <button type="button" className="button" data-type="ghost" data-has-text="false" popoverTarget="assistant-menu" aria-label="More options" ref={more}>
          <Icon name="menu-dots" filled />
        </button>
        {/* More options, for the open chat. A dropdown (the design system's). */}
        <div className="dropdown" id="assistant-menu" popover="auto" ref={moreMenu}>
          <header className="dropdown-title"><strong>{titleOf(chat)}</strong><small>{chat.kept ? 'Kept for your next visit' : 'Not kept'}</small></header>
          <div className="menu-separator" role="separator" />
          <ul className="menu">
            <li><button type="button" className="menu-item" data-assistant-find {...locked}
              onClick={() => { if (none) return; hide(moreMenu.current); onFind(); }}><Icon name="search" /><span>Find in chat</span></button></li>
            <li><button type="button" className="menu-item" data-assistant-rename {...locked}
              onClick={() => { if (none) return; hide(moreMenu.current); setRenaming(chat.id); }}><Icon name="pen" twin /><span>Rename chat</span></button></li>
            <li><button type="button" className="menu-item" data-assistant-keep aria-pressed={!!chat.kept} onClick={toggleKeep}><Icon name="bookmark" twin /><span>Keep this chat<small>for your next visit</small></span><Icon name="tick" data-mark /></button></li>
            <li className="menu-separator" role="separator" />
            <li><button type="button" className="menu-item" data-tone="danger" data-assistant-clear {...locked}
              onClick={() => { if (none) return; clearChat(); hide(moreMenu.current); focusInput(); }}><Icon name="trash-bin-minimalistic" /><span>Delete chat<small>It can’t be brought back.</small></span></button></li>
          </ul>
        </div>
        {close && <button type="button" className="button" data-type="ghost" data-has-text="false" data-tooltip="end" data-assistant-close aria-label="Close AI"
          data-shortcut={closeKeys?.show} aria-keyshortcuts={closeKeys?.aria} onClick={() => close()}>
          <Icon name="close" />
        </button>}
      </div>
      {rail && createPortal(list, rail)}
    </header>
  );
}

// ---- under an answer: Copy, and rating it ----
type Rated = { m: Message; opener: HTMLElement };
function Rating({ m, li, onRated }: { m: Message; li: () => HTMLLIElement | null; onRated: (r: Rated) => void }) {
  const [copied, setCopied] = useState(false);
  const back = useRef(0);
  const [soon, setSoon] = useState(false);
  const soonBack = useRef(0);
  // Copy puts the answer on the clipboard as it reads: formatted (bold,
  // lists, links made absolute) for apps that take it, plain text for the rest.
  const copy = () => {
    const node = li();
    if (!node) return;
    const box = document.createElement('div');
    Array.from(node.children).filter((n) => n.matches('.assistant-md, p:not(.assistant-step), .assistant-links')).forEach((n) => box.appendChild(n.cloneNode(true)));
    box.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => a.setAttribute('href', a.href));
    const plain = plainOf(m);
    const done = () => { setCopied(true); clearTimeout(back.current); back.current = window.setTimeout(() => setCopied(false), 1500); };
    const rich = window.ClipboardItem && navigator.clipboard.write
      ? navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([box.innerHTML], { type: 'text/html' }) })])
      : Promise.reject();
    rich.catch(() => navigator.clipboard.writeText(plain)).then(done, () => {});
  };
  // Share is not built yet: pressing it says so in its tooltip.
  const soonNow = () => { setSoon(true); clearTimeout(soonBack.current); soonBack.current = window.setTimeout(() => setSoon(false), 1500); };
  return (
    <div className="assistant-rating">
      <button type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" data-tooltip="start" aria-label={copied ? 'Copied' : 'Copy'} onClick={copy}>
        {copied ? <Icon name="check-circle" key="done" /> : <Icon name="copy" twin key="copy" />}
      </button>
      <button type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" data-tooltip="start" aria-label={soon ? 'Coming soon' : 'Share'} onClick={soonNow}>
        <Icon name="upload-minimalistic" twin />
      </button>
      <div role="group" aria-label="Rate this answer">
        {([['up', 'Helpful', 'like'], ['down', 'Not helpful', 'dislike']] as const).map(([way, label, icon]) => (
          <button key={way} type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" data-tooltip="start"
            data-rate={way} aria-label={label} aria-pressed={m.rating === way}
            onClick={(e) => onRated({ m: rate(m, way), opener: e.currentTarget })}>
            <Icon name={icon} twin />
          </button>
        ))}
      </div>
      {m.rated && <span>Thanks for the feedback</span>}
    </div>
  );
}

const REASONS = {
  up:   { title: 'Glad it helped! What was good?', reasons: ['Accurate', 'Clear', 'Quick', 'Something else'] },
  down: { title: 'Sorry about that. What went wrong?', reasons: ['Wrong or made up', 'Didn’t answer my question', 'Too long', 'Something else'] },
};
/* Feedback on an answer: a modal of this app only (styles/components/
   modal.css). The rest of the assistant goes inert while it is open, the page
   does not. Its content stays when it closes, so it fades out whole. */
function Feedback({ rated, onClose }: { rated: Rated | null; onClose: () => void }) {
  const last = useRef<Rated | null>(null);
  if (rated) last.current = rated;
  const shown = rated || last.current;
  const way = (shown && shown.m.rating) || 'up';
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rated) return;
    setPicked([]); setNote('');
    // the first thing to act on, not the close button in the header
    const first = wrap.current && wrap.current.querySelector<HTMLElement>('.chip, textarea');
    if (first) first.focus();
  }, [rated]);
  return (
    <div className="app-modal" data-feedback hidden={!rated} ref={wrap} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <dialog open aria-labelledby="feedback-title">
        <form onSubmit={(e) => { e.preventDefault(); if (rated) sendFeedback(rated.m, picked, note.trim()); onClose(); }}>
          <header className="modal-header">
            <h3 id="feedback-title" data-feedback-title>{REASONS[way].title}</h3>
            <button type="button" className="button" data-type="ghost" data-has-text="false" data-tooltip="end" data-feedback-cancel aria-label="Skip" onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
          <ul className="chips feedback-reasons" data-feedback-reasons aria-label="Reasons">
            {REASONS[way].reasons.map((label) => (
              <li key={label}>
                <button type="button" className="chip" aria-pressed={picked.includes(label)}
                  onClick={() => setPicked(picked.includes(label) ? picked.filter((p) => p !== label) : [...picked, label])}>{label}</button>
              </li>
            ))}
          </ul>
          <textarea className="field" rows={3} aria-label="Anything to add? (optional)" placeholder="Anything to add? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div>
            <button type="submit" className="button"><span>Send</span></button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

// A piece of context's icon says what it is: selected text, an earlier
// answer, a control, or (the target) a part of the page.
const CONTEXT_ICON: Record<string, string> = { selection: 'text-sparkle', answer: 'chat-text', control: 'pointer' };
const contextIcon = (kind?: string) => (kind && CONTEXT_ICON[kind]) || 'crosshair';

// ---- what the assistant did or is doing: one line, its icon by the action ----
// Said in general ("Reading the website"), never page by page. While it
// works, a light passes across the icon and the words (assistant.css).
const STEP_ICON: Record<Doing, string> = { think: '', read: 'file-text', shot: 'paperclip', fallback: 'info-circle', went: 'compass' };
function Step({ doing, working = false, children }: { doing: Doing; working?: boolean; children: ReactNode }) {
  return (
    <p className="assistant-step" data-working={working ? '' : undefined}>
      {STEP_ICON[doing] ? <Icon key={doing} name={STEP_ICON[doing]} /> : <Star key="think" className="icon" />}
      <span>{children}</span>
    </p>
  );
}

// ---- one message of the chat ----
function MessageItem({ m, onRated, fresh = false }: { m: Message; onRated: (r: Rated) => void; fresh?: boolean }) {
  const li = useRef<HTMLLIElement>(null);
  const cards = cardsFor(m);
  const hasRead = !!m.read && (typeof m.read === 'string' || m.read.length > 0);
  return (
    <li data-from={m.from} ref={li} data-fresh={fresh ? '' : undefined}>
      {hasRead && <Step doing="read">Read the website</Step>}
      {m.step && <Step doing="fallback">{m.step}</Step>}
      {m.md !== undefined && <Markdown md={m.md} />}
      {/* the case studies the answer links to, or names: cards under it */}
      {cards.length > 0 && (
        <ul className="assistant-cards">
          {cards.map((p) => (
            <li key={p.href}>
              <a href={p.href}>
                {p.thumb && <img src={p.thumb} alt="" width={48} height={48} />}
                <span><strong>{p.title}</strong>{p.sub && <span>{p.sub}</span>}</span>
                <Icon name="arrow-right" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {m.image && <img className="assistant-shot" src={m.image} alt="Pasted screenshot" />}
      {m.context && m.context.length > 0 && (
        <p className="assistant-context">
          {m.context.map((c, i) => (
            <span className="assistant-context-chip" key={i} data-quote="" data-sent="">
              <Icon name={contextIcon(c.kind || (c.quote ? 'selection' : undefined))} />
              <span className="assistant-context-label">Sent with this question: </span>
              <span data-context-name>{c.label}</span>
            </span>
          ))}
        </p>
      )}
      {(m.text || []).map((t, i) => (m.from === 'user' ? <Inline key={i} text={t} /> : <p key={i}>{t}</p>))}
      {m.links && <ul className="assistant-links">{m.links.map((l) => <li key={l[1]}><a href={l[1]}>{l[0]}</a></li>)}</ul>}
      {m.suggestions && m.suggestions.length > 0 && (
        <ul className="assistant-answer-proposals">
          {m.suggestions.map((q) => <li key={q}><button type="button" onClick={() => ask(q)}><Icon name="arrow-follow" /><span>{q}</span></button></li>)}
        </ul>
      )}
      {/* what the assistant did, after what it said: a link to go again */}
      {m.went && <Step doing="went"><a href={m.went.href} data-go="">{'Went to ' + m.went.name}</a></Step>}
      {m.rateable && <Rating m={m} li={() => li.current} onRated={onRated} />}
    </li>
  );
}
/** The answer being written: its step line, then the words as they come. */
function TurnItem({ turn }: { turn: Turn }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!body.current || turn.shown === null) return;
    renderMarkdown(body.current, turn.shown, { use: false, icon: iconNode });
    fadeNewest(body.current, turn.ages);
  }, [turn.shown, turn.ages]);
  return (
    <li data-from="assistant" data-turn="" className={turn.shown === null ? 'assistant-pending' : undefined}>
      {/* a new action is a new line: its icon and its light start together */}
      {turn.step && <Step key={turn.doing} doing={turn.doing} working={turn.working}>{turn.step}</Step>}
      {turn.shown !== null && <div className="assistant-md" ref={body} />}
    </li>
  );
}

// ---- finding words in the open chat ----
/* The design system's find bar (csds, scoped/find-bar.css). `asked` counts up
   each time it is asked for, and is 0 while it is closed. */
function FindBar({ asked, inert, log, taken, onClose }: { asked: number; inert: boolean; log: RefObject<HTMLOListElement | null>; taken: () => void; onClose: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState({ at: 0, all: 0 });
  const found = useRef<Range[]>([]), at = useRef(0), from = useRef<Range | null>(null);
  const go = (to: number, move = true) => {
    const all = found.current.length;
    at.current = all ? (to + all) % all : 0;
    markFound(found.current, at.current);
    setCount({ at: at.current, all });
    const now = found.current[at.current];
    if (!now) return;
    from.current = now;
    if (move) { taken(); reveal(now, log.current!); }   // (an answer being written must not scroll it back)
  };
  // Typed: the first match from the one you were on, or from what is in view.
  const look = (text: string) => {
    const L = log.current!, top = L.getBoundingClientRect().top, was = from.current;
    setQuery(text);
    found.current = findIn(L, text);
    if (!text.trim()) from.current = null;
    go(Math.max(0, found.current.findIndex((r) => (was && was.startContainer.isConnected ? r.compareBoundaryPoints(Range.START_TO_START, was) >= 0 : r.getBoundingClientRect().top >= top))));
  };
  useLayoutEffect(() => {
    if (!asked) { found.current = []; from.current = null; markFound([], 0); return; }
    field.current!.focus({ preventScroll: true }); field.current!.select();
  }, [asked]);
  // opened again, it starts empty; until then the words stay, to fade out with it
  const open = useRef(false);
  if (asked && !open.current) { if (query) setQuery(''); if (count.all) setCount({ at: 0, all: 0 }); }
  open.current = !!asked;
  // the chat changes while it is open (an answer is being written): found again, without moving
  useEffect(() => {
    if (!asked || !query.trim()) return;
    let soon = 0;
    const again = () => {
      soon = 0;
      found.current = findIn(log.current!, query);
      go(Math.min(at.current, Math.max(0, found.current.length - 1)), false);
    };
    // every so often, not once it pauses: an answer being written doesn't
    const seen = new MutationObserver(() => { soon ||= window.setTimeout(again, 150); });
    seen.observe(log.current!, { childList: true, characterData: true, subtree: true });
    return () => { clearTimeout(soon); seen.disconnect(); };
  }, [asked, query]);
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Enter' && e.target === field.current) { e.preventDefault(); go(at.current + (e.shiftKey ? -1 : 1)); }
  };
  const none = !count.all || undefined;
  return (
    <div className="find-bar" role="search" aria-label="Find in chat" hidden={!asked} inert={inert} onKeyDown={key}>
      <Icon name="search" />
      <input className="field" data-type="ghost" type="search" placeholder="Find in chat" aria-label="Find in chat" autoComplete="off" spellCheck={false} enterKeyHint="next"
        ref={field} value={query} onChange={(e) => look(e.target.value)} />
      <span className="find-count" role="status">{!query.trim() ? '' : count.all ? `${count.at + 1} of ${count.all}` : 'No matches'}</span>
      <button type="button" className="button" data-type="ghost" data-has-text="false" aria-label="Previous match" aria-disabled={none} onClick={() => go(at.current - 1)}><Icon name="arrow-up" /></button>
      <button type="button" className="button" data-type="ghost" data-has-text="false" aria-label="Next match" aria-disabled={none} onClick={() => go(at.current + 1)}><Icon name="arrow-down" /></button>
      <button type="button" className="button" data-type="ghost" data-has-text="false" data-tooltip="end" aria-label="Close find" onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}

// ---- the thread: the blank state, the log, Jump to latest ----
/* The scroll model. The newest question is
   pinned to the TOP and the reply grows down into empty space below it,
   so the view never moves while an answer streams.
     asked:   a full app height of trailing space, then snap the
              question to the top (two frames: commit, then paint).
     settled: just enough space to keep the question at the top of a
              short reply, or a resting tail under a long one.
     the visitor scrolls during a turn: hands off until their next send. */
const JUMP_SLACK = 24;   // px the latest message may hide before "jump" shows
function Thread({ state, inert, onRated, finding, onFound }: { state: State; inert: boolean; onRated: (r: Rated) => void; finding: number; onFound: () => void }) {
  const { chat, turn } = state;
  // The answer that has just been written (the turn ended this render):
  // only that one fades in what comes under it.
  const wasWriting = useRef(false), justWritten = useRef('');
  if (wasWriting.current && !turn) justWritten.current = chat.id + ':' + (chat.messages.length - 1);
  wasWriting.current = !!turn;
  const thread = useRef<HTMLDivElement>(null), log = useRef<HTMLOListElement>(null), spacer = useRef<HTMLLIElement>(null);
  const [jumpHidden, setJumpHidden] = useState(true);
  const scroll = useRef<ReturnType<typeof model> | null>(null);
  function model() {
    const L = log.current!, S = spacer.current!, T = thread.current!;
    let userScrolled = false, frame = 0;
    const restSpace = () => {
      const v = getComputedStyle(L).getPropertyValue('--chat-rest-space').trim();
      return parseFloat(v) * (v.endsWith('rem') ? parseFloat(getComputedStyle(document.documentElement).fontSize) : 1);
    };
    const scrollPad = () => parseFloat(getComputedStyle(L).scrollPaddingTop) || 0;
    const setSpacer = (h: number) => { S.style.height = Math.max(0, Math.round(h)) + 'px'; };   // CSSOM: CSP-safe
    // A node's top inside the scrolled content, from rect differences.
    const topInLog = (node: Element) => node.getBoundingClientRect().top - L.getBoundingClientRect().top + L.scrollTop - scrollPad();
    const lastQuestion = () => { const u = L.querySelectorAll('[data-from="user"]'); return u[u.length - 1]; };
    const scrollLog = (top: number, smooth = false) => L.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
    // Jump to latest: only while the latest message hides more than
    // JUMP_SLACK below the fold. Also the edge fades (data-above, data-below).
    const updateJump = () => {
      const last = S.previousElementSibling;
      const below = last ? last.getBoundingClientRect().bottom - L.getBoundingClientRect().bottom : 0;
      setJumpHidden(!last || below <= JUMP_SLACK);
      T.toggleAttribute('data-above', L.scrollTop > 0);
      T.toggleAttribute('data-below', below > 1);
    };
    const updateJumpSoon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(updateJump); };
    return {
      restSpace, setSpacer, updateJump, updateJumpSoon,
      taken() { userScrolled = true; },
      fresh() { userScrolled = false; },
      pin() {
        const node = lastQuestion();
        if (!node) return;
        userScrolled = false;
        setSpacer(L.clientHeight);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (!userScrolled && node.isConnected) scrollLog(topInLog(node));   // snap, never smooth: content is about to move
          updateJump();
        }));
      },
      settle() {
        const anchor = lastQuestion();
        if (!anchor) { setSpacer(restSpace()); updateJump(); return; }
        const at = topInLog(anchor), end = L.scrollHeight - S.offsetHeight;
        setSpacer(end - at >= L.clientHeight ? restSpace() : Math.max(restSpace(), at + L.clientHeight - end));
        if (!userScrolled) scrollLog(at);       // re-pin; a visitor who scrolled is left where they are
        updateJump();
      },
      jump() {
        userScrolled = true;                    // the visitor has taken over
        const last = S.previousElementSibling as HTMLElement | null;
        if (last) scrollLog(topInLog(last) + scrollPad() + last.offsetHeight + restSpace() - L.clientHeight, true);
      },
    };
  }
  // First draw: where the conversation was left, else its latest message.
  useLayoutEffect(() => {
    const s = scroll.current = model(), L = log.current!, v = view();
    s.setSpacer(s.restSpace());
    L.scrollTop = typeof v.top === 'number' && !v.bottom ? v.top : L.scrollHeight;
    s.updateJump();
    const taken = () => s.taken();   // any scroll by the visitor wins for the rest of the turn
    const types = ['wheel', 'touchmove', 'keydown', 'pointerdown'];
    types.forEach((t) => L.addEventListener(t, taken, { passive: true }));
    L.addEventListener('scroll', s.updateJumpSoon, { passive: true });
    // the assistant resized, or the input grown: the text wraps anew, so what
    // is hidden above and below changes without a scroll
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(s.updateJumpSoon) : null;
    sizes?.observe(L);
    inside.shown = s.updateJumpSoon;   // opened: the jump button may be due
    const leave = () => saveView({ top: L.scrollTop, bottom: L.scrollTop + L.clientHeight >= L.scrollHeight - 2 });
    window.addEventListener('pagehide', leave);
    return () => {
      types.forEach((t) => L.removeEventListener(t, taken));
      L.removeEventListener('scroll', s.updateJumpSoon);
      sizes?.disconnect();
      window.removeEventListener('pagehide', leave);
    };
  }, []);
  const first = useRef(true);
  // Another chat opened: redrawn, on its latest message.
  useLayoutEffect(() => {
    if (first.current) return;
    const s = scroll.current!, L = log.current!;
    store(session, VIEW, null);
    s.fresh(); s.setSpacer(s.restSpace());
    L.scrollTop = chat.messages.length ? L.scrollHeight : 0;
    s.updateJump();
  }, [chat.id]);
  useLayoutEffect(() => { if (!first.current) scroll.current!.pin(); }, [state.asked]);
  useEffect(() => { if (!first.current) requestAnimationFrame(() => scroll.current!.settle()); }, [state.settled]);
  useEffect(() => { if (!first.current) scroll.current!.updateJumpSoon(); }, [turn]);   // the view itself never moves
  useEffect(() => { first.current = false; }, []);

  // Links in the chat: the page may have its own way of following one of its
  // own (host.ts, follow).
  const onClick = (e: MouseEvent<HTMLOListElement>) => {
    const a = (e.target as Element).closest && (e.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const u = new URL(a.href);
    if (u.origin !== location.origin) return;            // LinkedIn, email: as they are
    if (host().follow?.(u.pathname + u.search + u.hash, { go: a.hasAttribute('data-go') })) e.preventDefault();
  };

  const blank = blankState();
  const has = chat.messages.length > 0 || !!turn;
  return (
    <>
    <FindBar asked={finding} inert={inert} log={log} taken={() => scroll.current!.taken()} onClose={onFound} />
    <div className="assistant-thread" ref={thread} inert={inert}>
      {/* The blank state: a question, no greeting, and this room's first questions as cards. */}
      <section className="assistant-empty" aria-labelledby="assistant-empty-title" hidden={has}>
        <span className="assistant-mark" aria-hidden="true" />
        <h3 id="assistant-empty-title" data-empty-title>{blank.title}</h3>
        <ul className="assistant-proposals" data-proposals>
          {blank.proposals.map((o) => (
            <li key={o.q}>
              <button type="button" data-q={o.q} onClick={() => ask(o.q)}>
                <span>{o.icon === 'sparkle' ? <Star /> : <Icon name={o.icon} />}</span>
                <strong>{o.q}</strong>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <ol className="assistant-log" aria-live="polite" ref={log} onClick={onClick}>
        {chat.messages.map((m, i) => <MessageItem key={chat.id + ':' + i} m={m} onRated={onRated} fresh={chat.id + ':' + i === justWritten.current} />)}
        {turn && <TurnItem turn={turn} />}
        <li className="assistant-spacer" aria-hidden="true" ref={spacer} />
      </ol>
      <button type="button" className="assistant-jump" data-tooltip="top" aria-label="Jump to latest" hidden={jumpHidden} onClick={() => scroll.current!.jump()}>
        <Icon name="arrow-down" />
      </button>
    </div>
    </>
  );
}

// ---- the input ----
// A screenshot is shrunk in the browser (at most 1600px, JPEG) and shown
// as a thumbnail above the text until sent or removed.
function shrink(file: File, max: number, quality: number) {
  return createImageBitmap(file).then((bmp) => {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // a transparent screenshot reads as on white
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  });
}
function take(file: File | null | undefined, then: () => void) {
  if (!file || !/^image\//.test(file.type)) return;
  Promise.all([shrink(file, 1600, 0.85), shrink(file, 400, 0.7)])
    .then((r) => { attach({ data: r[0], thumb: r[1] }); then(); })
    .catch(() => {});
}
const carriesImage = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.items || []).some((i) => i.kind === 'file' && /^image\//.test(i.type));

/* The parts of the page the visitor pointed at (the target button), each a
   chip with its ×: what goes with the question besides the page itself,
   which always does and has no chip. */
function Picks({ picks, then }: { picks: State['picks']; then: () => void }) {
  return (
    <p className="assistant-context" hidden={!picks.length}>
      {picks.map((p) => (
        <span className="assistant-context-chip" key={p.heading + '|' + p.part + '|' + (p.quote || '')} data-quote={p.quote ? '' : undefined}>
          <Icon name={contextIcon(p.kind)} />
          <span className="assistant-context-label">Sent with your question: </span>
          <span data-context-name>{p.label}</span>
          <button type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" data-tooltip="start" data-tooltip-text="Remove" aria-label={'Remove ' + p.label}
            onClick={() => { removePick(p); then(); }}>
            <Icon name="close" />
          </button>
        </span>
      ))}
    </p>
  );
}

const FULL = 'Up to ' + PICKS + ' pieces of context';
function PromptInput({ state, inert, input }: { state: State; inert: boolean; input: RefObject<HTMLTextAreaElement | null> }) {
  const { turn, shot, chat } = state;
  const [value, setValue] = useState(() => view().draft || '');
  const [dropping, setDropping] = useState(false);
  const [picking, setPicking] = useState(false);
  const { pick } = host();
  const full = state.picks.length >= PICKS;
  const pickButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const draft = useRef(value); draft.current = value;
  const focus = () => input.current?.focus({ preventScroll: true });
  const room = useRef(true); room.current = !full;
  // Text selected on the page: one more chip.
  useEffect(() => {
    inside.quote = (quote) => { addPick({ heading: '', part: '', label: quote, quote, kind: 'selection' }); focus(); };
    inside.full = () => (room.current ? null : FULL);
  }, []);
  useEffect(() => {
    const leave = () => saveView({ draft: draft.current });
    window.addEventListener('pagehide', leave);
    // A screenshot dropped anywhere on the assistant; the input lights while one is over it.
    const app = input.current!.closest<HTMLElement>('.assistant')!;
    let drags = 0;
    const enter = (e: DragEvent) => { if (carriesImage(e)) { drags++; setDropping(true); } };
    const over = (e: DragEvent) => { if (carriesImage(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } };
    const out = (e: DragEvent) => { if (carriesImage(e) && --drags <= 0) { drags = 0; setDropping(false); } };
    const drop = (e: DragEvent) => { drags = 0; setDropping(false); if (carriesImage(e)) { e.preventDefault(); take(e.dataTransfer!.files[0], focus); } };
    app.addEventListener('dragenter', enter); app.addEventListener('dragover', over);
    app.addEventListener('dragleave', out); app.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('pagehide', leave);
      app.removeEventListener('dragenter', enter); app.removeEventListener('dragover', over);
      app.removeEventListener('dragleave', out); app.removeEventListener('drop', drop);
    };
  }, []);

  // How long the question is: the count shows near the limit; over it,
  // Send waits and the count says by how much.
  const n = value.length, over = n > LIMIT, counting = n >= SHOW_FROM;
  const busy = !!turn;
  const can = !over && (!!value.trim() || !!shot);
  const send = () => { if (ask(value)) setValue(''); };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Cmd/Ctrl + B and I: bold and italic. A text box shows no styling,
    // so the selection is wrapped in the marks (**bold**, *italic*) and
    // the sent message shows it styled. Pressed again, the marks come off.
    const el = e.currentTarget, key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (key === 'b' || key === 'i')) {
      e.preventDefault();
      const mark = key === 'b' ? '**' : '*', k = mark.length;
      const a = el.selectionStart, b = el.selectionEnd, v = el.value, picked = v.slice(a, b);
      const wrapped = v.slice(a - k, a) === mark && v.slice(b, b + k) === mark &&
                      (k === 2 || (v.charAt(a - 2) !== '*' || v.slice(a - 3, a) === '***'));   // "*" inside "**" is bold, not italic
      let text: string, from: number, to: number;
      if (wrapped) { el.setSelectionRange(a - k, b + k); text = picked; from = a - k; to = b - k; }
      else { text = mark + picked + mark; from = a + k; to = b + k; }
      // (insertText keeps the box's own undo; setRangeText is the fallback)
      if (!document.execCommand || !document.execCommand('insertText', false, text)) { el.setRangeText(text); setValue(el.value); }
      el.setSelectionRange(from, to);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const img = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && /^image\//.test(i.type));
    if (!img || e.clipboardData.getData('text/plain')) return;   // text (with a picture of it, from some apps) pastes as text
    e.preventDefault();
    take(img.getAsFile(), focus);
  };

  return (
    <form className="assistant-prompt-input" inert={inert} data-busy={busy ? '' : undefined} data-dropping={dropping ? '' : undefined}
      onSubmit={(e) => { e.preventDefault(); if (busy) stop(); else send(); }}>
      <Picks picks={state.picks} then={focus} />
      {/* A screenshot pasted, picked, or dropped, until it is sent or removed. */}
      <figure className="assistant-attachment" hidden={!shot}>
        <img alt="Pasted screenshot" src={shot ? shot.thumb : undefined} />
        <button type="button" className="button" data-type="ghost" data-size="xs" data-has-text="false" data-tooltip="start" aria-label="Remove screenshot"
          onClick={() => { attach(null); focus(); }}>
          <Icon name="close" />
        </button>
      </figure>
      <textarea rows={2} aria-label="Message" ref={input} value={value}
        placeholder={chat.messages.length || turn ? config().placeholder : 'Something else…'} data-placeholder-chat={config().placeholder}
        aria-invalid={over ? true : undefined} aria-describedby={counting ? 'assistant-count' : undefined}
        onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} />
      <div>
        <button type="button" className="button" data-type="ghost" data-has-text="false" data-tooltip="start" aria-label="Add a screenshot" data-attach onClick={() => picker.current?.click()}>
          <Icon name="paperclip" />
        </button>
        <input type="file" accept="image/png, image/jpeg, image/webp" hidden data-attach-file ref={picker}
          onChange={(e) => { take(e.target.files && e.target.files[0], focus); e.target.value = ''; }} />
        {/* Point at a part of the page, to ask about it (the host runs the picking). */}
        {/* At the limit it stays reachable and says why (its name is its
            tooltip); nothing is picked until a chip is removed. */}
        {pick && <button type="button" className="button" data-type="ghost" data-has-text="false" data-tooltip="start"
          aria-label={full ? FULL : 'Pick from the page'} aria-pressed={picking} aria-disabled={full ? true : undefined}
          data-pick ref={pickButton}
          onClick={(e) => {
            if (full && !picking) return;
            setPicking(!picking);
            pick((found, how) => {
              const room = found ? addPick(found) : true;
              // picked with Shift held: the picking goes on, until the last one that fits
              if (how === 'more') { if (!room) pick(() => {}, false); return; }
              setPicking(false);
              if (found) focus(); else if (how === 'escape') pickButton.current?.focus();
            }, e.detail === 0);
          }}>
          <Icon name="crosshair" twin />
        </button>}
        <p className="assistant-count" id="assistant-count" hidden={!counting} data-over={over ? '' : undefined}>
          {over && <Icon name="danger-circle" twin />}
          {n.toLocaleString('en') + ' / ' + LIMIT.toLocaleString('en')}
        </p>
        {/* Send; while an answer streams it becomes Stop, in the same place. */}
        <button type="submit" className="button" data-has-text="false" data-tooltip="end" aria-label={busy ? 'Stop' : 'Send'} disabled={busy ? false : !can}>
          <Icon name="arrow-up" data-icon="send" />
          <Icon name="stop" filled data-icon="stop" />
        </button>
      </div>
    </form>
  );
}

// ---- the assistant's inside ----
export function Assistant() {
  const state = useAssistant();
  const [rated, setRated] = useState<Rated | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const focusInput = () => input.current?.focus({ preventScroll: true });
  const closeFeedback = () => setRated(null);
  const open = useRef(false); open.current = !!rated;
  // the find bar: 0 while closed. It is about the open chat, and closes with it.
  const [finding, setFinding] = useState(0), found = useRef(0), more = useRef<HTMLButtonElement>(null);
  found.current = finding;
  const closeFind = () => { setFinding(0); more.current?.focus({ preventScroll: true }); };
  useEffect(() => setFinding(0), [state.chat.id]);
  // closed: focus goes back to the thumb that opened it (once the assistant is no longer inert)
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (rated) opener.current = rated.opener;
    else if (opener.current) { opener.current.focus(); opener.current = null; }
  }, [rated]);
  useEffect(() => {
    inside.focus = focusInput;
    // Escape closes the innermost layer first: the feedback dialog, then the find bar, then the assistant.
    inside.escape = () => { if (open.current) closeFeedback(); else if (found.current) closeFind(); else return false; return true; };
  }, []);
  return (
    <>
      <Header state={state} inert={!!rated} focusInput={focusInput} onFind={() => setFinding((n) => n + 1)} more={more} />
      <Thread state={state} inert={!!rated} onRated={setRated} finding={finding} onFound={closeFind} />
      <PromptInput state={state} inert={!!rated} input={input} />
      <p className="assistant-disclaimer" inert={!!rated}>AI can make mistakes. Check what matters.</p>
      <Feedback rated={rated} onClose={closeFeedback} />
    </>
  );
}
