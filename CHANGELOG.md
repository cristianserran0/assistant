# Changelog

## 0.7.0

- **Breaking:** asks for its icons by the names of csds 0.12.0, where an icon is named for what
  it draws (`trash-bin-minimalistic`, not `trash`). A site that hands over its own `icons`
  needs the same names.
- A test that every icon the app asks for exists: a wrong name drew nothing, without a word.

## 0.6.0

- Find in chat, in More options: finds words in the open chat, marks them, and goes from one
  to the next. Needs `csds/scoped/find-bar.css` (csds 0.11.0) in the page's styles.
- In an empty chat, Find, Rename, and Delete say why they can't be used.

## 0.5.1

- The search in the menu of chats looks only at their titles, not at what was said in them.

## 0.5.0

- With 20 chats, New chat can't be pressed and says why (csds 0.10.0). Before, the 21st chat
  took the last one out of the list without a word. Now no chat goes unless it is deleted.
- A chat dragged to the edge of a list that goes on scrolls it, faster the further past the
  edge. The row stays in view and follows the pointer outside the list too. Moved with Alt and
  the arrows, it stays in view as well.

## 0.4.1

- The menu of chats has no "Chats" label: it is the only list there. A rail keeps it, beside
  other lists. (csds 0.9.0)

## 0.4.0

- The menu of chats has a search from as many chats as the design system says (csds 0.8.0,
  16): by a chat's name, or by what was said in it, with the line where it was said.
- `samples` (Controls) shows a list of chats that are not the visitor's, never stored, to see
  a full one.
- Escape with a menu open closes the menu only. It closed the whole assistant too.

## 0.3.21

- The list of chats scrolls past eight, as every list in a dropdown does since csds 0.7.0, which
  it now needs. It opens with the open chat in view.

## 0.3.20

- The menu of chats no longer scrolls when everything in it fits. A line for screen readers reached below it.

## 0.3.19

- A new chat with nothing asked in it stays open, and empty, on the next page. It went back to the first chat in the list.

## 0.3.18

- A skill can say what is known to be met, and by what (`meets`).

## 0.3.17

- Another agent (`a2a`) gets an answer written ahead (`quick`) too, with whole addresses.
- `quick` is given the chat's messages, to know a question that follows one of its answers.

## 0.3.16

- A skill can say what comes close at most (`partly`), whatever the model made of it.

## 0.3.15

- A skill can say what is known not to be there (`lacks`): a known gap counts nothing and is named as one. Only what
  was not found counts half.

## 0.3.14

- What was not found counts half in the verdict, as what is close does: it is a question, not a no. Strong is from 85%
  (70% shown), good from 70% (40% shown), and a fit is poor when less than a quarter is shown.

## 0.3.13

- "Running workshops" is looked for as workshops, not as running.

## 0.3.12

- What an answer made of evidence did not find is something to check in a conversation, in the view and in the
  answers after it: a site not saying it is not the same as the experience lacking.
- "Our offer" is what a company gives, not what it asks for; more headings that open what it does ask for.
- Evidence is looked for by what a line opens with first: "prototype new ideas for customers" is about prototypes.
- A short question ("a lead position?") is answered for what its name asks for, instead of asking for more.

## 0.3.11

- What an item names only as a plus does not count against the rest of it: "Fluent English, German is a plus".

## 0.3.10

- A tool or a language that an item names has to be in its source: motion design does not show
  "motion design in After Effects".

## 0.3.9

- The view does not wave away what was asked for, or open with "However".
- Each sentence says what makes it concrete: the company, the size, or the result.

## 0.3.8

- An answer made of evidence is judged by what a sentence means, not only by the words it shares.
  Words copied right that share none with the item are shown as close when the model is sure,
  where they were called missing ("measurable impact", and a sentence about revenue).
- An item can be shown by two sentences, each checked alone and with its own source, and counts once.
- After the verdict, the model's own view in two sentences. It may name nothing and no number, does
  not inflate, and does not stand without what is missing (`view`).
- What a company says of itself ("a community of 100 designers", "About us") is not asked for, and a
  heading alone in its line, without a colon, ends the part before it.
- A strong fit needs at least 70% shown outright: close ones no longer add up to it.
- `tidy`, for how a site says some things ("with" a client, never "at").

## 0.3.7

- The name a job ad opens with is not one of its requirements.
- `leave` leaves out an item that is only a trait, not one that asks for more beside it.
- A question after a check gets the address of each sentence's page: it linked one page under
  another's name.

## 0.3.6

- One verdict in a chat: asked for it again ("so is he a good fit?", a skill's `again`), an answer
  made of evidence is given again from what was counted, without the model, which had talked a
  partial fit up into a good one. Any other question after it is told the verdict, and the
  sentences of the site about what was asked.
- Every page is looked through for the sentences worth the model's attention, not only those with
  room to be read whole: `gather()` gives `{ picked, all }`. A line that asks for several things
  gets the best sentence for each. It takes less work than before (28 ms, from 187, for one job ad).
- What cannot be shown, such as character traits, can be left out of the count (`leave`).
- The title over a sentence counts for the item's own words only, not for those in `alike`.

## 0.3.5

- Another agent's message sent again (same `messageId` and text, within ten minutes) gets the first
  answer: it ran the model again, and spent the allowance twice (`server/once.js`). While the first
  is being written, the second waits for it. Pass `ctx` to `a2a`, so an answer is finished when its
  caller has gone.

## 0.3.4

- What a job ad offers ("Benefits: a company car") is not a requirement.

## 0.3.3

- Every line of the question is listed for the model, those nothing answers too, so a requirement
  is not left out of the verdict; and a number asked for holds when the item leaves it out.
- 0.3.2 took the quotation marks off sentences that begin with "We" or "My".

## 0.3.2

- The source's own words, where they stand in for a sentence, are in quotation marks only when
  someone speaks in them ("I led").

## 0.3.1

- For each line of the question, the model is shown the sentences of the sources that share its
  rarest words: a small model missed what was in 20,000 characters.
- A sentence that claims the item where its source does not have the item's words is only close.

## 0.3.0

- An answer made of evidence reads as sentences with a source each, not as quotations. The server
  holds each sentence to its source: it has to be about the thing asked for, and may add no name,
  number, or claim. A sentence that does is replaced by the source's own words.
- It opens with a verdict (`say.verdict`), worked out in code from what was found, and closes with
  everything that was not, in one line (`say.gaps`, in place of `say.none`).
- `alike`, `common`, and `names`, options of a skill: the site's words that answer a word asked for,
  words that show nothing because every page has them, and whom it is about.
- `[^Page](/address)` in an answer is a source: the system's chip (`csds/core/components/source.css`,
  csds 0.6.0). It also works for the page the visitor is on, where it goes to the part.

## 0.2.1

- A quotation that joins separate lines of a source ("English: Fluent, German: Intermediate") is
  looked up part by part, and shown only if every part is there.

## 0.2.0

Skills: a site writes how to do one task well, and the assistant uses it for the questions that
need it.

- `server/skills.js`: `skill()` reads a `SKILL.md` (the Agent Skills format). A skill runs when the
  page names it (`controls.ask(question, 'name')`) or when its own `when(question)` says so.
- An answer made of evidence (`answer: 'evidence'`): the model names each thing and copies the
  words that show it, the server looks those words up in the sources, and only the source's own
  sentence is shown, with a link to where it is. A sentence that is only close to the thing is
  said to be only that, and words that are nowhere are left out.
- `mcpSkills()` in `server/mcp-source.js`: the skills of another tool, over MCP's Skills extension.
- `server/writing.js`: how to write an answer, whatever the site. It was in each site's rules.
- A source's entry may have `at`, the address of the section itself.

## 0.1.0

First version as its own repository. Before this it lived in `src/assistant/` and `worker/` of
[cristianserran0/cristianserrano.ar](https://github.com/cristianserran0/cristianserrano.ar);
the history of `app/` up to here is kept.

- `app/`: the chat. What a page and the assistant may ask of each other is one list
  (`app/host.ts`), and the first screen can be drawn when the page is built (`app/first.tsx`).
- `server/`: the server side for a Cloudflare Worker, and a source behind an MCP server.
- `ready/`: one script and one stylesheet for a page with no build of its own.
