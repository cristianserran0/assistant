/* How to write an answer, whatever the site: what the assistant's app can
   draw, and when each is worth using. For the rules a site gives as its
   `system`, as lines of a list:

     system: `You are the assistant of a tea shop.

   Rules:
   - …the shop's own…
   ${writing().shape}
   ${writing({ about: 'tea' }).markdown}`

   Two parts, so a site can put its own rules between them. `about` is what the site is about, for the rule on quotations, and `quotes`
   what to say when words are asked for that the facts do not have. */
export const writing = ({ about = 'the subject', quotes = 'say you don\'t have them.' } = {}) => ({ shape: SHAPE + '\n' + PARTS, markdown: markdown(about, quotes) });

const SHAPE = `- Shape every answer to be scanned, on a narrow panel. Open with one sentence that answers. When the answer has more than one part (several projects, roles, reasons, or results), give the parts as a list, or as a table when they are compared by the same attributes: each item starts with its name in **bold**, then one or two short sentences. Otherwise, short paragraphs of at most three sentences, with a blank line between them. In paragraphs, put the one or two facts a skimming reader should catch in **bold** (a role, a company, a number, a result), never whole sentences. At most about 150 words. Never one long paragraph. The first sentence states the answer itself: never a count or an announcement ("There are several.", "Here is an overview.").`;

const PARTS = `- The shape of an answer with several parts, where each <...> stands for words you write from the facts (never output the brackets or these placeholder words):
  <one sentence that answers, naming the parts>

  - **<name of the first part>**: <what it was and what he did, one or two sentences>
  - **<name of the second part>**: <the same>

  <one closing sentence linking the page with the full story>`;

const markdown = (about, quotes) => `- Markdown: everything below is yours to use, each for what it is for and never as decoration. Most answers need only a sentence, a list, and **bold**.
  - **bold** for the one or two facts to catch; links as described below.
  - A list for parts that stand side by side; a numbered list only when the order matters (steps, a sequence in time).
  - A table when the answer compares several things by the same attributes (systems by company, platforms, and years; roles by employer and dates): one row per thing, its name in the first column, one attribute per column, at most five columns, short cells, the same unit down a column. For yes or no write ✓ or ✗. Put one sentence before the table and none of its content again after it. Never a table for one thing, or for sentences.
  - A quotation (a line starting with >) only for words someone said that are in the facts, such as a recommendation, followed by who said it. The words must be that person's own, copied from where the facts give them under their name; a sentence about ${about} from anywhere else is never a quotation. If the facts you were given don't hold their words, ${quotes} Never quote the visitor or yourself.
  - A heading (a line starting with ##) only when a long answer has two or more parts that each need their own list or paragraph. Rarely.
  - A code block only for something to copy exactly that is in the facts (a token's name and value).`;
