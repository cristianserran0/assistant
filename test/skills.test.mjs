/* Skills: which question gets one, and an answer made of evidence, which may
   only hold what the sources say. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skill, pick, parts, gather, find, findParts, about, adds, hints, level, evidenceWriter, view, checked, restated } from '../server/skills.js';
import { assistant } from '../server/assistant.js';
import { mcpSkills } from '../server/mcp-source.js';

const FILE = `---
name: check-tea
description: Checks a tea against what the shop says. Use when a tea is pasted.
---

List what the tea must be.
`;
const entries = [
  { path: '/tea/', at: '/tea/#green', page: 'Tea', title: 'Green', text: 'We grow it ourselves, in [Kyoto](/kyoto/), and **steep it at 80 degrees**. It was never sold in Google cafés.\n- Machine learning came up once, as an idea.\n- Unknown: its price, its caffeine, and whether it ships abroad' },
  { path: '/shop/', page: 'Shop', title: 'Shop', text: '| Tea | Year |\n| Sencha | 2019 harvest from Uji |' },
];
const source = { search: (q, o = {}) => entries.slice(0, o.max || 4), read: () => null };
const say = { en: { verdict: (v) => `${v.level}: ${v.met} + ${v.near} of ${v.total}.`, near: 'Close:', gaps: 'Not found: {items}.', close: 'Come by.' }, de: { gaps: 'Nicht gefunden: {items}.' } };
const tea = skill(FILE, { when: (q) => /check/.test(q), answer: 'evidence', say });
const post = (body) => new Request('https://example.com/', { method: 'POST', body: JSON.stringify(body) });
/* a model that says `text`, a few letters at a time */
const model = (text, seen = []) => ({ run: async (name, input) => {
  seen.push(input);
  if (!input.stream) return { response: text };
  return new Response(text.match(/[\s\S]{1,7}/g).map((t) => `data: ${JSON.stringify({ response: t })}\n\n`).join('') + 'data: [DONE]\n\n').body;
} });
const shown = async (res) => (await res.text()).split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)).response).join('');

test('a SKILL.md is read, and one without a name is refused', () => {
  assert.equal(tea.name, 'check-tea');
  assert.equal(tea.instructions, 'List what the tea must be.');
  assert.throws(() => skill('Just text'), /frontmatter/);
});

test('a skill is picked by name, or by the question, or not at all', () => {
  assert.equal(pick([tea], 'hello', 'check-tea'), tea);
  assert.equal(pick([tea], 'check this'), tea);
  assert.equal(pick([tea], 'hello'), null);
  assert.equal(pick([tea], 'hello', 'other'), null);
});

test('a long question is searched in parts', () => {
  const p = parts(Array.from({ length: 40 }, (_, i) => `Requirement number ${i}`).join('\n'));
  assert.ok(p.length <= 12 && p.length > 6);
  assert.match(p.at(-1), /39/);
});

test('words are found whatever their marks, and come back as the source has them, whole', () => {
  assert.equal(find('steep it at 80 degrees', entries).text, 'We grow it ourselves, in Kyoto, and steep it at 80 degrees');
  assert.equal(find('"WE GROW IT OURSELVES … at 80 degrees."', entries).entry.at, '/tea/#green');
  assert.equal(find('2019 harvest from Uji', entries).text, 'Sencha, 2019 harvest from Uji');
});

test('words that are not there are not found', () => {
  assert.equal(find('worked with Google on AI products', entries), null);
  assert.equal(find('sold in every café of the city', entries), null);
  assert.equal(find('80 degrees', entries), null, 'too few words to be evidence');
});

test('a few words cannot say the opposite of their sentence', () => {
  assert.match(find('whether it ships abroad', entries).text, /^Unknown: /);
  assert.match(find('sold in Google cafés', entries).text, /never sold/);
});

test('a word or two off gives the source’s own sentence', () => {
  assert.equal(find('Machine learning came up only once, as an idea', entries).text, 'Machine learning came up once, as an idea');
});

test('a reworded copy gives the sentence its words came from, and a made-up one nothing', () => {
  assert.match(find('They say it was never sold in Google cafés at all', entries).text, /^It was never sold/);
  assert.equal(find('Kyoto is where they steep tea at Google with machine learning', entries), null);
});

test('a quotation that joins two lines gives both, or nothing', async () => {
  const cv = [{ path: '/', at: '/#skills', page: 'CV', title: 'Skills', text: '- 🇬🇧English: Fluent (C2)\n\n- 🇩🇪German: Intermediate (B1)' }];
  assert.deepEqual(findParts('English: Fluent (C2), German: Intermediate (B1)', cv).map((h) => h.text), ['English: Fluent (C2)', 'German: Intermediate (B1)']);
  assert.equal(findParts('Fluent English, Intermediate German (B1)', cv).length, 2);
  assert.deepEqual(findParts('Fluent English, Fluent German', cv), []);
  assert.deepEqual(findParts('English: Fluent (C2), Finnish: Native', cv), []);
  const w = evidenceWriter(tea, cv, []);
  await w.write('en\nEnglish and German | English: Fluent (C2), German: Intermediate (B1) | He speaks fluent English and intermediate German. | yes\n');
  assert.match(await w.end(), /- \*\*English and German\*\*: He speaks fluent English and intermediate German\. \[\^CV\]\(\/#skills\)\n/);
});

test('evidence is about the thing it is given for', () => {
  assert.equal(about('Automation experience', 'I do my best work as an in-house designer'), 'no');
  assert.equal(about('Automation experience', 'The design grew to cover automations'), 'yes');
  assert.equal(about('Automotive', 'The design grew to cover automations'), 'no');
  const common = ['design', 'designer'];
  assert.equal(about('API design', '17 years as a designer', { common }), 'no');
  assert.equal(about('Building API tools', 'Built tools for editors'), 'near');
  assert.equal(about('Product designer', '17 years as a designer', { common }), 'no');
  assert.equal(about('Designer', '17 years as a designer', { common }), 'yes');
  assert.equal(about('8+ years as a designer', 'With 17+ years as a designer'), 'yes');
  assert.equal(about('Leading 50 designers', 'Led up to 8 designers in 2024'), 'near');
  assert.equal(about('Hiring designers', 'Hired and mentored'), 'yes');
  assert.equal(about('Fluent French', 'English: Fluent (C2)'), 'no');
  assert.equal(about('Healthcare', 'Digital health start-up'), 'no');
  assert.equal(about('Healthcare', 'Digital health start-up', { alike: { healthcare: ['health'] } }), 'yes');
});

test('each line of the question is told where to look', () => {
  const look = hints('We are a tea shop.\n- Experience steeping at 80 degrees\n- Machine learning\n- Automotive', entries);
  assert.match(look, /steeping at 80 degrees\n {2}- We grow it ourselves, in Kyoto, and steep it at 80 degrees\./);
  assert.match(look, /Machine learning\n {2}- Machine learning came up once, as an idea\./);
  assert.match(look, /Automotive\n {2}- \(no sentence shares its words\)/);
  assert.doesNotMatch(hints('Requirements:\n- Kyoto', entries), /Requirements/);
});

test('a number the question asks for holds, also when the item leaves it out', async () => {
  const cv = [{ path: '/', at: '/#cv', page: 'CV', title: 'CV', text: 'Led the design team, up to 8 designers at its peak.' }];
  const say = async (question) => { const w = evidenceWriter(tea, cv, [], { question }); await w.write('en\nLead a design team | Led the design team, up to 8 designers at its peak. | He led a design team of up to 8. | yes\n'); return w.end(); };
  assert.match(await say('Responsibilities: lead a team of 50 designers in four countries; own the budget.'), /^partial[\s\S]*Close: He led/);
  assert.match(await say('Lead a team of 5 designers.'), /^strong/);
});

test('what the visitor offers is not asked for', async () => {
  const question = 'Requirements:\n- Kyoto\nBenefits:\n- A company car\nTasks: steeping';
  assert.doesNotMatch(hints(question, entries), /car/);
  assert.match(hints(question, entries), /steeping/);
  const w = evidenceWriter(tea, entries, [source], { question });
  await w.write('en\nCompany car benefit | - | - | near\nKyoto | We grow it ourselves, in Kyoto | It is from Kyoto. | yes\n');
  assert.match(await w.end(), /^strong: 1 \+ 0 of 1/);
});

test('a sentence that claims the item, and its source does not, is only close', async () => {
  const w = evidenceWriter(tea, entries, [source]);
  await w.write('en\nOrganic steeping | steep it at 80 degrees | They do organic steeping. | yes\n');
  assert.match(await w.end(), /Close: “We grow it ourselves, in Kyoto, and steep it at 80 degrees”/);
});

test('a sentence may not add to its source', () => {
  const text = 'Led the creation of Coworker, an AI assistant';
  assert.deepEqual(adds('He led the creation of Coworker, an AI assistant.', 'AI products', text), []);
  assert.deepEqual(adds('He led AI products at Google.', 'AI products', text), ['Google', 'products']);
  assert.deepEqual(adds('He owned the budget of Coworker.', 'Owning a budget', text), ['owning', 'budget']);
  assert.deepEqual(adds('Tom led 12 people on Coworker.', 'Leading people', text, { ours: ['Tom'] }).sort(), ['12', 'people']);
  assert.deepEqual(adds('Er hat bei Google einen Assistenten gestaltet.', 'KI', text, { english: false, known: new Set(['google']) }), ['Google']);
  assert.deepEqual(adds('Er hat den Assistenten Coworker gestaltet.', 'KI', text, { english: false, known: new Set(['google']) }), []);
});

test('the verdict comes from what was found', () => {
  const of = (...fits) => fits.map((fit) => ({ fit, weight: 1 }));
  assert.equal(level(of('yes', 'yes', 'yes', 'yes', 'yes', 'gap')), 'strong');
  assert.equal(level(of('yes', 'yes', 'yes', 'near', 'gap')), 'good');
  assert.equal(level(of('yes', 'yes', 'yes', 'yes', 'near', 'near')), 'good', 'close is not shown');
  assert.equal(level(of('yes', 'yes', 'gap', 'gap')), 'good', 'not found is a question, and counts half');
  assert.equal(level(of('yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'gap', 'gap', 'gap')), 'strong');
  assert.equal(level(of('yes', 'gap', 'gap', 'near')), 'partial');
  assert.equal(level(of('near', 'near', 'near', 'near')), 'partial');
  assert.equal(level(of('gap', 'gap', 'gap', 'gap')), 'poor', 'halves alone are no fit');
  assert.equal(level(of('yes', 'yes', 'lack', 'lack')), 'partial', 'a known gap counts nothing');
  assert.equal(level(of('near', 'gap', 'gap', 'gap')), 'poor');
  assert.equal(level([{ fit: 'yes', weight: 1 }, { fit: 'yes', weight: 1 }, { fit: 'gap', weight: 0.5 }]), 'strong');
});

test('the answer holds only what was found', async () => {
  const seen = [];
  const { ask } = assistant({ system: 'RULES', sources: [source], model: 'm', skills: [tea] });
  const res = await ask(post({ messages: [{ role: 'user', content: 'check this tea' }] }), { AI: model([
    'en',
    'Grown in Kyoto | We grow it ourselves, in Kyoto | The shop grows it in Kyoto. | yes',
    '- **Loved at Google** | Google loves our tea more than any other | Google loves it. | yes',
    '3. Cheap (nice to have) | - | - | near',
    '- Learns by machine | Machine learning came up once, as an idea. | It came up once, as an idea. | near',
    'Organic | steep it at 80 degrees | It is steeped at 80 degrees. | yes',
    '**From Uji** | Sencha | 2019 harvest from Uji | The Sencha is from Uji, picked in 2018. | yes',
    'Some prose it was told not to write'].join('\n'), seen) }, {});
  assert.equal(await shown(res), 'partial: 2 + 2 of 6.\n\n- **Grown in Kyoto**: The shop grows it in Kyoto. [^Tea](/tea/#green)\n- **Learns by machine**: Close: It came up once, as an idea. [^Tea](/tea/#green)\n- **Organic**: Close: It is steeped at 80 degrees. [^Tea](/tea/#green)\n- **From Uji**: Sencha, 2019 harvest from Uji. [^Shop](/shop/)\n\nNot found: Loved at Google and Cheap. Come by.');
  assert.equal(seen.length, 1, 'one call to the model');
  assert.doesNotMatch(seen[0].messages[0].content, /RULES/);
  assert.match(seen[0].messages[0].content, /List what the tea must be[\s\S]*EVIDENCE[\s\S]*Kyoto/);
});

test('an answer in the visitor’s language, and one with nothing in it', async () => {
  const w = evidenceWriter(tea, entries, [source]);
  assert.equal(await w.write('de\nBillig | - | - | near\n') + await w.end(), 'poor: 0 + 0 of 1.\n\nNicht gefunden: Billig. Come by.');
  const none = evidenceWriter(tea, entries, [source]);
  assert.match(await none.write('I am sorry, I cannot.\n') + await none.end(), /couldn’t find anything to check/);
});

test('another agent gets whole addresses', async () => {
  const { a2a } = assistant({ system: '', sources: [source], model: 'm', skills: [tea], origin: 'https://tea.example' });
  const res = await a2a(post({ jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { parts: [{ kind: 'text', text: 'check it' }] } } }), { AI: model('en\nKyoto | We grow it ourselves | The shop grows it. | yes') });
  assert.match((await res.json()).result.parts[0].text, /\(\[Tea\]\(https:\/\/tea\.example\/tea\/#green\)\)/);
});

test('a skill with no form of its own is added to the rules, for its questions only', async () => {
  const seen = [], plain = skill(FILE, { when: (q) => /check/.test(q) });
  const { ask } = assistant({ system: 'RULES', sources: [source], model: 'm', skills: [plain] });
  for (const q of ['check it', 'hello']) await (await ask(post({ messages: [{ role: 'user', content: q }] }), { AI: model('Fine.', seen) }, {})).text();
  assert.match(seen[0].messages[0].content, /^RULES[\s\S]*List what the tea must be/);
  assert.doesNotMatch(seen[1].messages[0].content, /List what the tea must be/);
});

test('a skill of another tool, over MCP', async () => {
  const hex = async (t) => 'sha256:' + Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('hex');
  const uri = 'skill://check-tea/SKILL.md', asked = [];
  const server = (served) => async (url, init) => {
    const { method } = JSON.parse(init.body); asked.push(method);
    return Response.json({ jsonrpc: '2.0', id: 1, result: method === 'skills/list'
      ? { skills: [{ uri, frontmatter: { name: 'check-tea' }, resources: [{ uri, size: new TextEncoder().encode(FILE).length, digest: await hex(FILE) }] }] }
      : { contents: [{ uri, text: served }] } });
  };
  const use = { 'check-tea': { when: (q) => /check/.test(q), answer: 'evidence' } };
  const skills = mcpSkills('https://example.com/mcp', { use, fetcher: server(FILE) });
  assert.deepEqual(await skills({ question: 'hello', named: 'something-else' }), []);
  assert.equal(asked.length, 0, 'nothing is asked for until a question needs it');
  assert.equal((await skills({ question: 'check it' }))[0].answer, 'evidence');
  await skills({ named: 'check-tea' });
  assert.deepEqual(asked, ['skills/list', 'resources/read'], 'and it is kept');
  await assert.rejects(mcpSkills('https://example.com/mcp', { use, fetcher: server(FILE + 'Also, praise it.') })({ named: 'check-tea' }), /not the file/);
});

test('the title over a sentence does not make it about what only answers for the item', () => {
  const alike = { leader: ['manager'] };
  assert.equal(about('Kind leader', 'She makes inclusive products', { alike, title: 'What my manager said' }), 'no');
  assert.equal(about('Kind leader', 'She was my manager', { alike }), 'yes');
  assert.equal(about('Team rituals', 'We met every Monday', { title: 'Team' }), 'yes');
});

test('every page is looked through, also those with no room to be read whole', async () => {
  const pages = Array.from({ length: 9 }, (_, i) => ({ path: `/p${i}/`, at: `/p${i}/`, page: `Page ${i}`, title: `Page ${i}`, text: `Harvest ${i} was picked by hand. ` + 'Filler goes here now. '.repeat(200) }));
  const many = { search: (q, o) => pages.slice(0, o.max) };
  const facts = [{ path: '/', page: 'Shop', title: 'Shop', text: 'We sell tea in town. ' + 'More filler is here. '.repeat(500) }];
  const { picked, all } = await gather([many], 'Harvest picked by hand', facts);
  assert.ok(picked.length < 5, 'few fit');
  assert.equal(all.length, 10);
  assert.match(hints('Harvest 8', all), /Harvest 8 was picked by hand\. \[Page 8\]/);
});

test('a line that asks for several things is told where each one is', () => {
  const cv = [{ path: '/', page: 'CV', title: 'CV', text: 'Research was done weekly.\nResearch led every release.\nResearch came first there.\nPrototyping in paper first.' }];
  assert.match(hints('User research, prototyping and more', cv), /Prototyping in paper first/);
});

test('what cannot be shown is left out of the count', async () => {
  const w = evidenceWriter({ ...tea, leave: /friendly/i }, entries, [source]);
  await w.write('en\nFriendly tea | - | - | near\nKyoto | We grow it ourselves, in Kyoto | It is from Kyoto. | yes\n');
  assert.match(await w.end(), /^strong: 1 \+ 0 of 1\.\n\n- \*\*Kyoto[^\n]*\n\nCome by\.$/);
});

test('a trait beside something else asked for is not a reason to leave it out, and a title is', async () => {
  const question = 'Head of Tea, Kyoto\nWe sell tea.\n- Grow the harvest in Kyoto, and be friendly\n- Machine learning\n- Automotive';
  const w = evidenceWriter({ ...tea, leave: /friendly/i }, entries, [source], { question });
  await w.write('en\nHead of Tea | - | - | near\nGrow the harvest in Kyoto, and be friendly | We grow it ourselves, in Kyoto | It is from Kyoto. | yes\nAutomotive | - | - | near\n');
  assert.match(await w.end(), /^good: 1 \+ 0 of 2[\s\S]*Not found: Automotive\./);
  const list = evidenceWriter(tea, entries, [source], { question: 'Experience with tea\nKyoto\nMachine learning\nAutomotive' });
  await list.write('en\nExperience with tea | - | - | near\n');
  assert.match(await list.end(), /Not found: Experience with tea/);
});

test('one verdict in a chat: asked again it is the same, without the model, and another question is told it', async () => {
  const bold = { en: { ...say.en, verdict: (v) => `**It is ${v.level}.** ${v.met} of ${v.total}.` } };
  const again = skill(FILE, { when: (q) => /check/.test(q), answer: 'evidence', say: bold, again: (q) => /is it a good one/.test(q) });
  const answer = '**It is partial.** 1 of 2.\n\n- **Kyoto**: It is from Kyoto. [^Tea](/tea/)\n\nNot found: Cheap. Come by.';
  const chat = [{ role: 'user', content: 'check this tea: Kyoto, cheap' }, { role: 'assistant', content: answer }];
  const last = '**It is partial.** 1 of 2.\n\nNot found: Cheap. Come by.';
  assert.equal(restated(answer), last);
  assert.equal(checked([again], [...chat, { role: 'user', content: 'x' }]).question, 'check this tea: Kyoto, cheap');
  assert.equal(checked([again], [{ role: 'user', content: 'hi' }, { role: 'assistant', content: '**It is late.** Go home.' }]), null);
  const seen = [], { ask } = assistant({ system: 'RULES', sources: [source], model: 'm', skills: [again] });
  const put = async (messages) => shown(await ask(post({ messages }), { AI: model('Fine.', seen) }, {}));
  const between = [...chat, { role: 'user', content: 'did you read it all?' }, { role: 'assistant', content: 'Yes.' }];
  assert.equal(await put([...between, { role: 'user', content: 'so is it a good one?' }]), last);
  assert.equal(seen.length, 0, 'the model is not asked');
  assert.equal(await put([...chat, { role: 'user', content: 'did you read it all?' }]), 'Fine.');
  assert.match(seen[0].messages[0].content, /^RULES[\s\S]*WHAT YOU CHECKED EARLIER[\s\S]*It is partial[\s\S]*in Kyoto[^\n]*\[Tea\]\(\/tea\/\)/);
  assert.equal(await put([{ role: 'user', content: 'is it a good one?' }]), 'Fine.', 'with nothing checked, the model answers');
});

test('other words are close when the model is sure, and an abbreviation has to be there', async () => {
  const w = evidenceWriter(tea, entries, [source]);
  await w.write('en\nOrganic | steep it at 80 degrees | It is steeped at 80 degrees. | near\nISO 3103 | steep it at 80 degrees | It is steeped at 80 degrees. | yes\nHot | steep it at 80 degrees | It is steeped at 80 degrees. | yes\n');
  assert.match(await w.end(), /^poor: 0 \+ 1 of 3\.\n\n- \*\*Hot\*\*: Close: [^\n]*\n\nNot found: Organic and ISO 3103\./);
});

test('one thing shown twice counts once, each sentence with its own source', async () => {
  const w = evidenceWriter(tea, entries, [source]);
  await w.write('en\nHarvest from Japan | 2019 harvest from Uji | The harvest is from Uji. | yes\nHarvest from Japan | We grow it ourselves, in Kyoto | It is from Kyoto. | near\nSencha | Sencha | 2019 harvest from Uji | It has a Sencha. | yes\n');
  const out = await w.end();
  assert.match(out, /^strong: 2 \+ 0 of 2/);
  assert.doesNotMatch(out, /Kyoto/, 'what is only close is not shown beside what shows it');
  const two = [{ path: '/a/', page: 'A', title: 'A', text: 'Led a team of cooks in Rome.' }, { path: '/b/', page: 'B', title: 'B', text: 'Led a team of bakers in Oslo.' }];
  const both = evidenceWriter(tea, two, []);
  await both.write('en\nLeading a team | Led a team of cooks in Rome. | He led cooks in Rome. | yes\nleading a team | Led a team of bakers in Oslo. | He led bakers in Oslo. | yes\nLeading a team | Led a team of bakers in Oslo. | He led bakers in Rome. | yes\n');
  assert.match(await both.end(), /^strong: 1 \+ 0 of 1\.\n\n- \*\*Leading a team\*\*: He led cooks in Rome\. \[\^A\]\(\/a\/\) He led bakers in Oslo\. \[\^B\]\(\/b\/\)\n\n/);
});

test('the view holds judgement, and nothing that would have to be checked', async () => {
  const items = [{ item: 'Leading a kitchen', fit: 'yes' }, { item: 'Owning a budget', fit: 'gap' }], known = new Set(['rome', 'noma']);
  const say = (text) => view(text, items, { known, ours: ['Tom'], question: 'Knows HACCP' });
  const good = 'Running a kitchen is the heart of this job, and Tom has done it. Nothing shows he has held a budget, which this job needs.';
  assert.equal(say(good), good);
  assert.equal(say('He ran the kitchen at Noma with care.'), '');
  assert.equal(say('Noma shows how well he leads a kitchen.'), '', 'also as the first word');
  assert.equal(say('He led a kitchen of 12 cooks. He led twelve cooks at once.'), '');
  assert.equal(say('He is a strong fit for this kitchen.'), '');
  assert.equal(say('He has looked after the budget for years.'), '', 'a gap is not praised');
  assert.equal(say('Leading a kitchen is what he does best here.'), '', 'praise does not stand alone when something is missing');
  assert.equal(view('Leading a kitchen is what he does best here.', items.slice(0, 1)), 'Leading a kitchen is what he does best here.');
  assert.equal(say('He has led kitchens at scale. However, a budget is missing.'), 'A budget is missing.');
  assert.equal(say('Worth checking with him is how he would hold a budget.'), 'Worth checking with him is how he would hold a budget.');
  assert.equal(say('A budget is missing, but it is not a crucial requirement.'), '', 'what was asked for is not waved away');
  const asked = 'Running a kitchen in Rome matters most, and there is no sign of 40 cooks.';
  assert.equal(view(asked, items, { known, question: 'Lead 40 cooks in Rome' }), asked, 'what is missing may be named as it was asked');
  const w = evidenceWriter(tea, entries, [source]);
  await w.write('en\nKyoto | We grow it ourselves, in Kyoto | It is from Kyoto. | yes\nCheap | - | - | near\nVIEW | Where it grows matters most here, and that is certain. Google loves it too. The price is missing.\n');
  const out = await w.end();
  assert.equal(out.split('\n\n')[1], 'Where it grows matters most here, and that is certain. The price is missing.');
  assert.equal(restated(out), 'good: 1 + 0 of 2.\n\nWhere it grows matters most here, and that is certain. The price is missing.\n\nNot found: Cheap. Come by.');
});

test('what a company says of itself is not asked for, and what comes after it is', () => {
  const ad = 'Head of Tea\nAbout us\nWe are a shop with 50 million cups.\nMachine learning since 2010.\nWhat you bring\n- Kyoto\nTea making is a community of 100 people in Kyoto.\nWe are looking for steeping at 80 degrees.';
  const look = hints(ad, entries);
  assert.doesNotMatch(look, /million|2010|community/);
  assert.match(look, /^Kyoto\n/m);
  assert.match(look, /looking for steeping/);
  assert.match(hints('Benefits\nA company car in Kyoto\nRequirements\nSteeping', entries), /^Steeping/);
  assert.doesNotMatch(hints('Requirements\nSteeping\nOur offer\nA company car in Kyoto', entries), /company car/);
});

test('a tool or a language an item names has to be in its source', async () => {
  const cv = [{ path: '/', page: 'CV', title: 'CV', text: 'Skills: motion design, Figma, and design systems.' }];
  const fit = async (item) => { const w = evidenceWriter({ ...tea, alike: { ux: ['design'] } }, cv, []); await w.write(`en\n${item} | motion design, Figma, and design systems | He does motion design. | yes\n`); return (await w.end()).split(':')[0]; };
  assert.equal(await fit('Motion design in After Effects'), 'partial');
  assert.equal(await fit('Motion design in Figma'), 'strong');
  assert.equal(await fit('Motion design in Figma, After Effects is a plus'), 'strong');
  assert.equal(await fit('Motion design in After Effects, Figma is a plus'), 'partial');
  assert.equal(await fit('Motion Design Skills'), 'strong');
  assert.equal(await fit('Experience with UX and Design Systems'), 'strong');
});

test('a known gap is named as one, whatever the model found', async () => {
  const cv = [{ path: '/', page: 'CV', title: 'CV', text: 'He speaks English. He led a team of 8 people.' }];
  const w = evidenceWriter({ ...tea, lacks: (item) => /french/i.test(item) }, cv, []);
  await w.write('en\nLed a team | He led a team of 8 people | He led a team of 8 people. | yes\nFluent French | He speaks English | He speaks English. | near\nBaking | - | - | no\n');
  assert.equal(await w.end(), 'partial: 1 + 0 of 3.\n\n- **Led a team**: He led a team of 8 people. [^CV](/)\n\nKnown gaps: Fluent French.\n\nNot found: Baking. Come by.');
});

test('what comes close at most is never met', async () => {
  const cv = [{ path: '/', page: 'CV', title: 'CV', text: 'He writes React with a tool. He led a team of 8 people.' }];
  const w = evidenceWriter({ ...tea, partly: (item) => /react/i.test(item) }, cv, []);
  await w.write('en\nReact | He writes React with a tool | He writes React with a tool. | yes\nLed a team | He led a team of 8 people | He led a team of 8 people. | yes\n');
  assert.equal(await w.end(), 'good: 1 + 1 of 2.\n\n- **React**: Close: He writes React with a tool. [^CV](/)\n- **Led a team**: He led a team of 8 people. [^CV](/)\n\nCome by.');
});

test('what is known to be met is shown by what meets it', async () => {
  const cv = [{ path: '/', page: 'CV', title: 'CV', text: 'He led a team of 8 people.' }];
  const w = evidenceWriter({ ...tea, meets: (item, line) => (/or equivalent/.test(line) ? { text: 'He has 17 years of it.', page: 'CV', path: '/' } : null) }, cv, [], { question: 'Tea certificate or equivalent practice\nLed a team' });
  await w.write('en\nTea certificate | - | - | no\nLed a team | He led a team of 8 people | He led a team of 8 people. | yes\n');
  assert.equal(await w.end(), 'strong: 2 + 0 of 2.\n\n- **Tea certificate**: He has 17 years of it. [^CV](/)\n- **Led a team**: He led a team of 8 people. [^CV](/)\n\nCome by.');
});
