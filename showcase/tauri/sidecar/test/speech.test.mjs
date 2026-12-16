import assert from 'node:assert/strict';
import { SpeechText, speakable, CueFilter, VOICE_CUES, CUE_INTENSITY, endsWithQuestion, LISTEN_SECS, listenWait, listensAfter } from '../speech.mjs';

const said = (chunks, flushAt = []) => {
  const out = [];
  const s = new SpeechText((t) => out.push(t));
  chunks.forEach((c, i) => { s.push(c); if (flushAt.includes(i)) s.flush(); });
  s.flush();
  return out;
};

// Sentences go out as soon as they end, even when the stream splits them oddly.
assert.deepEqual(said(['It', "'s 36. That's", ' 15 percent of 240. Want', ' the tip too?']), ["It's 36.", "That's 15 percent of 240.", 'Want the tip too?']);
// A preamble before a tool call is spoken right away (flushed at the tool call), without waiting for more text.
assert.deepEqual(said(['On it, checking the weather in Paris'], [0]), ['On it, checking the weather in Paris']);
// Cards: the one-sentence answer is said; the points and sources are only shown.
assert.deepEqual(said(['Paris will be sunny, around 18 degrees.\n- Morning: 12°C, clear\n- Afternoon: 18°C\n', 'Sources: [BBC](https://bbc.co.uk) [Met](https://x.y)']), ['Paris will be sunny, around 18 degrees.']);
// Drafts quoted with "> ", numbered steps, code blocks, tables and headings stay on screen.
assert.deepEqual(said(["Here's a draft for your landlord.\n> Hi Sam, the rent will be a few days late.\n> Thanks, Ken\nShall I send it?"]), ["Here's a draft for your landlord.", 'Shall I send it?']);
assert.deepEqual(said(['Two steps.\n1. Open Settings\n2. Click Wi-Fi\nThen try again.']), ['Two steps.', 'Then try again.']);
assert.deepEqual(said(['Run this:\n```\nnpm install\nnpm test\n```\nThat should fix it.']), ['Run this:', 'That should fix it.']);
assert.deepEqual(said(['## Title\n| a | b |\n|---|---|\nDone.']), ['Done.']);
// A list marker split across chunks is still recognised.
assert.deepEqual(said(['Ok.\n', '-', ' item one\n', 'Bye.']), ['Ok.', 'Bye.']);
assert.deepEqual(said(['Ok.\n1', '0. tenth step\nBye.']), ['Ok.', 'Bye.']);
// Decimals and versions don't end a sentence.
assert.deepEqual(said(['Version 3.5 is out. It costs $4.99 now.']), ['Version 3.5 is out.', 'It costs $4.99 now.']);
// Run-on text is spoken in pieces instead of waiting for the end.
const long = said([`${'word '.repeat(30)}, ${'more '.repeat(30)}`]);
assert.ok(long.length >= 2 && long.every((s) => s.length <= 230), JSON.stringify(long));

// Cleaning: no markdown, links, URLs, paths, emoji or long code; short code words stay; brackets lose their brackets.
assert.equal(speakable('**36** is the answer 🎉'), '36 is the answer');
assert.equal(speakable('See [the docs](https://fish.audio/docs) or https://example.com/a?b=1.'), 'See the docs or.');
assert.equal(speakable('Open `~/Downloads/report.pdf` now'), 'Open now');
assert.equal(speakable('Run `npm` first'), 'Run npm first');
assert.equal(speakable('Saved to /Users/ken/Documents/notes.txt.'), 'Saved to.');
assert.equal(speakable('Hi [landlord name], thanks'), 'Hi landlord name, thanks');
assert.equal(speakable('Hi [Landlord]'), 'Hi Landlord', 'not a cue: brackets go');
assert.equal(speakable('✅ 🎬'), '');
assert.equal(speakable('*waves* hello'), 'waves hello');
// Maths symbols are said as words (#120); the text on screen keeps them.
assert.equal(speakable('3² is 9.'), '3 squared is 9.');
assert.equal(speakable('A cube of side 2 has volume 2³.'), 'A cube of side 2 has volume 2 cubed.');
assert.equal(speakable('That is 10⁶, and 10⁻³ is small.'), 'That is 10 to the power of 6, and 10 to the power of minus 3 is small.');
assert.equal(speakable('x^2 + y^10'), 'x squared + y to the power of 10');
assert.equal(speakable('12 ÷ 4 = 3'), '12 divided by 4 = 3');
assert.equal(speakable('6 × 7 is 42, and 6*7 too.'), '6 times 7 is 42, and 6 times 7 too.');
assert.equal(speakable('√16 is 4.'), 'the square root of 16 is 4.');
assert.equal(speakable('It is 25°C, about 77 °F.'), 'It is 25 degrees Celsius, about 77 degrees Fahrenheit.');
assert.equal(speakable('π ≈ 3.14'), 'pi is about 3.14');
assert.equal(speakable('5 − 2 ± 1'), '5 minus 2 plus or minus 1');
// Blank lines between the spoken answer and the points (the usual card shape), streamed or all at once.
const card = "Paris looks gray, around 11 degrees. Bring an umbrella.\n\n- Calm, overcast weather.\n- No storm alerts.\n\nSources: [Sortir](https://x.y/a)";
assert.deepEqual(said([card]), ['Paris looks gray, around 11 degrees.', 'Bring an umbrella.']);
assert.deepEqual(said([...card]), ['Paris looks gray, around 11 degrees.', 'Bring an umbrella.'], 'one character at a time');
assert.deepEqual(said(['Draft below.\n\n> Hi,\n>\n> rent is late.\n\nWant changes?']), ['Draft below.', 'Want changes?']);
// Voice cues are kept for Fish (lower-cased); unknown brackets are unwrapped; a cue alone says nothing.
assert.equal(speakable('[Chuckling] Ha, nice one.'), '[chuckling] Ha, nice one.');
assert.equal(speakable('[slightly sad] Oh no. [break] Let me fix it.'), '[slightly sad] Oh no. [break] Let me fix it.');
assert.equal(speakable('[dry, amused] Sure.'), '[dry, amused] Sure.');
assert.equal(speakable('[warm and curious] Tell me more.'), '[warm and curious] Tell me more.');
assert.equal(speakable('[laughing]'), '');
assert.deepEqual(said(['[excited] We did it! ', '[break] Now rest.']), ['[excited] We did it!', '[break] Now rest.']);
// The body's emote sets the tone of the next sentence only, unless the sentence brings its own cue.
{
  const out = [], s = new SpeechText((t) => out.push(t));
  s.emote('hype'); s.push('You shipped it! Proud of you. '); s.emote('wave'); s.push('[calm] Bye now.'); s.flush();
  assert.deepEqual(out, ['[excited] You shipped it!', 'Proud of you.', '[calm] Bye now.']);
}
// On screen: cues are removed even when split across chunks; other brackets and links are untouched.
{
  const f = new CueFilter();
  const shown = ['[chuck', 'ling] Ha, nice, [landlord] ok ', '[break]', 'done [docs](https://x.y) [slightly ', 'sad] Oh.', ' [unfinished'].map((c) => f.push(c)).join('') + f.flush();
  assert.equal(shown, 'Ha, nice, [landlord] ok done [docs](https://x.y) Oh. [unfinished');
  assert.equal(new CueFilter().push('Array[0] and [x]'), 'Array[0] and [x]');
  // No stray spaces where a cue was, whatever the chunking.
  const run = (chunks) => { const g = new CueFilter(); return chunks.map((c) => g.push(c)).join('') + g.flush(); };
  assert.equal(run(['[empathetic]', ' Oh, sorry.', ' [break]', ' Losing a dog hurts.']), 'Oh, sorry. Losing a dog hurts.');
  assert.equal(run(['bugs. [chuckling] Your names']), 'bugs. Your names');
  assert.equal(run(['bugs. ', '[chuck', 'ling]', ' Your names']), 'bugs. Your names');
  assert.equal(run(['Hi', ' there']), 'Hi there', 'ordinary spaces between chunks stay');
}
// Every Fish cue is kept for the voice and hidden on screen, in any case, with or without an intensity.
{
  const all = Object.values(VOICE_CUES).flat();
  assert.ok(all.length >= 90, `all of Fish's cues (${all.length})`);
  for (const c of all) {
    assert.equal(speakable(`[${c.toUpperCase()}] Hi.`), `[${c}] Hi.`, c);
    assert.equal(new CueFilter().push(`Ok. [${c}] Hi.`), 'Ok. Hi.', c);
  }
  for (const i of CUE_INTENSITY) assert.equal(speakable(`[${i} sad] Oh.`), `[${i} sad] Oh.`, i);
  assert.equal(speakable('[sad][whispering] I miss you.'), '[sad][whispering] I miss you.', 'stacked');
  assert.equal(speakable('[very shouting] Hi.'), '[very shouting] Hi.', 'intensity on a tone');
}
// Free descriptions S2 understands: a cue at a sentence start, text anywhere else.
assert.equal(speakable('[caring] Your thesis can wait.'), '[caring] Your thesis can wait.');
assert.equal(speakable('Long day. [quietly proud] You did it.'), 'Long day. [quietly proud] You did it.');
assert.equal(speakable('Hi [landlord name], the rent is late.'), 'Hi landlord name, the rent is late.');
assert.equal(speakable('[Landlord Name] is fine.'), 'Landlord Name is fine.');
{
  const run = (chunks) => { const g = new CueFilter(); return chunks.map((c) => g.push(c)).join('') + g.flush(); };
  assert.equal(run(["It's past midnight. [caring] Your thesis can wait."]), "It's past midnight. Your thesis can wait.");
  assert.equal(run(["It's past midnight. ", '[car', 'ing] Your thesis can wait.']), "It's past midnight. Your thesis can wait.");
  assert.equal(run(['[soothing] Breathe.']), 'Breathe.');
  assert.equal(run(['Read more. [docs](https://x.y)']), 'Read more. [docs](https://x.y)', 'links stay');
  assert.equal(run(['Read more. [docs]', '(https://x.y) ok']), 'Read more. [docs](https://x.y) ok', 'links split across chunks stay');
  assert.equal(run(['Hi [landlord name], rent is late.\n> Thanks,\n> [your name]']), 'Hi [landlord name], rent is late.\n> Thanks,\n> [your name]');
}
console.log('speech text tests: passed');
{ // Plain-words delivery cues (Drama 3 performs them) are spoken but never shown.
  const f = new CueFilter();
  assert.equal(f.push('[quietly, a little embarrassed] Oops, I missed that. ') + f.push('[bright and bouncy] You did it!'), 'Oops, I missed that. You did it!');
  assert.equal(speakable('[bright and bouncy] You did it!'), '[bright and bouncy] You did it!');
}

// A line that ends the text before a tool call is held until flush; the request loop flushes when the call starts
// streaming, not when it's done (a slow drawing kept "On it." silent for 15 s).
{
  const out = [];
  const s = new SpeechText((t) => out.push(t));
  s.push('On it, drawing the engine now.');
  assert.deepEqual(out, [], 'a finished last sentence waits for more text');
  s.flush();
  assert.deepEqual(out, ['On it, drawing the engine now.']);
  const { readFileSync } = await import('node:fs');
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /e\.type === 'toolcall_delta'\) \{\s*spoken\?\.flush\(\)/, 'speech is flushed as soon as a tool call starts streaming');
}

// Auto-listen: only a reply whose last words are a question opens the mic.
assert.equal(endsWithQuestion('Want the tip too?'), true);
assert.equal(endsWithQuestion('Done.'), false);
assert.equal(endsWithQuestion('Shall I send it? [warm]'), true);
assert.equal(endsWithQuestion('**Which one?**'), true);
assert.equal(endsWithQuestion('Want me to check? I already sent it.'), false);
assert.equal(endsWithQuestion('Two options.\n- Paris\n- Rome\nWhich one?'), true);
assert.equal(endsWithQuestion('Ready? 🙂\n'), true);
assert.equal(endsWithQuestion('He said "really?"'), true);
assert.equal(endsWithQuestion(''), false);
assert.equal(endsWithQuestion(null), false);

// Auto-listen after every reply (#44): a statement opens the mic too when they chose it; a question always does.
assert.equal(listensAfter('Done, the file is saved.', false), false);
assert.equal(listensAfter('Done, the file is saved.', true), true);
assert.equal(listensAfter('Want me to open it?', false), true);
// How long the mic waits: one of the choices, else 8 s (an old or hand-edited config).
assert.deepEqual(LISTEN_SECS, [3, 5, 8, 10, 15]);
for (const s of LISTEN_SECS) assert.equal(listenWait(s), s);
for (const s of [undefined, 0, 2, 7, 60, '5']) assert.equal(listenWait(s), 8);

// VoiceStudio (early): the first chunk is cut at the first clause break 30+ characters in, or at a word past 60 with no
// sentence ended; later chunks use the normal sentence rules. The default path doesn't cut at commas.
const early = (chunks, opts = { early: true }) => {
  const out = [];
  const s = new SpeechText((t) => out.push(t), opts);
  chunks.forEach((c) => s.push(c));
  s.flush();
  return out;
};
assert.deepEqual(early(['Sure, I can check the weather in Paris for you today, one moment. Then I will tell you. Bye.']), ['Sure, I can check the weather in Paris for you today,', 'one moment.', 'Then I will tell you.', 'Bye.']);
assert.deepEqual(said(['Sure, I can check the weather in Paris for you today, one moment.']), ['Sure, I can check the weather in Paris for you today, one moment.'], 'default: no early cut');
{ // Nothing is said before the clause break is in (streamed), and a spaced dash is cut without being said.
  const out = [], s = new SpeechText((t) => out.push(t), { early: true });
  s.push('Sure, I can check the weather in Paris');
  assert.deepEqual(out, [], 'waits for the break');
  s.push(' for you today, one moment.');
  assert.deepEqual(out, ['Sure, I can check the weather in Paris for you today,']);
  assert.deepEqual(early(['Paris is lovely this spring of the year - it is mild and sunny most days here.']), ['Paris is lovely this spring of the year', 'it is mild and sunny most days here.']);
}
// No break 30+ in, and a sentence already ended: the normal rules say the first sentence.
assert.deepEqual(early(['Hi there. Let me check the weather in Paris for you now.']), ['Hi there.', 'Let me check the weather in Paris for you now.']);
// No break and no sentence end, past 60 characters: cut at a word (the rest follows).
{
  const text = 'word '.repeat(20).trim();
  const got = early([text]);
  assert.equal(got.length, 2); assert.equal(got[0].length, 59, 'cut at the last word before 60');
  assert.equal(got.join(' '), text);
}
// A finished reply's last sentence is complete at the flush: said whole. Past 60 characters with no end, it's cut at a word.
{
  assert.deepEqual(early(['Here is the answer for you today.']), ['Here is the answer for you today.']);
  assert.deepEqual(early(['Yes, sure.']), ['Yes, sure.']);
  const long = 'It is a long sentence that goes on and on without any clause break at all.';
  assert.equal(early([long]).join(' '), long);
}
// Cap: once the spoken characters reach the cap, nothing more is said (whole chunks only); flush after it is a no-op.
{
  const out = [];
  const s = new SpeechText((t) => out.push(t), { cap: 25 });
  s.push('First sentence here. Second one. Third one is here too. Fourth.'); s.flush();
  assert.deepEqual(out, ['First sentence here.', 'Second one.'], 'the chunk that reaches the cap is whole; the rest is not said');
  s.push('More text. '); s.flush();
  assert.deepEqual(out, ['First sentence here.', 'Second one.'], 'no more after the cap, even at flush');
}
{ // Early and cap together: the first chunk is short, and the cap still applies after it.
  const out = [];
  const s = new SpeechText((t) => out.push(t), { early: true, cap: 60 });
  s.push('Sure, I can check the weather in Paris for you today, one moment. Then I will tell you more about it. Bye.'); s.flush();
  assert.deepEqual(out, ['Sure, I can check the weather in Paris for you today,', 'one moment.'], 'capped after 60 characters');
}
console.log('speech early and cap tests: passed');

{ // The face follows the voice: every mood, tone and sound has a feeling (but the plain ones), and the feelings read.
  const { cueFeel, FEELS } = await import('../speech.mjs');
  const plain = new Set(['narrator', 'emphasis', 'clear throat']);
  for (const c of [...VOICE_CUES.emotions, ...VOICE_CUES.tones, ...VOICE_CUES.sounds]) if (!plain.has(c)) assert.ok(cueFeel(`[${c}] Hi.`), `${c} has a feeling`);
  const all = Object.values(FEELS).flat();
  assert.equal(new Set(all).size, all.length, 'each cue in one feeling');
  assert.equal(cueFeel('[slightly sad] Oh no.'), 'sad');
  assert.equal(cueFeel('[warm and curious] Tell me.'), 'warm');
  assert.equal(cueFeel('[quietly, a little embarrassed] Oops.'), 'sad');
  assert.equal(cueFeel('[laughing] Ha ha, fair.'), 'laugh');
  assert.equal(cueFeel('It is [emphasis] today, [excited] wow.'), 'joy', 'the first cue with a feeling');
  assert.equal(cueFeel('No cue here.'), null);
  assert.equal(cueFeel('[narrator] Once.'), null);
  const agent = (await import('node:fs')).readFileSync(new URL('../../../roamies/agent.js', import.meta.url), 'utf8');
  const drawn = agent.slice(agent.indexOf('const FEEL = {'), agent.indexOf('};', agent.indexOf('const FEEL = {')));
  for (const f of Object.keys(FEELS)) assert.match(drawn, new RegExp(`\\n\\s+${f}: \\{`), `the face draws ${f}`);
  console.log('cue feeling tests: passed');
}

import { EchoFilter, ReplyStream } from '../reply.mjs';
// The reply from the report: a link on an ordinary line, with brackets in its name and %20 all through its address.
const REPORT = "Here's the script you asked for: [Script (revised).txt](file:///Users/me/Documents/02%20Aviation%20&%20Civil%20Air%20Patrol/Scripts/Script%20(revised).txt). Want me to read it through with you?";
assert.equal(speakable(REPORT), "Here's the script you asked for: Script (revised).txt. Want me to read it through with you?");

// A link is said as its name: any kind of address, brackets in the address, a title, an image, spaces a model left in.
assert.equal(speakable('There is a good summary on [Wikipedia](https://en.wikipedia.org/wiki/Cessna_172_(aircraft)) if you want it.'), 'There is a good summary on Wikipedia if you want it.');
assert.equal(speakable('The log is [here](file:///Users/me/Documents/Flight%20Log%20(2026).xlsx).'), 'The log is here.');
assert.equal(speakable('See [the guide](https://x.com/guide "The guide") first.'), 'See the guide first.');
assert.equal(speakable('Here it is: ![the chart](https://x.com/chart.png) as asked.'), 'Here it is: the chart as asked.');
assert.equal(speakable('Email [me](mailto:me@example.com), jump to [setup](#setup) or open [notes](notes.md).'), 'Email me, jump to setup or open notes.');
assert.equal(speakable('Open [the brief](file:///Users/me/My Docs/brief v2.pdf) and [the map](<file:///Users/me/My Docs/map.png>).'), 'Open the brief and the map.');
assert.equal(speakable('See [https://example.com/a](https://example.com/a).'), 'See.', 'a name that is an address goes too');
// Several links in one reply, web and file.
assert.equal(
  speakable('The forecast is on [the NWS page](https://forecast.weather.gov/MapClick.php?lat=21.3&lon=-157.8), your list is [here](file:///Users/me/Desktop/packing%20list.md) and [this](https://a.co/x) too.'),
  'The forecast is on the NWS page, your list is here and this too.',
);

// A bare address is left out, and its sentence's full stop or bracket stays.
assert.equal(speakable('I saved it to file:///Users/me/Documents/Flight%20log.xlsx.'), 'I saved it to.');
assert.equal(speakable('The full schedule is at https://www.capmembers.com/events/2026/winter-encampment'), 'The full schedule is at');
assert.equal(speakable('Is it https://example.com/a?b=1&c=2?'), 'Is it?');
assert.equal(speakable('More on that (see https://en.wikipedia.org/wiki/Cessna_172_(aircraft)) later.'), 'More on that (see) later.');
assert.equal(speakable('Go to <https://example.com/start>, then sign in.'), 'Go to, then sign in.');
assert.equal(speakable('Or try www.example.com today.'), 'Or try today.');
// Paths from a home or system folder or a drive go too: %20, ~ in names, spaces in folder and file names, bold or code.
assert.equal(speakable('A copy is in /Users/me/Library/Mobile%20Documents/com~apple~CloudDocs/notes.txt, both up to date.'), 'A copy is in, both up to date.');
assert.equal(speakable('It is in ~/Documents/02 Aviation/notes.txt now.'), 'It is in now.');
assert.equal(speakable('It is ~/Documents/02 Aviation & Civil Air Patrol/Script (revised).txt.'), 'It is.');
assert.equal(speakable('Look in ~/Documents/02 Aviation & Civil Air Patrol/Scripts, next to the log.'), 'Look in, next to the log.');
assert.equal(speakable('The sheet is ~/Documents/02 Aviation/Saturday sortie/Weight and balance.xlsx for Saturday.'), 'The sheet is for Saturday.');
assert.equal(speakable('Saved to C:\\Users\\Tim\\My Documents\\notes.txt.'), 'Saved to.');
assert.equal(speakable('Open file:///Users/me/02 Aviation/Script.txt now.'), 'Open now.');
assert.equal(speakable('It is in **~/Documents/notes.txt** now.'), 'It is in now.');
assert.equal(speakable('Logs are in /var/log/system.log as usual.'), 'Logs are in as usual.');
// The words after a path stay when they carry the sentence on.
assert.equal(speakable('Check ~/Desktop and/or your iCloud.'), 'Check and/or your iCloud.');
assert.equal(speakable('Saved to ~/Desktop as report.pdf.'), 'Saved to as report.pdf.');
assert.equal(speakable('Your file is at ~/Downloads now, open it.'), 'Your file is at now, open it.');
assert.equal(speakable('I put ~/notes.txt and ~/todo.txt there.'), 'I put and there.');

// Text with no addresses is said exactly as it was: slashes, dates, fractions, brackets, times, prices, a lone "~".
for (const s of [
  'Bring your logbook and/or your medical, and arrive by 12/14 at 7:30.',
  'The checkride is on 12/14/2026, or 2026/12/14 if you write dates that way.',
  'About 3/4 of the class signed up, so 1/2 an hour early is wise.',
  'It runs 24/7 for $5/month, at up to 60 km/h, w/o a break.',
  'The C: drive is full, and grade A: done.',
  'If a < b and c > d, the answer is ~5 minutes (roughly).',
  'Version 3.5 is out. It costs $4.99 now!',
  'Mr. Smith said yes; Dr. Jones said no. Which one do you want?',
  "It's 18 degrees and sunny in Paris.",
  '[warm] Here you go, take your time.',
]) assert.equal(speakable(s), s, s);

// The spoken path for a reply (sidekick.mjs): text → EchoFilter → ReplyStream → shown and → SpeechText → said.
// The bubble shows the reply as it came; the voice says each sentence without its address, whatever the chunking.
const speak = (text, n, opts) => {
  const said = []; let shown = '';
  const spoken = new SpeechText((t) => said.push(t), opts);
  const echo = new EchoFilter();
  const reply = new ReplyStream((ev) => { if (ev.type === 'text') { spoken.push(ev.text); shown += ev.text; } });
  for (let k = 0; k < text.length; k += n) reply.push(echo.push(text.slice(k, k + n)));
  reply.push(echo.flush()); reply.endTurn(); spoken.flush();
  reply.finish(); spoken.flush();
  return { said, shown };
};
const ADDRESSY = /file:|https?:|www\.|%20|\/Users|~\/|\]\(|\)\(/i;
for (const n of [1, 2, 3, 5, 8, 13, 1000]) {
  const at = `chunk ${n}`;
  for (const [text, expected] of [
    ['The folder ~/Downloads contains only report.pdf.', 'The folder contains only report.pdf.'],
    ['The folder ~/Downloads holds two files and includes report.pdf.', 'The folder holds two files and includes report.pdf.'],
    ['Open ~/Desktop before reviewing report.pdf today.', 'Open before reviewing report.pdf today.'],
    ['Open ~/Documents before checking ~/Downloads today.', 'Open before checking today.'],
    ['Compare ~/Desktop versus https://example.org today.', 'Compare versus today.'],
    ['Try file://server/share/My Files/log.txt before opening <file://nas/share/a%20b.txt> again.', 'Try before opening again.'],
    ['Check ~/Desktop every 3/4 hour until 12/14/2026.', 'Check every 3/4 hour until 12/14/2026.'],
  ]) {
    for (const early of [true, false]) {
      const { shown, said } = speak(text, n, { early });
      assert.equal(shown, text, at);
      assert.equal(said.join(' '), expected, at);
    }
  }
  let r = speak(REPORT, n);
  assert.equal(r.shown, REPORT, `${at}: the bubble is unchanged`);
  assert.deepEqual(r.said, ["Here's the script you asked for: Script (revised).txt.", 'Want me to read it through with you?'], at);
  // A link on its own line is said as its name, between the lines around it.
  const own = 'I found the briefing notes.\n[Briefing notes.pdf](file:///Users/me/Documents/02%20Aviation/Briefing%20notes.pdf)\nShall I open them?';
  r = speak(own, n);
  assert.equal(r.shown, own, at);
  assert.deepEqual(r.said, ['I found the briefing notes.', 'Briefing notes.pdf', 'Shall I open them?'], at);
  // A full stop or comma inside a link's name doesn't cut the link in two.
  assert.deepEqual(speak('Read [Dr. Who notes, part 2](https://x.com/who) first. Then rest.', n).said, ['Read Dr. Who notes, part 2 first.', 'Then rest.'], at);
  // A sentence that ends with a bare address.
  assert.deepEqual(speak('I saved it to file:///Users/me/Documents/Flight%20log.xlsx. You can check it later.', n).said, ['I saved it to.', 'You can check it later.'], at);
  // A long run-on line is said in pieces, never cut inside the link (a space in its name was a cut point).
  const long = 'I went through your folder and pulled together the three things you will need for Saturday morning, including the weight and balance sheet, which you can open from [Weight and balance (C172).xlsx](file:///Users/me/Documents/02%20Aviation%20&%20Civil%20Air%20Patrol/Saturday%20sortie/Weight%20and%20balance%20(C172).xlsx) and print before you leave';
  for (const opts of [{}, { early: true }]) {
    r = speak(long, n, opts);
    assert.equal(r.shown, long, at);
    assert.ok(r.said.length >= 2, `${at}: ${JSON.stringify(r.said)}`);
    for (const s of r.said) assert.doesNotMatch(s, ADDRESSY, `${at} ${JSON.stringify(opts)}: ${s}`);
    assert.equal(r.said.join(' '), 'I went through your folder and pulled together the three things you will need for Saturday morning, including the weight and balance sheet, which you can open from Weight and balance (C172).xlsx and print before you leave', at);
  }
  // A path with spaces in a long line isn't cut in two either.
  const path = 'It is a long line that keeps going without any stop at all and it mentions the file ~/Documents/02 Aviation & Civil Air Patrol/Saturday sortie/Weight and balance.xlsx near the end of the long line ok';
  assert.deepEqual(speak(path, n).said, ['It is a long line that keeps going without any stop at all and it mentions the file near the end of the long line ok'], at);
  // VoiceStudio's short first chunk isn't cut at a comma inside a link's name.
  for (const s of speak('Notes for you: [Briefing, part 2 of 3](file:///Users/me/b.pdf) is ready, and more is coming.', n, { early: true }).said) {
    assert.doesNotMatch(s, ADDRESSY, `${at}: ${s}`);
  }
  // A reply with no links is said as before.
  const plain = 'Bring your logbook and/or your medical. Arrive by 12/14/2026 at 7:30, about 1/2 an hour early.\n- Headset\n- Charts\nSee you then!';
  r = speak(plain, n);
  assert.equal(r.shown, plain, at);
  assert.deepEqual(r.said, ['Bring your logbook and/or your medical.', 'Arrive by 12/14/2026 at 7:30, about 1/2 an hour early.', 'See you then!'], at);
}
for (const early of [false, true]) {
  const out = [], stream = new SpeechText(t => out.push(t), { early });
  stream.push('All done. [Dr. Smith notes](file:///Users/me/' + 'my%20folder/'.repeat(40));
  assert.equal(out[0], 'All done.');
  stream.push('notes.txt) are ready.'); stream.flush();
  assert.equal(out.join(' '), 'All done. Dr. Smith notes are ready.');
}
