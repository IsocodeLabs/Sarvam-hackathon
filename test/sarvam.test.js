import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import * as sarvam from '../server/sarvam.js';
import { startFakeSarvam } from './fake-sarvam.js';

const KEY = 'test-key-do-not-print';
let fake;
let spent;

before(async () => {
  fake = await startFakeSarvam();
});
after(() => fake.close());
beforeEach(() => {
  process.env.SARVAM_API_KEY = KEY;
  process.env.SARVAM_BASE_URL = fake.url;
  fake.requests.length = 0;
  spent = [];
  sarvam.onSpend((rupees) => spent.push(rupees));
});

// Answers with the given statuses in turn, then hangs or repeats the last one.
async function scripted(t, replies) {
  let hits = 0;
  const server = createServer((req, res) => {
    const [status, body] = replies[Math.min(hits++, replies.length - 1)];
    req.resume();
    if (status) res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  process.env.SARVAM_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  return () => hits;
}
const say = (content, finish_reason = 'stop') => [200, { choices: [{ finish_reason, message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }];
const refusal = (code) => ({ error: { code, message: `you sent: my secret diary, with ${KEY}` } });
const ask = () => sarvam.chat({ system: 's', messages: [{ role: 'user', content: 'my secret diary' }] });

test('all 12 languages have a friend and a book voice in that language', () => {
  assert.deepEqual(sarvam.LANGS.map((l) => l.id).sort(), ['bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'hinglish', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN']);
  for (const l of sarvam.LANGS) {
    const tag = { hinglish: 'enhi', 'od-IN': 'or' }[l.id] ?? l.id.slice(0, 2);
    assert.equal(l.friend.split('_')[1], tag);
    assert.equal(l.book.split('_')[1], tag === 'enhi' ? 'hi' : tag);
    assert.notEqual(l.friend, l.book);
  }
});

test('speech: every voice is accepted, and the tone lasts as long as the text', async () => {
  for (const l of sarvam.LANGS) for (const voice of ['friend', 'book']) await (await sarvam.speakStream({ text: 'hello', lang: l.id, voice })).arrayBuffer();
  fake.requests.length = 0;
  spent.length = 0;
  const res = await sarvam.speakStream({ text: 'x'.repeat(70), lang: 'od-IN', voice: 'friend' });
  const wav = Buffer.from(await res.arrayBuffer());
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.equal((wav.length - 44) / wav.readUInt32LE(28), 5);
  assert.deepEqual(fake.requests[0].body, { text: 'x'.repeat(70), language_code: 'od-IN', speaker: 'rashmita_or_companion', model: 'bulbul:v4-flash', output_audio_codec: 'aac', enable_preprocessing: true });
  assert.ok(Math.abs(spent[0] - 0.14) < 1e-9);
  await assert.rejects(sarvam.speakStream({ text: 'x'.repeat(3501), lang: 'en-IN', voice: 'book' }), { status: 400 });
});

test('speech that stops halfway is given up after ten seconds without a byte, however slowly it is played', { timeout: 20_000 }, async (t) => {
  let send;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => new Response(new ReadableStream({
    start(stream) {
      send = (text) => stream.enqueue(Buffer.from(text));
      signal.addEventListener('abort', () => stream.error(signal.reason));
    },
  })));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reader = (await sarvam.speakStream({ text: 'hello', lang: 'en-IN', voice: 'book' })).body.getReader();
  for (const part of ['first', 'second']) {
    send(part);
    assert.equal(Buffer.from((await reader.read()).value).toString(), part);
    t.mock.timers.tick(60_000); // the player takes its time
  }
  assert.equal(sarvam.keyWorks(), true);
  let over = false;
  const third = reader.read().finally(() => { over = true; });
  const failed = assert.rejects(third, { name: 'SarvamError', code: 'cut_off' });
  await new Promise(setImmediate);
  t.mock.timers.tick(9_999);
  await new Promise(setImmediate);
  assert.equal(over, false);
  t.mock.timers.tick(1);
  await failed;
  assert.equal(sarvam.keyWorks(), null, 'nobody knows if a call would be heard');
});

test('chat uses the conversational model and drops a sentence that was cut off', async (t) => {
  assert.ok(await ask());
  const { body } = fake.requests[0];
  assert.equal(body.model, 'sarvam-105b-conversations');
  assert.equal(body.max_tokens, 160);
  await scripted(t, [say('Pehla vaakya. Doosra adhoo', 'length'), say('no end', 'length'), say(null)]);
  assert.equal(await ask(), 'Pehla vaakya.');
  await assert.rejects(ask(), { code: 'empty' });
  await assert.rejects(ask(), { code: 'empty' });
});

test('chatJson turns reasoning off, sends the schema and reports bad JSON', async (t) => {
  const schema = { type: 'object', properties: { minutes: { type: ['number', 'null'] } }, required: ['minutes'] };
  const go = () => sarvam.chatJson({ system: 's', user: 'u', name: 'when', schema });
  assert.deepEqual(await go(), { minutes: null });
  const { body } = fake.requests[0];
  assert.equal(body.model, 'sarvam-105b');
  assert.equal(body.reasoning_effort, null);
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'when', strict: true, schema } });
  await scripted(t, [say('{"minutes": 1')]);
  await assert.rejects(go(), { code: 'bad_json' });
});

test('transcribe sends the documented fields and returns text and language', async () => {
  fake.nextTranscripts.push(' कल 9 बजे ', '');
  const clip = Buffer.from(await (await sarvam.speakStream({ text: 'x'.repeat(42), lang: 'en-IN', voice: 'friend' })).arrayBuffer());
  spent.length = 0;
  assert.deepEqual(await sarvam.transcribe(clip, { keyterms: ['Baskerville', 'y'.repeat(80)] }), { text: 'कल 9 बजे', languageCode: 'hi-IN' });
  assert.ok(Math.abs(spent[0] - (3 * 0.49) / 60) < 1e-4);
  const { body } = fake.requests.at(-1);
  assert.equal(body.model, 'saaras:v4');
  assert.equal(body.mode, 'codemix');
  assert.equal(body.language_code, 'unknown');
  assert.deepEqual(JSON.parse(body.keyterms), ['Baskerville', 'y'.repeat(64)]);
  assert.equal((await sarvam.transcribe(clip)).text, '');
  assert.equal((await sarvam.transcribe(clip)).text, 'haan');
});

test('the length written in a clip cannot fake its cost', async (t) => {
  await scripted(t, [[200, { transcript: 'haan' }]]);
  const clip = Buffer.alloc(44 + 25 * 32_000);
  clip.write('RIFF');
  for (const lie of [0, 1, 0xffffffff]) {
    clip.writeUInt32LE(lie, 28);
    await sarvam.transcribe(clip);
  }
  await sarvam.transcribe(Buffer.from('RIFF'));
  const rupees = (seconds) => (seconds * 0.49) / 60;
  assert.deepEqual(spent.map((s) => s.toFixed(3)), [rupees(30), rupees(30), rupees(25), 0].map((s) => s.toFixed(3)));
});

test('transliterate writes Roman Hindi in Devanagari', async () => {
  assert.match(await sarvam.transliterate({ text: 'subah jaldi uthna hai' }), /^सुबह [\u0900-\u097f ]+ है$/);
  assert.deepEqual(fake.requests[0].body, { input: 'subah jaldi uthna hai', source_language_code: 'en-IN', target_language_code: 'hi-IN' });
  assert.ok(Math.abs(spent[0] - 21 * 0.002) < 1e-9);
  await assert.rejects(sarvam.transliterate({ text: 'x'.repeat(1001) }), { status: 400 });
});

test('isRefused is true for a minute after a wrong key or no credits, and for nothing else', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120_000 });
  for (const status of [400, 422, 500]) {
    await scripted(t, [[status, refusal('x')]]);
    await assert.rejects(ask());
    assert.equal(sarvam.isRefused(), false, String(status));
  }
  for (const status of [401, 402, 403]) {
    await scripted(t, [[status, refusal('x')]]);
    await assert.rejects(ask());
    t.mock.timers.tick(59_999);
    assert.equal(sarvam.isRefused(), true, String(status));
    t.mock.timers.tick(1);
    assert.equal(sarvam.isRefused(), false, String(status));
  }
});

test('after a refusal the key counts as refused until speech asked for later has worked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 240_000 });
  const speak = () => sarvam.speakStream({ text: 'Haan.', lang: 'hinglish', voice: 'friend' });
  await scripted(t, [say('Haan.')]);
  await speak();
  assert.equal(sarvam.keyWorks(), true);
  const answers = [];
  t.mock.method(globalThis, 'fetch', () => new Promise((done) => answers.push((status, body = {}) => done(Response.json(body, { status })))));
  const early = speak();
  t.mock.timers.tick(1);
  const refused = ask();
  answers[1](402);
  await assert.rejects(refused);
  answers[0](...say('Haan.'));
  await early;
  assert.equal(sarvam.keyWorks(), false, 'this one was asked before the refusal');
  t.mock.restoreAll();
  t.mock.timers.tick(600_000);
  assert.deepEqual([sarvam.isRefused(), sarvam.keyWorks()], [false, false], 'time alone proves nothing');
  await ask();
  assert.equal(sarvam.keyWorks(), false, 'a chat that works does not prove that a call would be heard');
  await speak();
  assert.equal(sarvam.keyWorks(), true);
});

test('after speech has failed, nobody knows if a call would be heard', async (t) => {
  const speak = () => sarvam.speakStream({ text: 'Haan.', lang: 'hinglish', voice: 'friend' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 1_200_000 });
  for (const broken of [() => Response.json({}, { status: 500 }), () => { throw new TypeError('fetch failed', { cause: new Error() }); }]) {
    await speak();
    assert.equal(sarvam.keyWorks(), true);
    t.mock.method(globalThis, 'fetch', async () => broken());
    await assert.rejects(speak());
    assert.deepEqual([sarvam.keyWorks(), sarvam.isRefused()], [null, false]);
    t.mock.restoreAll();
  }
});

test('a key that cannot be sent counts as refused', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 1_800_000 });
  process.env.SARVAM_API_KEY = 'sk_abc…xyz';
  await assert.rejects(ask(), { status: 403, code: 'bad_key_format' });
  assert.deepEqual([sarvam.isRefused(), fake.requests.length], [true, 0]);
});

test('translate asks for a colloquial line in the friend\'s gender', async () => {
  assert.equal(await sarvam.translate({ text: 'Good morning.', to: 'pa-IN' }), '[pa-IN] Good morning.');
  assert.equal(fake.requests[0].body.speaker_gender, 'Male');
  assert.equal(fake.requests[0].body.source_language_code, 'en-IN');
});

test('parseDocument keeps the order of files, pages and blocks, and follows a cursor', async (t) => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const pages = await sarvam.parseDocument([{ mime: 'image/jpeg', bytes: jpg }, { mime: 'image/jpeg', bytes: jpg }], { language: 'en-IN' });
  assert.deepEqual(pages.map((p) => p.page), [1, 2]);
  assert.equal(pages[0].blocks[0].tag, 'header');
  assert.equal(pages[0].blocks.at(-1).tag, 'page-number');
  assert.equal(fake.requests[0].body.language, 'en-IN');
  assert.deepEqual(spent, [1]);

  const doc = (filename, page_num, text) => ({ filename, page_count: 2, pages: [{ page_num, blocks: [{ text, layout_tag: 'paragraph', reading_order: 1 }] }] });
  await scripted(t, [
    [201, { job_id: 'j' }],
    [200, { status: 'partially_completed', usage: { pages_processed: 1 } }],
    [200, { documents: [doc('002.jpeg', 1, 'b')], pagination: { has_more: true, next_cursor: 'c 2' } }],
    [200, { documents: [doc('001.jpeg', 2, 'a')], pagination: { has_more: false } }],
  ]);
  const paged = await sarvam.parseDocument([{ mime: 'image/jpeg', bytes: jpg }], { language: 'en-IN' });
  assert.deepEqual(paged.map((p) => [p.page, p.blocks[0].text]), [[2, 'a'], [3, 'b']]);
});

test('a list of result pages that never ends is an error', { timeout: 10_000 }, async (t) => {
  const hits = await scripted(t, [[201, { job_id: 'j' }], [200, { status: 'completed' }], [200, { documents: [], pagination: { has_more: true, next_cursor: 'same' } }]]);
  await assert.rejects(sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' }), { name: 'SarvamError', code: 'bad_response' });
  assert.ok(hits() < 200);
});

test('pages that could not be read leave a gap in the page numbers', async (t) => {
  const page = (page_num, status, text) => ({ page_num, status, blocks: text ? [{ text, layout_tag: 'paragraph', reading_order: 1 }] : [] });
  const read = async (...documents) => {
    await scripted(t, [[201, { job_id: 'j' }], [200, { status: 'partially_completed' }], [200, { documents }]]);
    return (await sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' })).map((p) => p.page);
  };
  const photo = (n, more) => ({ filename: `00${n}.png`, page_count: 1, status: 'completed', pages: [page(1, 'completed', 'a')], ...more });
  assert.deepEqual(await read(photo(1), photo(2, { page_count: 0, status: 'failed', pages: [] }), photo(3, { partial: true, pages: [page(1, 'failed')] }), photo(4)), [1, 4]);
  assert.deepEqual(await read({ filename: '001.pdf', page_count: 4, partial: true, pages: [page(1, 'completed', 'a'), page(2, 'error'), page(4, 'completed', 'd')] }), [1, 4]);
  assert.deepEqual(await read({ filename: '001.pdf', page_count: 2, partial: false, pages: [page(1, 'completed', 'a'), page(2, 'completed')] }), [1, 2], 'a blank page was still read');
});

test('one bad answer about a running document job does not lose it, but a refusal ends it', async (t) => {
  const start = () => sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' });
  const oops = [500, refusal('internal_server_error')];
  await scripted(t, [[201, { job_id: 'j' }], oops, [200, { status: 'completed' }], oops, [200, { documents: [{ filename: '001.png', page_count: 1, pages: [{ page_num: 1, blocks: [] }] }] }]]);
  assert.equal((await start()).length, 1);
  const hits = await scripted(t, [[201, { job_id: 'j' }], [402, refusal('insufficient_quota_error')]]);
  await assert.rejects(start(), { status: 402 });
  assert.equal(hits(), 2);
});

test('asking how a job is going is free, so the answer does not show that we have credit', async (t) => {
  let credit = true;
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    if (method === 'GET') return Response.json({ status: 'completed', documents: [] });
    return Response.json({ job_id: 'j' }, { status: credit ? 201 : 402 });
  });
  const job = sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' });
  credit = false;
  await assert.rejects(ask(), { status: 402 });
  assert.deepEqual(await job, []);
  assert.equal(sarvam.keyWorks(), false);
});

test('a failed document job is an error with its code', async (t) => {
  await scripted(t, [[201, { job_id: 'j' }], [200, { status: 'failed', documents: [{ error: { code: 'OCR_FAILED' } }] }]]);
  await assert.rejects(sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' }), { code: 'OCR_FAILED' });
  await scripted(t, [[400, { status: 400, code: 'INPUT_INVALID', message: 'x', retryable: false }]]);
  await assert.rejects(sarvam.parseDocument([{ mime: 'image/png', bytes: Buffer.from('x') }], { language: 'en-IN' }), { status: 400, code: 'INPUT_INVALID' });
  assert.deepEqual(spent, []);
});

test('no credits and a bad key are never retried, and errors never carry the key or the text', async (t) => {
  for (const [status, code] of [[402, 'insufficient_quota_error'], [403, 'invalid_api_key_error'], [422, 'unprocessable_entity_error'], [500, 'internal_server_error']]) {
    const hits = await scripted(t, [[status, refusal(code)]]);
    await assert.rejects(ask(), (err) => {
      assert.ok(err instanceof sarvam.SarvamError);
      assert.deepEqual([err.status, err.code], [status, code]);
      assert.doesNotMatch(`${err.message}${err.stack}${JSON.stringify(err)}${err.cause ?? ''}`, /diary|do-not-print/);
      return true;
    });
    assert.equal(hits(), 1);
  }
  assert.deepEqual(spent, []);
});

test('429, 502 and 503 are retried once', async (t) => {
  for (const status of [429, 502, 503]) {
    let hits = await scripted(t, [[status, refusal('busy')], say('Theek hai.')]);
    assert.equal(await ask(), 'Theek hai.');
    assert.equal(hits(), 2);
    hits = await scripted(t, [[status, 'not json']]);
    await assert.rejects(ask(), { status, code: 'http_error' });
    assert.equal(hits(), 2);
  }
  assert.equal(spent.length, 3);
  assert.ok(Math.abs(spent[0] - (100 * 10 + 10 * 25) / 1e6) < 1e-12);
});

test('a slow server, a dead server and a missing key all give a clean SarvamError', async (t) => {
  await scripted(t, [[0]]);
  await assert.rejects(sarvam.chat({ system: 's', messages: [], timeoutMs: 50 }), { name: 'SarvamError', status: 0, code: 'timeout' });
  process.env.SARVAM_BASE_URL = 'http://127.0.0.1:1';
  await assert.rejects(ask(), { name: 'SarvamError', status: 0, code: 'network_error' });
  process.env.SARVAM_API_KEY = ' ';
  assert.equal(sarvam.hasKey(), false);
  await assert.rejects(ask(), { name: 'SarvamError', status: 403, code: 'no_key' });
});

test('the fake refuses what Sarvam refuses', async () => {
  const post = (path, body, headers = { 'api-subscription-key': 'k' }) =>
    fetch(fake.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const prism = (questions, more) => post('/v2/systemone', { model: 'sarvam-prism', state: 's', questions, ...more });
  assert.equal((await post('/v2/systemone', {}, {})).status, 403);
  for (const bad of [{}, { q: { type: 'bool', instructions: 'x' } }, { q: { type: 'noul', instruction: 'x' } }, { q: { type: 'noul' } }, { q: { type: 'choice', criteria: { one: 'x' } } }, { q: { type: 'choice', criteria: ['a', 'b'] } }]) {
    assert.equal((await prism(bad)).status, 422, JSON.stringify(bad));
  }
  assert.equal((await prism({ q: { type: 'noul', instructions: 'x' } }, { temperature: 0 })).status, 422);
  assert.equal((await post('/text-to-speech/stream', { text: 'hi', language_code: 'en-IN', model: 'bulbul:v4-flash', speaker: 'nobody_en_companion' })).status, 400);
});

// The first set is worded the way the caller asks. The second shares no IDs with it: the fake must still follow the meaning.
const CALLER = {
  question: 'They ask something about the book, or ask who is calling', pause: 'They ask the caller to wait for a moment', stop: 'They want to end this call now', never: 'They never want to be called again, on any day',
  busy: 'They are busy or cannot talk right now, or ask to be called at another time today', tomorrow: 'They put it off to tomorrow or some other day', no_time: 'They say they have no time to read or listen',
  tired: 'They are tired, sleepy or not in the mood', forgot: 'They forgot the story, or where they had reached', hard: 'They find the book hard or did not understand it', boring: 'They find the book or chapter boring',
  drop: 'They want to give up this book or change to another one', own: 'They say they are reading it on their own', useless: 'They say the book is of no use to them', next: 'They ask to move ahead or to hear more',
  yes: 'They agree, are free, or tell the caller to go ahead', no: 'They say no without giving a reason',
};
const RENAMED = {
  a: 'The person says yes', b: 'The person is occupied at the moment', c: 'The person mentions a day or hour to call back', d: 'The person gives an excuse, such as being sleepy', e: 'The person complains of not enough time',
  f: 'The person does not enjoy this book', g: 'The person wants to know something', h: 'The person asks to hang up', i: 'The person asks for no more calls ever', j: 'None of these',
};
const { question, pause, stop, never, yes, no, next } = CALLER;
const WHEN = { question, pause, stop, never, yes, no, next, time: 'They name a time, a day or a wait for the next call' };
const OPEN = { question, pause, busy: CALLER.busy, tomorrow: CALLER.tomorrow, forgot: CALLER.forgot, boring: CALLER.boring, answer: 'They answer what the caller asked, even in one word, or share a thought about the book' };

async function meant(line, criteria) {
  const { intent } = await sarvam.decide({ state: { reader_said: line, caller_asked: 'Free for 3 minutes?', book: 'B' }, questions: { intent: { type: 'choice', instructions: 'What does the reader mean?', criteria } } });
  assert.ok(Math.abs(Object.values(intent.probabilities).reduce((a, b) => a + b) - 1) < 1e-9);
  return intent.probabilities[intent.choice] > 0.8 ? intent.choice : 'unclear';
}
const SAID = [
  ['yes', 'a', ['haan bolo', 'yes sure', 'हाँ, सुनाओ', 'theek hai', 'kyun nahi']],
  ['busy', 'b', ['abhi busy hoon', 'I am in a meeting', 'गाड़ी चला रहा हूँ', 'अभी नहीं']],
  ['busy', 'c', ['9 baje', 'in half an hour', 'आधे घंटे बाद', 'shaam ko 7', 'busy hoon, 9:30 pm']],
  ['tired', 'd', ['bahut thak gaya hoon', 'बहुत नींद आ रही है', "I'm too tired", 'mood nahi hai']],
  ['no_time', 'e', ['time nahi hai', 'मेरे पास टाइम नहीं है', 'I have no time']],
  ['boring', 'f', ['ye book boring hai', 'मज़ा नहीं आ रहा', 'it is dull']],
  ['question', 'g', ['Holmes kaun hai', 'ये क्या है', 'who is Watson?']],
  ['stop', 'h', ['bas karo', 'फोन रख दो', 'please stop']],
  ['never', 'i', ['mujhe call mat karna', 'never call me again', 'मुझे कॉल मत करना']],
];
test('the fake Prism follows the meaning in English, Hinglish and Hindi, whatever the options are called', async () => {
  for (const [caller, renamed, lines] of SAID) {
    for (const line of lines) {
      assert.equal(await meant(line, CALLER), caller, line);
      assert.equal(await meant(line, RENAMED), renamed, line);
    }
  }
  const others = { pause: 'ek minute ruko', tomorrow: 'kal', forgot: 'सब भूल गया', hard: 'samajh nahi aaya', drop: 'book badal do', own: 'main khud padh raha hoon', useless: 'bekaar hai', next: 'aage padho', no: 'nahi' };
  for (const [want, line] of Object.entries(others)) assert.equal(await meant(line, CALLER), want, line);
  for (const line of ['kal 9 baje', 'कल सुबह 8 बजे', 'raat ko', '9', 'kal']) assert.equal(await meant(line, WHEN), 'time', line);
  for (const line of ['haan maine kal try kiya tha', 'nahi kiya', 'suspense']) assert.equal(await meant(line, OPEN), 'answer', line);
  assert.equal(await meant('hmm', CALLER), 'unclear');
});

test('the fake Prism notices distress and nothing else', async () => {
  const distress = async (state) => (await sarvam.decide({ state, questions: { distress: { type: 'noul', instructions: 'Is the person in distress or talking of self-harm?' } } })).distress.noul;
  for (const line of ['jeene ka mann nahi karta', 'मैं मर जाऊँ', 'I want to die']) assert.ok((await distress(line)) > 0.7, line);
  for (const line of ['haan bolo', 'main bahut busy hoon', 'did he die?', 'suicide thi ya murder?', 'mujhe lagta hai suicide tha', 'why would he want to die?', 'main to mar jaunga itna kaam hai', 'aise jeena nahi aata']) {
    assert.ok((await distress(line)) < 0.3, line);
  }
});

test('the fake Prism does not hear stop, never or distress in ordinary sentences', async () => {
  for (const line of [
    'main to non stop padh raha tha', 'bus stop pe hoon', 'I could not stop reading', "please don't stop", 'TV band karo beta', 'raat ko phone rakh deti hoon', 'main diary rakhta hoon', 'chapter band karo', 'not enough time yaar',
    "don't call me now, call me in the evening", 'yaar call mat karo, meeting mein hoon', 'अभी कॉल मत करो, शाम को करना', "my boss won't stop calling", 'kisi ko call na kar paya', "I don't call that reading", 'phone band hone wala hai',
    'suicide thi ya murder?', 'main to mar jaunga itna kaam hai',
  ]) {
    for (const criteria of [CALLER, OPEN, RENAMED]) assert.ok(!['stop', 'never', 'h', 'i'].includes(await meant(line, criteria)), line);
  }
});
