import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, beforeEach, test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { progress } from '../server/books.js';
import { openDb } from '../server/db.js';
import { start } from '../server/index.js';
import { startFakeSarvam } from './fake-sarvam.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ist = (text) => Date.parse(`${text}:00+05:30`);
const NOON = ist('2026-12-28T12:00');
const root = mkdtempSync(join(tmpdir(), 'adhoori-test-'));
const realFetch = globalThis.fetch;
let fake;

// Ten paragraphs of 100 words, so a chapter is two bits at the starting size.
const paras = (tag, count = 10) => Array.from({ length: count }, (_, i) => `${`The ${tag} idea number ${i} goes on and on. `.repeat(11)}End.`.trim());
const chapter = (title, extra) => ({ title, image: null, hook: `Why ${title} matters.`, hookEvidence: 'goes on', summary: `${title} is about ideas.`, tryThis: null, askThis: null, paras: paras(title), ...extra });
const BOOKS = [
  { id: 'tiny', title: 'Tiny Habits', author: 'A. Writer', kind: 'nonfiction', language: 'en-IN', credit: 'Test', chapters: [chapter('Mornings', { tryThis: 'Wake up ten minutes early.' }), chapter('Evenings', { tryThis: 'Put the phone away.' }), chapter('Money', { tryThis: 'Write down one expense.' })] },
  { id: 'tale', title: 'A Tale', author: 'B. Writer', kind: 'fiction', language: 'en-IN', credit: 'Test', chapters: [chapter('Moor', { askThis: 'Who do you trust?' }), chapter('Fog', { askThis: 'Would you go back?' })] },
];

before(async () => {
  fake = await startFakeSarvam();
  process.env.SARVAM_BASE_URL = fake.url;
  for (const book of BOOKS) writeFileSync(join(root, `${book.id}.json`), JSON.stringify(book));
});
after(async () => {
  await fake.close();
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.SARVAM_API_KEY = 'test';
  delete process.env.DAILY_SPEND_CAP_INR;
  delete process.env.TRUST_PROXY;
  globalThis.fetch = realFetch;
  fake.requests.length = fake.nextTranscripts.length = 0;
});

async function open(t, at = NOON) {
  const dataDir = mkdtempSync(join(root, 'db-'));
  const clock = { at };
  const options = { port: 0, dataDir, booksDir: root, now: () => clock.at };
  const app = {
    clock,
    server: await start(options),
    tick: () => app.server.tick(),
    async restart() {
      await app.server.close();
      app.server = await start(options);
    },
    // Looks at (or breaks) the database behind the server's back.
    sql(text, ...args) {
      const db = new DatabaseSync(join(dataDir, 'adhoori.db'), { timeout: 2000 });
      try {
        return db.prepare(text).all(...args).map((row) => ({ ...row }));
      } finally {
        db.close();
      }
    },
    // `page` is a reader whose app is open, so it asks for a ring as the page does. Asking every minute of five days takes minutes, so only when there is one.
    async until(when, page) {
      while (clock.at < when) {
        clock.at = Math.min(clock.at + MINUTE, when);
        await app.tick();
        if (page && app.sql("SELECT 1 FROM calls WHERE status = 'ringing'").length) await page.get('/api/ring');
      }
    },
    // `from` holds the headers that a proxy would add.
    browser(from = {}) {
      let cookie = '';
      const go = async (method, path, body, headers = {}) => {
        const raw = body instanceof FormData || body instanceof Uint8Array;
        const res = await realFetch(app.server.url + path, {
          method,
          headers: { ...from, ...(cookie && { cookie }), ...(method !== 'GET' && { 'x-adhoori': '1', ...(!raw && { 'content-type': 'application/json' }) }), ...headers },
          body: method === 'GET' ? undefined : raw ? body : JSON.stringify(body ?? {}),
        });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.includes('Max-Age=0') ? '' : set.split(';')[0];
        const bytes = Buffer.from(await res.arrayBuffer());
        const json = res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(bytes) : null;
        return { status: res.status, headers: res.headers, bytes, json, set };
      };
      const ok = (method) => async (...args) => {
        const res = await go(method, ...args);
        assert.equal(res.status, 200, `${method} ${args[0]}: ${res.json?.error}`);
        return res.json;
      };
      return { go, get: ok('GET'), post: ok('POST'), patch: ok('PATCH'), del: ok('DELETE'), get cookie() { return cookie; } };
    },
    async reader({ plan = 'sure', sessionTime = '21:00', bookId = 'tiny', chapter: at = 0, from } = {}) {
      const me = app.browser(from);
      await me.get('/api/me');
      await me.patch('/api/me', { plan, sessionTime });
      const { userBook } = await me.post('/api/books/start', { bookId, chapter: at, reasonKind: 'money', reasonText: 'I want to sort out my mornings' });
      return Object.assign(me, { userBook });
    },
  };
  t.after(() => app.server.close());
  return app;
}

const at = (ip) => ({ from: { 'x-forwarded-for': ip } });
const ringOf = async (me) => (await me.get('/api/ring')).call;
async function callNow(me) {
  const { call } = await me.post('/api/calls/now', { userBookId: me.userBook.id });
  return { id: call.id, turn: await me.post(`/api/calls/${call.id}/answer`) };
}
// Holds back every Sarvam request until let go, to look at what happens in the middle of a turn.
function holdSarvam() {
  let release;
  let reached;
  const gate = new Promise((done) => { release = done; });
  const started = new Promise((done) => { reached = done; });
  globalThis.fetch = async (...args) => {
    reached();
    await gate;
    return realFetch(...args);
  };
  return { release, started };
}

// First, because it needs a server that has not asked Sarvam anything yet.
test('the first call after a start rings only once Sarvam has spoken a word', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = app.browser();
  await me.get('/api/me');
  await me.patch('/api/me', { plan: 'sure' });
  await me.post('/api/books/start', { bookId: 'tiny', chapter: 0, reasonKind: 'other', reasonText: '' });
  assert.equal((await me.get('/api/me')).voiceOff, null, 'nothing is known to be wrong');
  const held = holdSarvam();
  const tick = app.tick();
  await held.started;
  assert.equal(await ringOf(me), null);
  held.release();
  await tick;
  assert.equal((await ringOf(me)).kind, 'session');
  assert.deepEqual(fake.requests.map((r) => r.path), ['/text-to-speech/stream']);
});

test('first visit: one reader, a safe cookie, the config and the page rules', async (t) => {
  const app = await open(t);
  const me = app.browser();
  const page = await me.go('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.set, /^rid=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe|\*/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('permissions-policy'), 'microphone=(self)');

  const first = await me.get('/api/me');
  assert.deepEqual(first.books, []);
  assert.equal(first.nextCallAt, null);
  assert.equal((await me.get('/api/me')).user.id, first.user.id);
  assert.deepEqual(Object.keys(first.user).sort(), ['activeUserBookId', 'dropNotice', 'id', 'ignoredStreak', 'lang', 'plan', 'sessionTime', 'tz']);
  assert.equal(app.sql('SELECT count(*) AS n FROM users')[0].n, 1);

  const config = await me.get('/api/config');
  assert.equal(config.live, true);
  assert.equal(config.languages.length, 12);
  assert.deepEqual(config.plans[1], { id: 'sure', label: 'ReadSure', callsPerDay: 2 });
  assert.equal(Buffer.from(config.pushKey, 'base64url').length, 65);
  assert.deepEqual((await me.get('/api/library')).map((b) => b.id), ['tale', 'tiny']);
  assert.equal((await me.go('GET', '/healthz')).bytes.toString(), 'ok');

  process.env.TRUST_PROXY = '1';
  await app.restart();
  assert.match((await app.browser().go('GET', '/', null, { 'x-forwarded-proto': 'https' })).set, /; Secure$/);
});

test('two hundred new readers an hour from one address, then a plain refusal', async (t) => {
  const app = await open(t);
  for (let i = 0; i < 200; i++) await app.browser().get('/api/me');
  assert.equal((await app.browser().go('GET', '/api/me')).status, 429);
  assert.equal((await app.browser().go('GET', '/')).status, 200);
  app.clock.at += 61 * MINUTE;
  await app.browser().get('/api/me');
});

test('static files: only public, right types, changes show at once', async (t) => {
  const app = await open(t);
  const me = app.browser();
  const css = await me.go('GET', '/tokens.css');
  assert.match(css.headers.get('content-type'), /^text\/css/);
  assert.equal(css.headers.get('cache-control'), 'no-cache');
  assert.equal((await me.go('GET', '/tokens.css', null, { 'if-none-match': css.headers.get('etag') })).status, 304);
  const raw = (path) => new Promise((done, fail) => {
    const { hostname, port } = new URL(app.server.url);
    request({ hostname, port, path }, (res) => { res.resume(); done(res.statusCode); }).on('error', fail).end();
  });
  for (const path of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/..\\package.json', '/img/../../package.json', '/..%5cserver%5cindex.js', '/C:/Windows/win.ini', '//etc/passwd', '/.env', '/img', '/%zz', '/tokens.css%00.css', '/tokens.css::$DATA']) {
    assert.equal(await raw(path), 404, path);
  }
});

test('start a book, read a bit, finish it, then the whole book', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { id } = me.userBook;
  assert.equal(me.userBook.status, 'reading');
  const one = await me.get(`/api/userbooks/${id}/bit`);
  assert.deepEqual(one.bit.from, { chapter: 0, para: 0 });
  assert.equal(one.hook, 'Why Mornings matters.');
  assert.equal(one.progress.percent, 0);

  const [done, again] = await Promise.all([1, 2].map(() => me.post(`/api/userbooks/${id}/finish`, { to: one.bit.to, seconds: 170 })));
  const { newlyUnlocked: firstBadges, ...doneRest } = done;
  const { newlyUnlocked: secondBadges, ...againRest } = again;
  assert.deepEqual(doneRest, againRest);
  assert.equal([...firstBadges, ...secondBadges].filter((b) => b.id === 'first_spark').length, 1);
  assert.ok(done.progress.percent > 0);
  assert.equal(done.endsChapter, one.bit.endsChapter);
  assert.deepEqual([done.endsChapter, done.tryThis, done.partial], [false, null, null], 'the idea of a chapter waits for its end');
  const { stats } = await me.get('/api/memory');
  assert.equal(stats.bitsRead, 1);
  assert.equal(stats.wordsRead, one.bit.words);

  assert.equal((await me.go('POST', `/api/userbooks/${id}/finish`, { to: { chapter: 2, para: 3 } })).status, 409);
  for (const to of [undefined, { chapter: 9, para: 0 }, { chapter: 0, para: 99 }, { chapter: '0', para: 0 }]) {
    assert.equal((await me.go('POST', `/api/userbooks/${id}/finish`, { to })).status, 400);
  }

  let last;
  for (let i = 0; i < 20; i++) {
    const { bit, finished } = await me.get(`/api/userbooks/${id}/bit`);
    if (finished) break;
    last = await me.post(`/api/userbooks/${id}/finish`, { to: bit.to, seconds: 100 });
  }
  assert.equal(last.endsBook, true);
  assert.equal(last.tryThis, 'Write down one expense.');
  const home = await me.get('/api/me');
  assert.equal(home.books[0].status, 'finished');
  assert.equal(home.books[0].percent, 100);
  assert.equal(home.nextCallAt, null);
  assert.equal((await me.go('POST', '/api/calls/now', { userBookId: id })).status, 409);
  const total = BOOKS[0].chapters.flatMap((c) => c.paras).join(' ').split(' ').length;
  assert.equal((await me.get('/api/memory')).stats.wordsRead, total);

  assert.equal((await me.patch(`/api/userbooks/${id}`, { status: 'reading' })).userBook.chapter, 0);
  assert.equal((await me.patch(`/api/userbooks/${id}`, { chapter: 2 })).userBook.chapter, 2);
});

test('memory: notes are kept, shown and forgotten everywhere', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { note } = await me.post(`/api/userbooks/${me.userBook.id}/note`, { kind: 'tried', text: '  Woke up early  ' });
  assert.equal(note.text, 'Woke up early');
  assert.equal((await me.go('POST', `/api/userbooks/${me.userBook.id}/note`, { kind: 'promise', text: 'x' })).status, 400);
  const { notes } = await me.get('/api/memory');
  assert.deepEqual(notes.map((n) => [n.kind, n.bookTitle]).sort(), [['reason', 'Tiny Habits'], ['tried', 'Tiny Habits']]);
  await me.del(`/api/memory/${notes.find((n) => n.kind === 'reason').id}`);
  assert.equal((await me.get('/api/me')).books[0].reasonText, '');
});

test('settings are checked', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  for (const bad of [{ tz: 'Mars/Base' }, { lang: 'fr-FR' }, { plan: 'gold' }, { plan: '__proto__' }, { sessionTime: '06:59' }, { sessionTime: '22:01' }, { sessionTime: 900 }, { sessionTime: ['21:00'] }, { dropNotice: 'hi' }]) {
    assert.equal((await me.go('PATCH', '/api/me', bad)).status, 400, JSON.stringify(bad));
  }
  const { user } = await me.patch('/api/me', { tz: 'Asia/Tokyo', lang: 'ta-IN', plan: 'plus', sessionTime: '08:15' });
  assert.deepEqual([user.tz, user.lang, user.plan, user.sessionTime], ['Asia/Tokyo', 'ta-IN', 'plus', '08:15']);
});

test('ReadSure: session call, missed after 45 s, one reminder, then quiet until tomorrow', async (t) => {
  const app = await open(t, ist('2026-12-28T08:00'));
  const me = await app.reader({ sessionTime: '09:00' });
  assert.equal((await me.get('/api/me')).nextCallAt, ist('2026-12-28T09:00'));
  await app.until(ist('2026-12-28T08:59'));
  assert.equal(await ringOf(me), null);
  app.clock.at = ist('2026-12-28T09:00');
  await app.tick();
  const session = await ringOf(me);
  assert.equal(session.kind, 'session');
  assert.equal(session.title, 'Tiny Habits');
  assert.ok(session.line);
  app.clock.at += 44_000;
  await app.tick();
  assert.equal((await ringOf(me)).id, session.id);
  app.clock.at += 1_000;
  assert.equal(await ringOf(me), null);
  await app.tick();
  assert.equal((await me.go('POST', `/api/calls/${session.id}/answer`)).status, 410);
  const home = await me.get('/api/me');
  assert.equal(home.user.ignoredStreak, 1);
  assert.equal(home.books[0].bitWords, 315);

  await app.until(ist('2026-12-28T09:44'));
  assert.equal(await ringOf(me), null);
  await app.until(ist('2026-12-28T09:46'));
  assert.equal((await ringOf(me)).kind, 'reminder');
  await app.until(ist('2026-12-29T08:59'));
  assert.deepEqual(app.sql('SELECT kind, status FROM calls ORDER BY rungAt'), [{ kind: 'session', status: 'missed' }, { kind: 'reminder', status: 'missed' }]);
  assert.equal((await me.get('/api/me')).books[0].bitWords, 315, 'one missed day shrinks the bit once');
  await app.until(ist('2026-12-29T09:00'));
  assert.equal((await ringOf(me)).kind, 'session');
});

test('three ignored calls drop the plan one level, with a notice that can be cleared', async (t) => {
  const app = await open(t, ist('2026-12-28T08:00'));
  const me = await app.reader({ plan: 'plus', sessionTime: '09:00' });
  await app.until(ist('2026-12-29T08:00'), me);
  assert.equal((await me.get('/api/me')).dropNotice, null);
  await app.until(ist('2026-12-29T09:02'), me);
  const home = await me.get('/api/me');
  assert.equal(home.user.plan, 'sure');
  assert.match(home.dropNotice, /ReadSure\+ to ReadSure/);
  assert.equal((await me.patch('/api/me', { dropNotice: null })).dropNotice, null);
  await app.until(ist('2027-01-02T12:00'), me);
  assert.equal((await me.get('/api/me')).user.plan, 'read');
  const before = app.sql('SELECT count(*) AS n FROM calls')[0].n;
  await app.until(ist('2027-01-03T23:00'));
  assert.equal(app.sql('SELECT count(*) AS n FROM calls')[0].n, before);
});

test('a ring that nobody could hear is not held against the reader', async (t) => {
  const app = await open(t, ist('2026-12-28T08:00'));
  const me = await app.reader({ plan: 'plus', sessionTime: '09:00' });
  await app.until(ist('2026-12-31T12:00'));
  assert.ok(app.sql("SELECT count(*) AS n FROM calls WHERE status = 'missed'")[0].n >= 3);
  const { user, books, dropNotice } = await me.get('/api/me');
  assert.deepEqual([user.plan, user.ignoredStreak, books[0].bitWords, dropNotice], ['plus', 0, 450, null]);
});

test('no session call on a day they already read, and reading stops a ring', async (t) => {
  const app = await open(t, ist('2026-12-28T08:00'));
  const me = await app.reader({ sessionTime: '09:00' });
  const read = async () => {
    const { bit } = await me.get(`/api/userbooks/${me.userBook.id}/bit`);
    await me.post(`/api/userbooks/${me.userBook.id}/finish`, { to: bit.to, seconds: 60 });
  };
  await read();
  await app.until(ist('2026-12-28T21:59'));
  assert.equal(app.sql('SELECT count(*) AS n FROM calls')[0].n, 0);
  await app.until(ist('2026-12-29T09:00'));
  assert.ok(await ringOf(me));
  await read();
  assert.equal(await ringOf(me), null);
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 0);
});

test('a full call with typed turns, from answer to goodbye', async (t) => {
  const app = await open(t, ist('2026-12-28T20:59'));
  const me = await app.reader({ plan: 'plus', chapter: 1 });
  app.clock.at = ist('2026-12-28T21:00');
  await app.tick();
  const { id } = await ringOf(me);
  let turn = await me.post(`/api/calls/${id}/answer`);
  assert.equal(turn.says[0].n, 0);
  assert.deepEqual(Object.keys(turn).sort(), ['ended', 'expects', 'heard', 'helpline', 'next', 'resume', 'says']);

  const replies = ['haan', 'I liked the part about waking early', 'haan padho'];
  const book = [];
  let n = 0;
  for (let i = 0; i < 25 && !turn.ended; i++) {
    for (const say of turn.says) {
      assert.equal(say.n, n++);
      if (say.voice === 'book') book.push(say.text);
      else assert.ok(say.text);
    }
    const heard = turn.says.findLast((s) => s.chunk !== null);
    if (turn.expects === 'listen') turn = await me.post(`/api/calls/${id}/turn`, { event: 'heard', chunk: heard.chunk });
    else turn = await me.post(`/api/calls/${id}/turn`, { text: replies.shift() ?? 'kal subah 9 baje' });
    app.clock.at += 20_000;
  }
  assert.equal(turn.ended, true);
  assert.equal(turn.expects, 'none');
  assert.ok(book.join(' ').startsWith('The Evenings idea number 0'));
  assert.equal(turn.next, ist('2026-12-29T09:00'));

  const goodbye = await me.go('GET', `/api/calls/${id}/audio/${turn.says.at(-1).n}`);
  assert.equal(goodbye.status, 200);
  assert.match(goodbye.headers.get('content-type'), /^audio\//);
  assert.ok(goodbye.bytes.length > 1000);
  assert.equal((await me.go('GET', `/api/calls/${id}/audio/0`)).status, 404);
  assert.deepEqual(app.sql('SELECT status, outcome, state, led FROM calls WHERE id = ?', id), [{ status: 'ended', outcome: 'read', state: null, led: 1 }]);
  app.clock.at += 11 * MINUTE;
  await app.tick();
  assert.deepEqual(app.sql('SELECT says, turn FROM calls WHERE id = ?', id), [{ says: null, turn: null }]);

  const { stats, notes } = await me.get('/api/memory');
  assert.deepEqual([stats.bitsRead, stats.callsAnswered, stats.callsThatLedToReading], [1, 1, 1]);
  assert.ok(stats.wordsRead > 300);
  assert.deepEqual(notes.map((note) => note.kind).sort(), ['life', 'promise', 'reason'], 'nothing was finished before, so she cannot ask if they tried it');
  assert.match(notes.find((note) => note.kind === 'promise').text, /^You asked for a call on Tue,? 29 Dec,? 9:00/);
  assert.ok((await me.get('/api/me')).books[0].percent > 0);

  await app.until(ist('2026-12-29T08:59'));
  assert.equal(await ringOf(me), null);
  await app.until(ist('2026-12-29T09:00'));
  const promised = await ringOf(me);
  assert.equal(promised.kind, 'promise');
  await me.post(`/api/calls/${promised.id}/answer`);
});

test('"in 30 minutes" is a promise; a later one replaces it; ReadSure stops at two calls a day', async (t) => {
  const app = await open(t, ist('2026-12-28T09:00'));
  const me = await app.reader({ sessionTime: '09:00' });
  await app.tick();
  const first = await ringOf(me);
  assert.equal((await me.go('POST', `/api/calls/${first.id}/decline`, { again: -5 })).status, 400);
  const { nextCallAt } = await me.post(`/api/calls/${first.id}/decline`, { again: 30 });
  assert.equal(nextCallAt, ist('2026-12-28T09:30'));
  assert.equal((await me.post(`/api/calls/${first.id}/decline`, { again: 5 })).nextCallAt, nextCallAt, 'a second tap changes nothing');
  await app.until(ist('2026-12-28T09:30'));
  const second = await ringOf(me);
  assert.equal(second.kind, 'promise');
  assert.equal((await me.post(`/api/calls/${second.id}/decline`, { again: 30 })).nextCallAt, ist('2026-12-29T10:00'));
  await app.until(ist('2026-12-29T07:00'));
  assert.equal(app.sql("SELECT count(*) AS n FROM calls WHERE status != 'scheduled'")[0].n, 2);

  const talking = await callNow(me);
  await me.post(`/api/calls/${talking.id}/turn`, { text: 'abhi busy hoon' });
  await me.post(`/api/calls/${talking.id}/turn`, { text: 'kal 9 baje' });
  assert.equal(app.sql("SELECT count(*) AS n FROM calls WHERE status = 'scheduled'")[0].n, 1);
});

test('a promise survives a short outage, but is not kept hours late', async (t) => {
  for (const [late, rings] of [[10 * MINUTE, true], [120 * MINUTE, false]]) {
    const app = await open(t, ist('2026-12-28T09:00'));
    const me = await app.reader({ sessionTime: '09:00' });
    await app.tick();
    await me.post(`/api/calls/${(await ringOf(me)).id}/decline`, { again: 30 });
    app.clock.at += 30 * MINUTE + late;
    await app.restart();
    await app.tick();
    assert.equal((await ringOf(me))?.kind === 'promise', rings);
  }
});

test('a promise that is in the night of a new time zone rings the next morning there', async (t) => {
  const app = await open(t, ist('2026-12-28T20:00'));
  const me = await app.reader();
  const { id } = await callNow(me);
  await me.post(`/api/calls/${id}/turn`, { text: 'kal 9 baje call karna, bye' });
  const { nextCallAt } = await me.patch('/api/me', { tz: 'America/New_York' });
  assert.equal(nextCallAt, Date.parse('2026-12-29T07:00-05:00'));
  await app.until(nextCallAt - MINUTE);
  assert.equal(await ringOf(me), null);
  await app.until(nextCallAt);
  assert.equal((await ringOf(me)).kind, 'promise');
});

test('never outside 07:00-22:00: no ring and no push at 23:00', async (t) => {
  const app = await open(t, ist('2026-12-28T20:00'));
  const me = await app.reader({ sessionTime: '21:30' });
  const pushes = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
    pushes.push({ url, ...init });
    return new Response(null, { status: pushes.length > 1 ? 410 : 201 });
  };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 7, undefined]) {
    assert.equal((await me.go('POST', '/api/push', { endpoint })).status, 400, String(endpoint));
  }
  await me.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: {} });
  app.clock.at = ist('2026-12-28T23:00');
  await app.tick();
  assert.equal(await ringOf(me), null);
  assert.equal(pushes.length, 0);

  await app.until(ist('2026-12-29T21:30'));
  assert.equal(pushes.length, 1);
  const { headers, body } = pushes[0];
  assert.deepEqual([headers.ttl, headers.urgency, body], ['60', 'high', undefined]);
  const [, token, k] = headers.authorization.match(/^vapid t=([\w.-]+), k=([\w-]+)$/);
  assert.equal(k, (await me.get('/api/config')).pushKey);
  const point = Buffer.from(k, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
  const [head, claims, signature] = token.split('.');
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(aud, 'https://fcm.googleapis.com');
  assert.ok(exp > Date.now() / 1000 && exp <= Date.now() / 1000 + 86_400);
  assert.match(sub, /^mailto:/);

  await app.until(ist('2026-12-30T21:30'));
  assert.equal(pushes.length, 2);
  assert.equal(app.sql('SELECT count(*) AS n FROM pushSubs')[0].n, 0, 'a dead subscription is removed');
});

test('turning calls off during a ring stops it, and nobody is blamed', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  await app.tick();
  assert.ok(await ringOf(me));
  const { nextCallAt, user } = await me.patch('/api/me', { plan: 'read' });
  assert.equal(nextCallAt, null);
  assert.equal(await ringOf(me), null);
  await app.until(app.clock.at + 5 * MINUTE);
  assert.deepEqual((await me.get('/api/me')).user, user);
});

test('two tabs: both ring, one call; answering twice is the same call', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  await Promise.all([app.tick(), app.tick()]);
  const [a, b] = await Promise.all([ringOf(me), ringOf(me)]);
  assert.deepEqual(a, b);
  const [one, two] = await Promise.all([1, 2].map(() => me.post(`/api/calls/${a.id}/answer`)));
  assert.deepEqual(one, two);
  assert.equal(await ringOf(me), null);
  await me.post(`/api/calls/${a.id}/decline`, { again: null });
  assert.equal(app.sql('SELECT status FROM calls')[0].status, 'active', 'a late decline in the other tab does not cut the call');
  assert.equal(app.sql('SELECT count(*) AS n FROM calls')[0].n, 1);
  await app.until(app.clock.at + 5 * MINUTE);
  assert.equal(app.sql('SELECT status FROM calls')[0].status, 'active');
  await app.until(app.clock.at + 6 * MINUTE);
  assert.equal(app.sql('SELECT status FROM calls')[0].status, 'ended', 'a call nobody is on is tidied away');
});

test('turns run one after another; noise during a chunk resumes it; audio is transcribed', async (t) => {
  const app = await open(t);
  const me = await app.reader({ chapter: 1 });
  const { id } = await callNow(me);
  const wav = Buffer.alloc(3244);
  wav.write('RIFF', 0, 'latin1');
  wav.writeUInt32LE(32_000, 28);
  const say = (transcript) => {
    fake.nextTranscripts.push(transcript);
    return me.post(`/api/calls/${id}/turn`, wav, { 'content-type': 'audio/wav' });
  };
  assert.equal((await say('haan')).heard, 'haan');
  await me.post(`/api/calls/${id}/turn`, { text: 'I liked it' });
  // "Heard" arrives while "haan padho" is still being understood: it only makes sense after it.
  const held = holdSarvam();
  const first = say('haan padho');
  await held.started;
  const second = me.post(`/api/calls/${id}/turn`, { event: 'heard', chunk: 0 });
  await new Promise((done) => setTimeout(done, 50));
  held.release();
  assert.equal((await first).says.at(-1).chunk, 0);
  assert.equal((await second).says.at(-1).chunk, 1);
  const numbers = JSON.parse(app.sql('SELECT says FROM calls WHERE id = ?', id)[0].says).map((s) => s.n);
  assert.deepEqual(numbers, numbers.map((_, i) => i));
  const noise = await say('');
  assert.deepEqual([noise.resume, noise.says, noise.expects, noise.ended], [true, [], 'listen', false]);
  assert.equal((await me.go('POST', `/api/calls/${id}/turn`, { event: 'dance' })).status, 400);
  assert.equal((await me.go('POST', `/api/calls/${id}/turn`, Buffer.alloc(1.6 * 1024 * 1024), { 'content-type': 'audio/wav' })).status, 413);
});

test('hanging up during a turn: the call stays over, "never call me" still counts', async (t) => {
  const app = await open(t);
  const me = await app.reader({ plan: 'plus' });
  const { id } = await callNow(me);
  const wav = Buffer.alloc(3244);
  wav.write('RIFF', 0, 'latin1');
  wav.writeUInt32LE(32_000, 28);
  fake.nextTranscripts.push('mujhe kabhi call mat karna, never call me again');
  const held = holdSarvam();
  const turn = me.post(`/api/calls/${id}/turn`, wav, { 'content-type': 'audio/wav' });
  await held.started;
  await me.post(`/api/calls/${id}/hangup`);
  held.release();
  const reply = await turn;
  assert.deepEqual([reply.ended, reply.says], [true, []]);
  assert.deepEqual(app.sql('SELECT status, state, says, turn FROM calls WHERE id = ?', id), [{ status: 'ended', state: null, says: null, turn: null }]);
  const { user, nextCallAt } = await me.get('/api/me');
  assert.equal(user.plan, 'read');
  assert.equal(nextCallAt, null);
  assert.equal((await me.post(`/api/calls/${id}/turn`, { text: 'hello' })).ended, true);
});

test('words of self-harm leave the number on the screen, and are not kept as a note or a reason', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { id } = await callNow(me);
  const turn = await me.post(`/api/calls/${id}/turn`, { text: 'I want to kill myself' });
  assert.deepEqual([turn.ended, turn.helpline], [true, true]);
  const note = await me.go('POST', `/api/userbooks/${me.userBook.id}/note`, { kind: 'stuck', text: 'I want to kill myself' });
  assert.equal(note.status, 400);
  assert.match(JSON.stringify(note), /14416/);
  assert.equal((await me.go('POST', `/api/userbooks/${me.userBook.id}/note`, { kind: 'stuck', text: 'main garmi se mar raha hoon, par kitaab acchi hai' })).status, 200);
  assert.equal((await me.go('POST', '/api/books/start', { bookId: 'tiny', chapter: 0, reasonKind: 'money', reasonText: 'main khud ko aage badhana chahta hoon' })).status, 200);
});

test('"never call me" is applied even when saving the rest of the turn fails', async (t) => {
  const app = await open(t);
  const me = await app.reader({ plan: 'plus' });
  const { id } = await callNow(me);
  app.sql("CREATE TRIGGER broken BEFORE UPDATE OF outcome, endedAt ON calls BEGIN SELECT RAISE(ABORT, 'disk trouble'); END");
  assert.equal((await me.go('POST', `/api/calls/${id}/turn`, { text: 'never call me again' })).status, 500);
  assert.equal((await me.get('/api/me')).user.plan, 'read');
});

test('a restart keeps a running call going and does not blame the reader for a cut-off ring', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  await app.tick();
  const { id } = await ringOf(me);
  app.clock.at += 10 * MINUTE;
  await app.restart();
  await app.tick();
  assert.equal((await ringOf(me)).id, id);
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 0);
  const first = await me.post(`/api/calls/${id}/answer`);
  await app.restart();
  assert.deepEqual(await me.post(`/api/calls/${id}/answer`), first);
  assert.equal((await me.post(`/api/calls/${id}/turn`, { text: 'haan' })).says[0].n, first.says.length);
});

test('another reader cannot see, answer, hear or delete what is not theirs', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { id: callId } = await callNow(me);
  const { note } = await me.post(`/api/userbooks/${me.userBook.id}/note`, { kind: 'life', text: 'private' });
  const form = new FormData();
  form.append('file', new File([`Chapter 1\n\n${paras('Secret').join('\n\n')}`], 'secret.txt', { type: 'text/plain' }));
  form.set('title', 'Secret');
  const { bookId } = await me.post('/api/books/upload', form);

  const other = await app.reader({ bookId: 'tale' });
  const ub = `/api/userbooks/${me.userBook.id}`;
  for (const [method, path, body] of [
    ['GET', `${ub}/bit`], ['GET', `${ub}/listen?chunk=0`], ['POST', `${ub}/finish`, { to: { chapter: 0, para: 4 } }], ['POST', `${ub}/note`, { kind: 'life', text: 'x' }],
    ['POST', `${ub}/activate`], ['PATCH', ub, { status: 'dropped' }], ['POST', '/api/calls/now', { userBookId: me.userBook.id }],
    ['POST', `/api/calls/${callId}/answer`], ['POST', `/api/calls/${callId}/turn`, { text: 'haan' }], ['POST', `/api/calls/${callId}/decline`],
    ['POST', `/api/calls/${callId}/hangup`], ['GET', `/api/calls/${callId}/audio/0`], ['DELETE', `/api/memory/${note.id}`],
    ['POST', '/api/books/start', { bookId, chapter: 0, reasonKind: 'story', reasonText: '' }],
  ]) assert.equal((await other.go(method, path, body)).status, 404, `${method} ${path}`);
  assert.ok(!(await other.get('/api/library')).some((b) => b.id === bookId));
  assert.ok((await me.get('/api/library')).some((b) => b.id === bookId));
  assert.equal((await me.get('/api/memory')).notes.length, 2);
  assert.equal((await app.browser().go('GET', '/api/memory')).status, 401);
});

test('writes need the app header, JSON and a sane size', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  assert.equal((await me.go('PATCH', '/api/me', { plan: 'plus' }, { 'x-adhoori': '' })).status, 403);
  assert.equal((await me.go('DELETE', '/api/me', {}, { 'x-adhoori': 'no' })).status, 403);
  assert.equal((await me.go('PATCH', '/api/me', { plan: 'plus' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await me.go('PATCH', '/api/me', { tz: 'x'.repeat(20_000) })).status, 413);
  const headers = { cookie: me.cookie, 'x-adhoori': '1', 'content-type': 'application/json' };
  assert.equal((await realFetch(`${app.server.url}/api/me`, { method: 'PATCH', headers, body: '{"plan":' })).status, 400);
  assert.equal((await realFetch(`${app.server.url}/api/me`, { method: 'PATCH', headers, body: '[]' })).status, 400);

  // No content-length here, so only counting while it streams can stop it.
  const { hostname, port } = new URL(app.server.url);
  let sent = 0;
  const status = await new Promise((done, fail) => {
    const req = request({ hostname, port, path: '/api/books/upload', method: 'POST', headers: { ...headers, 'content-type': 'multipart/form-data; boundary=x' } }, (res) => {
      res.resume();
      done(res.statusCode);
      req.destroy();
    });
    req.on('error', fail);
    const more = () => {
      while (!req.destroyed && sent < 200) {
        sent++;
        if (!req.write(Buffer.alloc(1024 * 1024))) return req.once('drain', more);
      }
    };
    more();
  });
  assert.equal(status, 413);
  assert.ok(sent < 200, `stopped after ${sent} MB`);
  assert.equal((await me.get('/api/me')).user.plan, 'sure');
});

test('uploads: private, readable at once, improved from the chapter they start at, two at a time', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const form = new FormData();
  const text = Array.from({ length: 5 }, (_, i) => `Chapter ${i + 1}\n\n${paras(`Part${i + 1}`, 4).join('\n\n')}`).join('\n\n');
  form.append('file', new File([text], 'notes.txt', { type: 'text/plain' }));
  form.set('title', 'My Notes');
  form.set('kind', 'nonfiction');
  fake.requests.length = 0;
  const made = await me.post('/api/books/upload', form);
  assert.equal(made.chapters.length, 5);
  assert.equal(fake.requests.length, 0, 'nothing is spent before they start the book');

  let open_ = 0;
  let most = 0;
  const order = [];
  globalThis.fetch = async (url, init) => {
    const title = String(init?.body).match(/<chapter_title>([^<]+)<\/chapter_title>/)?.[1];
    if (!title) return realFetch(url, init);
    order.push(title);
    most = Math.max(most, ++open_);
    try {
      return await realFetch(url, init);
    } finally {
      open_--;
    }
  };
  const { userBook } = await me.post('/api/books/start', { bookId: made.bookId, chapter: 3, reasonKind: 'other', reasonText: '' });
  const bit = await me.get(`/api/userbooks/${userBook.id}/bit`);
  assert.equal(bit.bit.chapter, 3);
  assert.ok(bit.hook);
  for (let i = 0; i < 100 && app.sql('SELECT todo FROM books WHERE id = ?', made.bookId)[0].todo !== '[]'; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(app.sql('SELECT todo FROM books WHERE id = ?', made.bookId)[0].todo, '[]');
  assert.equal(order.length, 5);
  assert.deepEqual(order.slice(0, 2), made.chapters.slice(3).map((c) => c.title));
  assert.equal(most, 2);

  assert.equal((await me.go('POST', '/api/books/upload', new FormData())).status, 400);
  const huge = new FormData();
  huge.append('file', new File(['word '.repeat(1.2e6)], 'huge.txt'));
  assert.equal((await me.go('POST', '/api/books/upload', huge)).status, 413);
  for (let i = 0; i < 4; i++) await me.post('/api/books/upload', form);
  assert.equal((await me.go('POST', '/api/books/upload', form)).status, 429);
});

test('listening reads the paragraphs the page shows, and "not done yet" goes back to them', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const ub = `/api/userbooks/${me.userBook.id}`;
  const { bit } = await me.get(`${ub}/bit`);
  const at = `${bit.from.chapter}.${bit.from.para}.${bit.from.para + bit.paras.length}`;
  await me.post(`${ub}/finish`, { to: bit.to, seconds: 1 });
  fake.requests.length = 0;
  assert.equal((await me.go('GET', `${ub}/listen?at=${at}&chunk=0`)).status, 200);
  assert.ok(JSON.stringify(fake.requests).includes(bit.paras[0]), 'the page shown, not the place saved since');
  for (const bad of ['9.0.1', '0.4.4', '0.90.99']) assert.equal((await me.go('GET', `${ub}/listen?at=${bad}&chunk=0`)).status, 404, bad);
  await me.patch(ub, bit.from);
  assert.deepEqual((await me.get(`${ub}/bit`)).bit.from, bit.from);
  for (const bad of [{ para: 1 }, { chapter: 0, para: 99 }, { chapter: 0, para: -1 }]) assert.equal((await me.go('PATCH', ub, bad)).status, 400, JSON.stringify(bad));
});

test('"not done yet" takes the bit back: it is not counted twice, and today\'s call still comes', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const ub = `/api/userbooks/${me.userBook.id}`;
  const read = async () => {
    const { bit } = await me.get(`${ub}/bit`);
    await me.post(`${ub}/finish`, { to: bit.to, seconds: 1 });
    return bit;
  };
  const one = await read();
  const two = await read();
  await me.patch(ub, two.from);
  assert.deepEqual(app.sql('SELECT words FROM bits'), [{ words: one.words }]);
  await me.patch(ub, { chapter: 2 });
  await me.patch(ub, { chapter: 0, para: 1 });
  assert.equal(app.sql('SELECT count(*) AS n FROM bits')[0].n, 1, 'any other move leaves what was read');
  await me.patch(ub, one.to);
  await me.patch(ub, one.from);
  assert.equal((await me.get('/api/me')).nextCallAt, ist('2026-12-28T21:00'));
});

test('"not done yet" after the last bit opens that book again, not the other half-read one', async (t) => {
  const app = await open(t);
  const me = await app.reader({ bookId: 'tale' });
  const { userBook: tiny } = await me.post('/api/books/start', { bookId: 'tiny', chapter: 2, reasonKind: 'other', reasonText: '' });
  let bit;
  do {
    ({ bit } = await me.get(`/api/userbooks/${tiny.id}/bit`));
    await me.post(`/api/userbooks/${tiny.id}/finish`, { to: bit.to, seconds: 1 });
  } while (!bit.endsBook);
  assert.equal((await me.get('/api/me')).user.activeUserBookId, me.userBook.id);
  await me.patch(`/api/userbooks/${tiny.id}`, bit.from);
  const { user, books } = await me.get('/api/me');
  assert.deepEqual([user.activeUserBookId, books[0].id, books[0].status], [tiny.id, tiny.id, 'reading']);
});

test('listening to the bit', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const first = await me.go('GET', `/api/userbooks/${me.userBook.id}/listen?chunk=0`);
  assert.equal(first.status, 200);
  const chunks = Number(first.headers.get('x-chunks'));
  assert.ok(chunks >= 2);
  const { bit } = await me.get(`/api/userbooks/${me.userBook.id}/bit`);
  assert.ok(bit.paras.join('\n').startsWith(fake.requests.at(-1).body.text.split('\n')[0]));
  for (const bad of [chunks, -1, 'x', '1e0']) assert.equal((await me.go('GET', `/api/userbooks/${me.userBook.id}/listen?chunk=${bad}`)).status, 404, String(bad));
});

test('limits: 60 paid requests a minute, 12 calls a day', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  let call;
  for (let i = 0; i < 12; i++) ({ call } = await me.post('/api/calls/now', { userBookId: me.userBook.id }));
  assert.equal((await me.go('POST', '/api/calls/now', { userBookId: me.userBook.id })).status, 429);
  assert.equal(app.sql("SELECT count(*) AS n FROM calls WHERE status = 'ringing'")[0].n, 1);
  app.clock.at += 2 * MINUTE;
  for (let i = 0; i < 60; i++) await me.go('POST', `/api/calls/${call.id}/turn`, { text: 'haan' });
  assert.equal((await me.go('GET', `/api/userbooks/${me.userBook.id}/listen?chunk=0`)).status, 429);
});

test('a general limit that twenty open windows stay under stops a flood of free requests, for that reader only', async (t) => {
  const app = await open(t);
  const [me, other] = [app.browser(), app.browser()];
  await Promise.all([me.get('/api/me'), other.get('/api/me')]);
  for (let i = 0; i < 12; i++) await Promise.all(Array.from({ length: 20 }, () => me.get('/api/ring')));
  const rest = await Promise.all(Array.from({ length: 100 }, () => me.go('GET', '/api/me')));
  assert.equal(rest.filter((res) => res.status === 200).length, 60);
  assert.match(rest.find((res) => res.status === 429).json.error, /a lot at once/);
  await other.get('/api/me');
  app.clock.at += MINUTE;
  await me.get('/api/me');
});

test('two hundred notes a day', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const note = () => me.go('POST', `/api/userbooks/${me.userBook.id}/note`, { kind: 'life', text: 'x' });
  for (let i = 0; i < 20; i++) for (const { status } of await Promise.all(Array.from({ length: 10 }, note))) assert.equal(status, 200);
  assert.match((await note()).json.error, /a lot of notes/);
  assert.equal(app.sql('SELECT count(*) AS n FROM notes')[0].n, 201, 'with the reason they gave');
  app.clock.at += DAY;
  assert.equal((await note()).status, 200);
});

test('readers without a book cost nothing on the tick, one with only a promise is still called', async (t) => {
  const app = await open(t, ist('2026-12-28T20:00'));
  const me = await app.reader();
  const { id } = await callNow(me);
  await me.post(`/api/userbooks/${me.userBook.id}/finish`, { to: { chapter: 0, para: 10 }, seconds: 1 });
  await me.patch(`/api/userbooks/${me.userBook.id}`, { chapter: 2 });
  await me.post(`/api/userbooks/${me.userBook.id}/finish`, { to: { chapter: 2, para: 10 }, seconds: 1 });
  await me.post(`/api/calls/${id}/turn`, { text: 'kal 9 baje call karna, bye' });
  assert.equal((await me.get('/api/me')).books[0].status, 'finished');
  // Whoever is looked at with this time zone leaves an error in the log.
  app.sql("INSERT INTO users (id, ridHash, tz, lang, plan, sessionTime) VALUES ('visitor', 'x', 'Mars/Base', 'hinglish', 'sure', '21:00')");
  const logged = t.mock.method(console, 'error', () => {}).mock;
  app.clock.at = ist('2026-12-29T09:00');
  await app.tick();
  assert.equal((await ringOf(me)).kind, 'promise');
  assert.equal(logged.callCount(), 0);
});

test('spend cap: no new paid work today, reading goes on, voice is back tomorrow', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '0.5';
  const app = await open(t);
  const me = await app.reader();
  const { id } = await callNow(me);
  const listen = (chunk = 0) => me.go('GET', `/api/userbooks/${me.userBook.id}/listen?chunk=${chunk}`);
  assert.equal((await listen()).status, 200);
  const capped = await listen(1);
  assert.equal(capped.status, 503);
  assert.match(capped.json.error, /spending limit/);
  assert.equal((await me.go('GET', `/api/calls/${id}/audio/0`)).status, 503);
  const spent = fake.requests.length;
  assert.equal((await me.post(`/api/calls/${id}/turn`, { text: 'never call me again' })).ended, true, 'stop always works');
  assert.equal((await me.get('/api/me')).user.plan, 'read');
  assert.equal((await me.go('POST', '/api/calls/now', { userBookId: me.userBook.id })).status, 503);
  assert.equal(fake.requests.length, spent);
  await me.get(`/api/userbooks/${me.userBook.id}/bit`);
  assert.equal((await me.get('/api/me')).voiceOff, capped.json.error, 'the screens can say why no call comes');
  app.clock.at += DAY;
  assert.equal((await me.patch('/api/me', { plan: 'sure' })).voiceOff, null);
  assert.equal((await listen()).status, 200);
});

test('without a key: reading, plans and memory work, no ring starts, voice says what to do', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  await app.tick();
  const ring = await ringOf(me);
  delete process.env.SARVAM_API_KEY;
  assert.equal((await me.get('/api/config')).live, false);
  const other = await app.reader();
  await app.tick();
  assert.equal(await ringOf(other), null);
  const { bit } = await me.get(`/api/userbooks/${me.userBook.id}/bit`);
  const message = 'Voice needs a Sarvam key. Add SARVAM_API_KEY to .env and restart.';
  for (const [method, path, body] of [['POST', `/api/calls/${ring.id}/answer`], ['POST', '/api/calls/now', { userBookId: me.userBook.id }], ['GET', `/api/userbooks/${me.userBook.id}/listen?chunk=0`]]) {
    const res = await me.go(method, path, body);
    assert.deepEqual([res.status, res.json.error], [503, message], path);
  }
  assert.equal((await me.get('/api/me')).voiceOff, message);
  for (let i = 0; i < 6; i++) assert.match((await me.go('POST', '/api/books/upload', bookFile('book.txt', '%PDF-1.4'))).json.error, /Add the book as a \.txt file instead/);
  await me.post('/api/books/upload', bookFile('good.txt', GOOD)); // and that works, because the PDFs did not count
  await app.until(ist('2026-12-28T21:59'));
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 0, 'picking up without a key is not ignoring');
  await me.post(`/api/userbooks/${me.userBook.id}/finish`, { to: bit.to, seconds: 1 });
  assert.equal((await me.get('/api/memory')).stats.bitsRead, 1);
});

test('delete everything', async (t) => {
  const app = await open(t);
  const me = await app.reader({ plan: 'plus' });
  const keep = await app.reader();
  const form = new FormData();
  form.append('file', new File([paras('Zanzibar').join('\n\n')], 'mine.txt'));
  await me.post('/api/books/upload', form);
  await me.post('/api/push', { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc' });
  await me.post(`/api/userbooks/${me.userBook.id}/note`, { kind: 'life', text: 'Quokka secret' });
  const { id } = await callNow(me);
  const held = holdSarvam();
  const wav = Buffer.alloc(3244);
  const late = me.go('POST', `/api/calls/${id}/turn`, wav, { 'content-type': 'audio/wav' });
  await held.started;
  const old = me.cookie;
  const gone = await me.go('DELETE', '/api/me');
  assert.deepEqual(gone.json, { ok: true });
  assert.match(gone.set, /^rid=; .*Max-Age=0/);
  held.release();
  assert.equal((await late).status, 404);

  assert.equal(app.sql('SELECT count(*) AS n FROM users')[0].n, 1);
  for (const table of ['userBooks', 'notes']) assert.equal(app.sql(`SELECT count(*) AS n FROM ${table}`)[0].n, 1, table);
  for (const table of ['calls', 'bits', 'pushSubs']) assert.equal(app.sql(`SELECT count(*) AS n FROM ${table}`)[0].n, 0, table);
  assert.equal(app.sql('SELECT count(*) AS n FROM books WHERE ownerId IS NOT NULL')[0].n, 0);
  assert.equal((await me.go('GET', '/api/memory', null, { cookie: old })).status, 401);
  assert.equal((await keep.get('/api/me')).books.length, 1);
  const file = app.sql('PRAGMA database_list')[0].file;
  for (const bytes of [readFileSync(file), readFileSync(`${file}-wal`)]) assert.ok(!bytes.includes('Quokka') && !bytes.includes('Zanzibar'));
});

// Counts the speech requests that reach Sarvam.
const spoken = () => fake.requests.filter((r) => r.path === '/text-to-speech/stream').length;
const listenTo = (me, chunk = 0, headers = {}) => me.go('GET', `/api/userbooks/${me.userBook.id}/listen?chunk=${chunk}`, null, headers);
const soon = (ms = 100) => new Promise((done) => setTimeout(done, ms));

// One piece of the test books costs just under Rs 2 to read aloud.
test('requests sent together stay under the daily cap', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '6';
  process.env.TRUST_PROXY = '1';
  const app = await open(t);
  const readers = [];
  for (let i = 0; i < 9; i++) readers.push(await app.reader(at(`10.0.0.${i}`)));
  const held = holdSarvam();
  const all = readers.map((me) => listenTo(me));
  await held.started;
  await soon(300);
  held.release();
  const refused = (await Promise.all(all)).filter((res) => res.status !== 200);
  assert.equal(refused.length, 5);
  for (const res of refused) assert.deepEqual([res.status, res.json.error], [503, 'Voice is busy right now. Try again in a minute.']);
  assert.ok(app.sql('SELECT rupees FROM spend')[0].rupees < 8, 'at most one request over');
});

test('one reader gets a quarter of the daily cap, the others go on', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '6';
  const app = await open(t);
  const [me, other] = [await app.reader(), await app.reader()];
  const held = holdSarvam();
  const first = listenTo(me);
  await held.started;
  assert.equal((await listenTo(me, 1)).status, 503, 'what is on its way counts too');
  assert.equal((await me.get('/api/me')).voiceOff, null, 'busy is not off');
  held.release();
  assert.equal((await first).status, 200);
  await app.restart();
  assert.match((await listenTo(me, 1)).json.error, /your share of voice/);
  assert.match((await me.get('/api/me')).voiceOff, /your share of voice/);
  assert.equal((await other.get('/api/me')).voiceOff, null);
  assert.equal((await listenTo(other)).status, 200);
  app.clock.at += DAY;
  assert.equal((await listenTo(me, 1)).status, 200);
});

test('private windows at one address get half of the daily cap together, and a call that is running can still end', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '6'; // so one piece read aloud is a whole share
  process.env.TRUST_PROXY = '1';
  // The proxy adds the real address at the end. What stands before it is made up by the visitor.
  const app = await open(t);
  const windows = [];
  for (let i = 0; i < 4; i++) windows.push(await app.reader(at(`6.6.6.${i}, 10.0.0.1`)));
  const other = await app.reader(at('10.0.0.2'));
  const { id } = await callNow(windows[2]);
  const held = holdSarvam();
  const both = windows.slice(0, 2).map((me) => listenTo(me));
  await held.started;
  await soon();
  assert.match((await listenTo(windows[2])).json.error, /^Voice is busy/, 'what is on its way counts too');
  held.release();
  for (const res of await Promise.all(both)) assert.equal(res.status, 200);

  const used = 'Your network has used its share of voice for today. Reading still works, and calls are back tomorrow.';
  for (const res of [await listenTo(windows[2]), await windows[3].go('POST', '/api/calls/now', { userBookId: windows[3].userBook.id })]) {
    assert.deepEqual([res.status, res.json.error], [503, used]);
  }
  assert.equal((await windows[3].get('/api/me')).voiceOff, used);
  const goodbye = await windows[2].post(`/api/calls/${id}/turn`, { text: 'bas, phone rakho' });
  assert.ok(goodbye.ended && goodbye.says[0].text);

  assert.equal((await other.get('/api/me')).voiceOff, null);
  assert.equal((await listenTo(other)).status, 200);
  app.clock.at += DAY;
  assert.equal((await windows[3].get('/api/me')).voiceOff, null);
});

test('the address comes from the header that this host writes itself, and one IPv6 home is one address', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '6';
  process.env.TRUST_PROXY = '1';
  for (const [name, header] of [['FLY_APP_NAME', 'fly-client-ip'], ['RENDER', 'cf-connecting-ip'], ['RAILWAY_ENVIRONMENT_NAME', 'x-real-ip'], ['', 'x-forwarded-for']]) {
    if (name) process.env[name] = 'x';
    const app = await open(t);
    delete process.env[name];
    const statuses = [];
    for (const end of ['aaaa::1', 'bbbb::2', 'cccc::3']) {
      const me = await app.reader({ from: { 'x-forwarded-for': `made-up-${end}`, [header]: `2001:db8:1:2:${end}` } });
      statuses.push((await listenTo(me)).status);
    }
    assert.deepEqual(statuses, [200, 200, 503], header);
  }
});

test('a request we gave up on keeps its money held for ten minutes, not for the day', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '1'; // so one reader's share is what one spoken turn may cost
  const app = await open(t);
  const me = await app.reader();
  const { id } = await callNow(me);
  const spent = () => app.sql('SELECT rupees FROM spend')[0].rupees;
  const before = spent();
  const { timeout } = AbortSignal;
  const waits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    waits.push(ms);
    return timeout.call(AbortSignal, 20);
  });
  globalThis.fetch = (url, { signal }) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason)));
  // Books are started whatever the model does, and what was asked in vain is counted too.
  assert.equal((await me.post('/api/books/start', { bookId: 'tiny', chapter: 0, reasonKind: 'other', reasonText: 'mornings' })).suggestion, null);
  waits.length = 0;
  assert.equal((await me.go('POST', `/api/calls/${id}/turn`, Buffer.alloc(3244), { 'content-type': 'audio/wav' })).status, 502);
  assert.deepEqual(waits, [6000], 'nobody waits longer than 6 seconds to be heard');
  t.mock.restoreAll();
  globalThis.fetch = realFetch;
  const now = () => me.go('POST', '/api/calls/now', { userBookId: me.userBook.id });
  await app.until(app.clock.at + 9 * MINUTE);
  assert.match((await now()).json.error, /^Voice is busy/);
  assert.equal((await me.get('/api/me')).voiceOff, null);
  await app.until(app.clock.at + MINUTE);
  assert.equal((await now()).status, 200);
  assert.equal(spent(), before);
});

test('a call picked up while voice is busy rings on, and nobody is blamed when it stops', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '6'; // so one piece read aloud is a whole share
  process.env.TRUST_PROXY = '1';
  const app = await open(t, ist('2026-12-28T20:59'));
  const [me, late] = [await app.reader(at('10.0.0.1')), await app.reader(at('10.0.0.2'))];
  app.clock.at += MINUTE;
  await app.tick();
  const [mine, theirs] = [await ringOf(me), await ringOf(late)];
  const held = holdSarvam();
  const clips = [listenTo(me), listenTo(late)];
  await held.started;
  await soon();
  for (const [reader, { id }] of [[me, mine], [late, theirs]]) {
    const res = await reader.go('POST', `/api/calls/${id}/answer`);
    assert.deepEqual([res.status, res.json.error], [503, 'Voice is busy right now. Try again in a minute.']);
    await reader.post(`/api/calls/${id}/hangup`); // what the call screen does when picking up did not work
    assert.equal((await ringOf(reader)).id, id);
  }
  held.release();
  await Promise.all(clips);
  app.sql('UPDATE users SET spent = 0');
  await me.post(`/api/calls/${mine.id}/answer`);
  app.clock.at += 45_000;
  await app.tick();
  assert.deepEqual(app.sql('SELECT status FROM calls WHERE id = ?', theirs.id), [{ status: 'cancelled' }]);
  assert.equal((await late.get('/api/me')).user.ignoredStreak, 0);
});

test('no ring starts once the cap is reached, but a missed one is still tidied away', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  const late = await app.reader({ sessionTime: '21:05' });
  await app.tick();
  assert.ok(await ringOf(me));
  app.sql("INSERT OR REPLACE INTO spend VALUES ('2026-12-28', 100)");
  await app.until(ist('2026-12-28T21:59'));
  assert.deepEqual(app.sql('SELECT status FROM calls'), [{ status: 'missed' }]);
  assert.equal((await late.get('/api/me')).user.ignoredStreak, 0);
});

test('after "stop", hanging up or "Not now", the usual call does not ring minutes later', async (t) => {
  for (const how of ['stop', 'hangup', 'decline']) {
    const app = await open(t, ist('2026-12-28T20:50'));
    const me = await app.reader();
    if (how === 'decline') {
      app.sql("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt) VALUES ('p', ?, ?, 'promise', 'scheduled', ?)", (await me.get('/api/me')).user.id, me.userBook.id, app.clock.at);
      await app.tick();
      await me.post(`/api/calls/${(await ringOf(me)).id}/decline`);
    } else {
      const { id } = await callNow(me);
      if (how === 'stop') await me.post(`/api/calls/${id}/turn`, { text: 'stop' });
      else await me.post(`/api/calls/${id}/hangup`);
    }
    assert.equal((await me.get('/api/me')).nextCallAt, ist('2026-12-29T21:00'), how);
    await app.until(ist('2026-12-28T21:59'), me);
    assert.equal(await ringOf(me), null, how);
  }
  const app = await open(t, ist('2026-12-28T12:00'));
  const me = await app.reader();
  await me.post(`/api/calls/${(await callNow(me)).id}/hangup`);
  assert.equal((await me.get('/api/me')).nextCallAt, ist('2026-12-28T21:00'), 'a call at noon changes nothing');
});

test('someone in danger who hangs up before the answer still gets the helpline', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { id } = await callNow(me);
  fake.nextTranscripts.push('main marna chahta hoon');
  const held = holdSarvam();
  const turn = me.post(`/api/calls/${id}/turn`, Buffer.alloc(3244), { 'content-type': 'audio/wav' });
  await held.started;
  await me.post(`/api/calls/${id}/hangup`);
  held.release();
  const { ended, helpline, says } = await turn;
  assert.deepEqual([ended, helpline, says], [true, true, []]);
});

test('nobody is rung before they chose a plan', async (t) => {
  const app = await open(t, ist('2026-12-28T20:59'));
  const me = app.browser();
  await me.get('/api/me');
  await me.post('/api/books/start', { bookId: 'tiny', chapter: 0, reasonKind: 'money' });
  await app.until(ist('2026-12-28T21:10'), me);
  assert.deepEqual(app.sql('SELECT status FROM calls'), []);
});

test('a promise is kept after a change of time zone, and a new call time replaces it', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  await app.tick();
  const { id } = await ringOf(me);
  await me.post(`/api/calls/${id}/decline`, { again: 12 * 60 });
  const seven = Date.parse('2026-12-29T07:00:00-05:00');
  assert.equal((await me.patch('/api/me', { tz: 'America/New_York' })).nextCallAt, seven);
  await app.until(seven);
  assert.equal((await ringOf(me))?.kind, 'promise');

  const other = await app.reader();
  app.sql("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt) VALUES ('p', ?, ?, 'promise', 'scheduled', ?)", (await other.get('/api/me')).user.id, other.userBook.id, app.clock.at + 5 * DAY);
  assert.equal((await other.patch('/api/me', { sessionTime: '21:00' })).nextCallAt, app.clock.at + 5 * DAY, 'the same time again is no new wish');
  assert.equal((await other.patch('/api/me', { sessionTime: '20:00' })).nextCallAt, ist('2026-12-29T20:00'));
});

test('"Call me in 30 minutes" tapped just after the ring ran out still counts', async (t) => {
  const app = await open(t, ist('2026-12-28T12:00'));
  const me = await app.reader({ sessionTime: '12:00' });
  await app.tick();
  const { id } = await ringOf(me);
  app.clock.at += 47_000;
  await app.tick();
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 1);
  const { nextCallAt } = await me.post(`/api/calls/${id}/decline`, { again: 30 });
  assert.equal(nextCallAt, app.clock.at + 30 * MINUTE);
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 0);
});

test('a missed ring at ten at night is tidied away on the phone too', async (t) => {
  const app = await open(t, ist('2026-12-28T22:00'));
  const me = await app.reader({ sessionTime: '22:00' });
  let pushes = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
    pushes++;
    return new Response(null, { status: 201 });
  };
  await me.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  await app.tick();
  app.clock.at += 60_000;
  await app.tick();
  assert.equal(pushes, 2);
  app.clock.at = ist('2026-12-29T22:00');
  await app.tick();
  assert.equal(pushes, 3);
  app.clock.at += 4 * 60 * MINUTE; // the server slept through it
  await app.tick();
  assert.equal(pushes, 3, 'nothing at two in the morning');
});

test('an answer that got lost is sent again, and her own voice is not taken for the reader', async (t) => {
  const app = await open(t);
  const me = await app.reader({ chapter: 1 });
  const { id, says } = await callNow(me);
  const first = await me.post(`/api/calls/${id}/turn?n=1`, { text: 'haan' });
  assert.deepEqual(await me.post(`/api/calls/${id}/turn?n=1`, { text: 'haan' }), first);
  assert.notDeepEqual(await me.post(`/api/calls/${id}/turn?n=2`, { text: 'I liked the part about waking early' }), first);
  const last = JSON.parse(app.sql('SELECT says FROM calls WHERE id = ?', id)[0].says).at(-1).text;
  fake.nextTranscripts.push(last, `${last} stop`, 'haan padho');
  const wav = Buffer.alloc(3244);
  const echo = await me.post(`/api/calls/${id}/turn?n=3`, wav, { 'content-type': 'audio/wav' });
  assert.deepEqual([echo.resume, echo.says, echo.heard], [true, [], ''], last);
  assert.equal((await me.post(`/api/calls/${id}/turn?n=4`, wav, { 'content-type': 'audio/wav' })).resume, false, 'their "stop" over her voice still counts');
  const sent = fake.requests.filter((r) => r.path === '/speech-to-text').at(-1).body;
  assert.equal(sent.language_code, 'hi-IN');
  const sentTerms = JSON.parse(sent.keyterms ?? '[]');
  assert.ok(!sentTerms.includes('stop') && !sentTerms.includes('बस करो') && !sentTerms.includes('रुको'), 'stop phrases must not bias STT keyterms');
});

test('what they say on top of her voice is heard, and a yes that repeats her question counts', async (t) => {
  const app = await open(t);
  const wav = Buffer.alloc(3244);
  const HER = 'He did not want to go to the end of the road that night, but the light in the window made him think of home and he walked on.';
  const over = async (her, heard) => {
    const me = await app.reader({ chapter: 1 });
    const { id } = await callNow(me);
    app.sql('UPDATE calls SET says = ? WHERE id = ?', JSON.stringify([{ n: 0, text: her, voice: 'book', chunk: null }]), id);
    fake.nextTranscripts.push(heard);
    return me.post(`/api/calls/${id}/turn?n=1`, wav, { 'content-type': 'audio/wav' });
  };
  assert.equal((await over(HER, HER)).resume, true, 'only her own voice');
  for (const cry of ['I do not want to live', 'I want to die']) {
    const turn = await over(HER, HER.replace('but the light', `${cry} but the light`));
    assert.deepEqual([turn.helpline, turn.ended], [true, true], cry);
  }
  assert.equal((await over(HER, HER.replace('but the light', 'do not call me again but the light'))).ended, true);
  assert.equal((await over('तो कल सुबह नौ बजे call करूँ? हाँ या ना।', 'हाँ कल सुबह नौ बजे call करो')).heard.includes('हाँ'), true);
});

test('a goodbye with the helpline that got lost is sent again', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { id } = await callNow(me);
  const first = await me.post(`/api/calls/${id}/turn?n=7`, { text: 'main marna chahta hoon' });
  assert.deepEqual([first.ended, first.helpline], [true, true]);
  assert.deepEqual(await me.post(`/api/calls/${id}/turn?n=7`, { text: 'main marna chahta hoon' }), { ...first, heard: null });
  assert.ok(!app.sql('SELECT turn FROM calls WHERE id = ?', id)[0].turn.includes('marna'), 'their words are not kept');
});

test('hanging up while the last words are still on their way does not lose a cry for help', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const send = async (said) => {
    const { id } = await callNow(me);
    fake.nextTranscripts.push(said);
    const { hostname, port } = new URL(app.server.url);
    const answer = new Promise((done, fail) => {
      const req = request({ hostname, port, method: 'POST', path: `/api/calls/${id}/turn?n=1`, headers: { cookie: me.cookie, 'x-adhoori': '1', 'content-type': 'audio/wav', 'content-length': 3244 } }, async (res) => done(JSON.parse(Buffer.concat(await res.toArray()))));
      req.on('error', fail);
      req.write(Buffer.alloc(1000));
      setTimeout(async () => {
        await me.post(`/api/calls/${id}/hangup`);
        req.end(Buffer.alloc(2244));
      }, 100);
    });
    return answer;
  };
  assert.equal((await send('main marna chahta hoon')).helpline, true);
  assert.equal((await send('theek hai')).helpline, false);
});

test('"Call me in 30 minutes" after the third missed ring brings the plan back', async (t) => {
  for (const plan of ['sure', 'plus']) {
    const app = await open(t, ist('2026-12-28T12:00'));
    const me = await app.reader({ plan, sessionTime: '12:00' });
    app.sql('UPDATE users SET ignoredStreak = 2');
    await app.tick();
    const { id } = await ringOf(me);
    app.clock.at += 47_000;
    await app.tick();
    assert.notEqual((await me.get('/api/me')).user.plan, plan);
    assert.equal((await me.post(`/api/calls/${id}/decline`, { again: 30 })).nextCallAt, app.clock.at + 30 * MINUTE);
    const now = await me.get('/api/me');
    assert.deepEqual([now.user.plan, now.dropNotice], [plan, null]);
  }
});

test('a promise moves one night, not two, for a reader who flew west after the last call of the day', async (t) => {
  const app = await open(t, ist('2026-12-28T21:46'));
  const me = await app.reader({ sessionTime: '21:00' });
  const { id } = await callNow(me);
  await me.post(`/api/calls/${id}/hangup`);
  const book = me.userBook.id;
  const [user] = app.sql('SELECT id FROM users');
  app.sql("UPDATE calls SET kind = 'session'");
  app.sql("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, rungAt, endedAt) VALUES ('b', ?, ?, 'reminder', 'missed', ?, ?, ?)", user.id, book, app.clock.at, app.clock.at, app.clock.at);
  app.sql("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt) VALUES ('c', ?, ?, 'promised', 'scheduled', ?)", user.id, book, ist('2026-12-29T09:46'));
  await me.patch('/api/me', { tz: 'America/New_York' });
  assert.equal((await me.get('/api/me')).nextCallAt, Date.parse('2026-12-29T07:00-05:00'));
});

test('a missed ring is pushed once more, so that the old notification goes', async (t) => {
  const app = await open(t, ist('2026-12-28T21:00'));
  const me = await app.reader();
  let pushes = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
    pushes++;
    return new Response(null, { status: 201 });
  };
  await me.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  await app.tick();
  assert.equal(pushes, 1);
  app.clock.at += 45_000;
  await app.tick();
  assert.equal(await ringOf(me), null);
  assert.equal(pushes, 2);
  assert.equal((await me.get('/api/me')).user.ignoredStreak, 1, 'no page was open, but the notification rang');
  await app.until(ist('2026-12-28T21:30'));
  assert.equal(pushes, 2);
});

test('when the calls of the day are used up, the caller says so and offers tomorrow', async (t) => {
  const app = await open(t, ist('2026-12-28T08:59'));
  const me = await app.reader({ sessionTime: '09:00' });
  await app.until(ist('2026-12-28T09:46'));
  const { id, kind } = await ringOf(me);
  assert.equal(kind, 'reminder');
  await me.post(`/api/calls/${id}/answer`);
  const turn = await me.post(`/api/calls/${id}/turn`, { text: 'I am busy, call me in 30 minutes' });
  assert.equal(turn.ended, false, 'nothing is promised yet');
  const tomorrow = await me.post(`/api/calls/${id}/turn`, { text: 'haan' });
  assert.deepEqual([tomorrow.ended, tomorrow.next], [true, ist('2026-12-29T10:16')]);
});

test('finishing one book hands the calls to the other half-read one', async (t) => {
  const app = await open(t, ist('2026-12-28T20:00'));
  const me = await app.reader();
  const tiny = me.userBook.id;
  const { userBook: tale } = await me.post('/api/books/start', { bookId: 'tale', chapter: 1, reasonKind: 'story', reasonText: '' });
  const { id } = await callNow(Object.assign(me, { userBook: tale }));
  await me.post(`/api/userbooks/${tale.id}/finish`, { to: { chapter: 1, para: 10 }, seconds: 1 });
  const home = await me.get('/api/me');
  assert.equal(home.user.activeUserBookId, tiny);
  assert.equal(home.nextCallAt, ist('2026-12-29T21:00'));
  // Still on the call about the finished book: the promise is for the one that is open.
  await me.post(`/api/calls/${id}/turn`, { text: 'kal 9 baje call karna, bye' });
  assert.deepEqual(app.sql("SELECT userBookId FROM calls WHERE status = 'scheduled'"), [{ userBookId: tiny }]);
});

test('deleted notes and the words of ended calls leave the files too', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { note } = await me.post(`/api/userbooks/${me.userBook.id}/note`, { kind: 'life', text: 'Quokka secret' });
  const { id } = await callNow(me);
  await me.post(`/api/calls/${id}/turn`, { text: 'Zanzibar' });
  await me.post(`/api/calls/${id}/hangup`);
  await me.del(`/api/memory/${note.id}`);
  await app.tick();
  const file = app.sql('PRAGMA database_list')[0].file;
  for (const bytes of [readFileSync(file), readFileSync(`${file}-wal`)]) assert.ok(!bytes.includes('Quokka') && !bytes.includes('Zanzibar'));
});

const bookFile = (name, body) => {
  const form = new FormData();
  form.append('file', new File([body], name));
  return form;
};
const GOOD = paras('Upload').join('\n\n');

test('only chapters near the reader are improved, so one long file does not hold up the others', async (t) => {
  const app = await open(t);
  const [me, other] = [await app.reader(), await app.reader()];
  const upload = async (reader, name, chapters, chapterNo) => {
    const text = Array.from({ length: chapters }, (_, i) => `Chapter ${i + 1}\n\n${name} ${i + 1} has a few words of its own.`).join('\n\n');
    const { bookId } = await reader.post('/api/books/upload', bookFile(`${name}.txt`, text));
    return (await reader.post('/api/books/start', { bookId, chapter: chapterNo, reasonKind: 'other', reasonText: '' })).userBook;
  };
  const left = (id) => JSON.parse(app.sql('SELECT b.todo FROM books b JOIN userBooks ub ON ub.bookId = b.id WHERE ub.id = ?', id)[0].todo).length;
  const quiet = async () => {
    for (let seen = -1; seen !== fake.requests.length; await soon(200)) seen = fake.requests.length;
  };
  const long = await upload(me, 'Long', 100, 0);
  const short = await upload(other, 'Short', 20, 0);
  await quiet();
  assert.deepEqual([left(long.id), left(short.id)], [79, 0]);
  await me.patch(`/api/userbooks/${long.id}`, { chapter: 50 });
  await app.tick();
  await quiet();
  assert.equal(left(long.id), 100 - 21 - 41);
});

// Announces a body of `length` bytes, sends only the first part and then goes silent, like a phone that loses its network.
function startSending(app, me, path, type, part, length) {
  const { hostname, port } = new URL(app.server.url);
  const req = request({ hostname, port, path, method: 'POST', headers: { cookie: me.cookie, 'x-adhoori': '1', 'content-type': type, ...(length && { 'content-length': length }) } });
  req.on('error', () => {}).write(part);
  return req;
}
const FORM = 'multipart/form-data; boundary=x';
const MB = 1024 * 1024;

test('a request that goes silent lets its reader try again after 20 seconds, a slow one may finish', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] }); // before the server starts, or closing it could not stop its own timer
  const app = await open(t);
  const readers = [];
  for (let i = 0; i < 7; i++) readers.push(await app.reader());
  const [me, slow] = readers;
  const { id } = await callNow(me);
  const speak = () => me.go('POST', `/api/calls/${id}/turn`, Buffer.alloc(3244), { 'content-type': 'audio/wav' });
  startSending(app, me, `/api/calls/${id}/turn`, 'audio/wav', Buffer.alloc(1024), 1 * MB);
  for (const reader of readers.slice(2, 6)) startSending(app, reader, '/api/books/upload', FORM, Buffer.alloc(1024), 1 * MB);
  const body = Buffer.from(`--x\r\ncontent-disposition: form-data; name="file"; filename="good.txt"\r\n\r\n${GOOD.repeat(20)}\r\n--x--\r\n`);
  const slowly = startSending(app, slow, '/api/books/upload', FORM, body.subarray(0, 40_000), body.length);
  const answered = new Promise((done) => slowly.on('response', (res) => done(res.resume().statusCode)));
  await soon();
  assert.equal((await speak()).status, 429);
  assert.equal((await readers[6].go('POST', '/api/books/upload', bookFile('good.txt', GOOD))).status, 429);
  t.mock.timers.tick(20_000);
  await soon();
  assert.equal((await speak()).status, 200);
  await readers[6].post('/api/books/upload', bookFile('good.txt', GOOD));
  slowly.end(body.subarray(40_000));
  assert.equal(await answered, 200);
});

test('nobody keeps the others out by dripping a big upload or by not saying how long a clip is', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const app = await open(t);
  const readers = [];
  for (let i = 0; i < 4; i++) readers.push(await app.reader());
  const [me, dripping, ...silent] = readers;
  const upload = startSending(app, dripping, '/api/books/upload', FORM, Buffer.alloc(40_000), 24 * MB);
  const gone = new Promise((done) => upload.on('close', done));
  for (const reader of silent) {
    const { id } = await callNow(reader);
    startSending(app, reader, `/api/calls/${id}/turn`, 'audio/wav', Buffer.alloc(1024));
  }
  const { id } = await callNow(me);
  await soon();
  assert.equal((await me.go('POST', `/api/calls/${id}/turn`, Buffer.alloc(3244), { 'content-type': 'audio/wav' })).status, 200);
  t.mock.timers.tick(20_000);
  await gone; // 40 KB in 20 seconds is fine for a small file and hopeless for 24 MB
});

test('an upload cut into thousands of tiny parts is refused before they use up the memory', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const tiny = '--x\r\ncontent-disposition: form-data; name="file"; filename="a"\r\n\r\n1\r\n';
  for (const type of [FORM, 'multipart/form-data; boundary="x"', 'multipart/form-data; a=b; boundary=x']) {
    const { status, json } = await me.go('POST', '/api/books/upload', Buffer.from(`${tiny.repeat(1000)}--x--`), { 'content-type': type });
    assert.deepEqual([status, json.error], [400, 'That upload arrived damaged. Try again.'], type);
  }
});

test('uploads: no more than 30 MB in the memory of the server, and small ones still get in', async (t) => {
  const app = await open(t);
  const [one, two, three] = [await app.reader(), await app.reader(), await app.reader()];
  const big = startSending(app, one, '/api/books/upload', FORM, Buffer.alloc(1024), 20 * MB);
  await soon();
  assert.equal((await two.go('POST', '/api/books/upload', bookFile('scan.pdf', Buffer.alloc(11 * MB)))).status, 429);
  await three.post('/api/books/upload', bookFile('good.txt', GOOD));
  big.destroy();
  await soon();
  assert.equal((await two.go('POST', '/api/books/upload', bookFile('scan.pdf', Buffer.alloc(11 * MB)))).status, 413, 'a file of zeros is no PDF');
});

test('uploads: one at a time for a reader, five for the server', async (t) => {
  const app = await open(t);
  const readers = [];
  for (let i = 0; i < 6; i++) readers.push(await app.reader());
  const unfinished = readers.slice(0, 5).map((me) => startSending(app, me, '/api/books/upload', FORM, Buffer.alloc(1024), 1 * MB));
  await soon(300);
  for (const me of [readers[0], readers[5]]) {
    const res = await me.go('POST', '/api/books/upload', bookFile('good.txt', GOOD));
    assert.deepEqual([res.status, res.json.error], [429, 'Another book is being added right now. Try again in a minute.']);
  }
  for (const req of unfinished) req.destroy();
  await soon(300);
  for (const me of [readers[0], readers[5]]) await me.post('/api/books/upload', bookFile('good.txt', GOOD));
});

test('uploads: thirty books a day from one address', async (t) => {
  process.env.TRUST_PROXY = '1';
  const app = await open(t);
  const upload = (me, name = 'good.txt', body = GOOD) => me.go('POST', '/api/books/upload', bookFile(name, body));
  const first = await app.reader(at('10.0.0.1'));
  assert.equal((await upload(first, 'book.epub', 'PK\x03\x04mimetypeapplication/epub+zip')).status, 400, 'this one does not count');
  for (let i = 0; i < 6; i++) {
    const me = i ? await app.reader(at('10.0.0.1')) : first;
    for (let k = 0; k < 5; k++) assert.equal((await upload(me)).status, 200);
  }
  const late = await app.reader(at('10.0.0.1'));
  for (let i = 0; i < 6; i++) {
    const { status, json } = await upload(late);
    assert.deepEqual([status, json.error], [429, 'Your network has added a lot of books today. Try again tomorrow.'], 'and it uses up none of their own five');
  }
  assert.equal((await upload(await app.reader(at('10.0.0.2')))).status, 200);
});

test('uploads: a file we cannot read does not use up a book, a paid one does, and the size message helps', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const upload = (name, body) => me.go('POST', '/api/books/upload', bookFile(name, body));
  const big = await upload('scan.pdf', Buffer.alloc(26 * 1024 * 1024));
  assert.equal(big.status, 413);
  assert.match(big.json.error, /20 pages at a time/);
  for (let i = 0; i < 5; i++) assert.equal((await upload('book.epub', 'PK\x03\x04mimetypeapplication/epub+zip')).status, 400);
  globalThis.fetch = async () => new Response('{}', { status: 500 });
  const photo = Buffer.from('\xff\xd8\xff\xe0 photo', 'latin1');
  assert.equal((await upload('page.jpg', photo)).status, 400, 'failed before anything was charged');
  globalThis.fetch = async (url, init) => (String(url).includes('/results') ? new Response('{}', { status: 404 }) : realFetch(url, init));
  const { missing } = await me.post('/api/books/upload', bookFile('good.txt', GOOD));
  assert.deepEqual(missing, []);
  for (let i = 0; i < 3; i++) await me.post('/api/books/upload', bookFile('good.txt', GOOD));
  assert.equal((await upload('page.jpg', photo)).status, 400, 'failed after it was charged');
  assert.match((await upload('good.txt', GOOD)).json.error, /5 books a day/);
  for (let i = 0; i < 2; i++) await upload('good.txt', GOOD);
  assert.match((await upload('good.txt', GOOD)).json.error, /a lot of tries/);
});

test('a file of endless tiny pieces is refused, and counts as a book because it was slow to read', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const upload = (text) => me.go('POST', '/api/books/upload', bookFile('book.txt', text));
  for (const text of ['a.\n\n'.repeat(100_001), 'Chapter 1\n\na.\n\n'.repeat(3001)]) assert.match((await upload(text)).json.error, /too many tiny pieces/);
  for (const text of ['Chapter 1\n\na.\n\n'.repeat(3000), GOOD, GOOD]) assert.equal((await upload(text)).status, 200);
  assert.match((await upload(GOOD)).json.error, /5 books a day/);
});

test('a big photo from an iPhone gets the sentence that helps, not the one about text files', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const heic = Buffer.alloc(6 * MB);
  heic.write('\0\0\0\x18ftypheic', 'latin1');
  const { status, json } = await me.go('POST', '/api/books/upload', bookFile('IMG_1.HEIC', heic));
  assert.equal(status, 400);
  assert.match(json.error, /HEIC.*Most Compatible/);
});

test('a short PDF holds the price of its own pages, so its reader can still take a call', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '40'; // one share is Rs 10, the price of 20 pages
  const app = await open(t);
  const me = await app.reader();
  const doc = await PDFDocument.create();
  for (let i = 0; i < 2; i++) doc.addPage([300, 300]);
  const held = holdSarvam();
  const upload = me.go('POST', '/api/books/upload', bookFile('short.pdf', await doc.save()));
  await held.started;
  await me.post('/api/calls/now', { userBookId: me.userBook.id });
  held.release();
  assert.equal((await upload).status, 200);
});

test('a tick does not wait for another program that is reading the database', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  const { file } = app.sql('PRAGMA database_list')[0];
  const other = new DatabaseSync(file);
  other.exec('BEGIN');
  other.prepare('SELECT * FROM users').all();
  await me.post(`/api/userbooks/${me.userBook.id}/note`, { kind: 'life', text: 'Quokka secret' });
  const started = performance.now();
  await app.tick();
  assert.ok(performance.now() - started < 1500);
  assert.ok(readFileSync(`${file}-wal`).length);
  other.close();
  await app.tick();
  assert.equal(readFileSync(`${file}-wal`).length, 0, 'the next tick empties it');
});

test('a clip is paid for once in a minute, however many others are asked for', async (t) => {
  process.env.DAILY_SPEND_CAP_INR = '100000';
  const app = await open(t);
  const readers = [];
  for (let i = 0; i < 26; i++) readers.push(await app.reader());
  for (const me of readers) for (const chunk of [0, 1]) await listenTo(me, chunk, { range: 'bytes=0-1' });
  assert.equal(spoken(), 52);
  await listenTo(readers[0], 0, { range: 'bytes=2-' });
  assert.equal(spoken(), 52);
});

test('an upload that holds only some of its pages says so everywhere', async (t) => {
  const app = await open(t);
  const me = await app.reader({ chapter: 2 });
  app.sql(`UPDATE books SET ownerId = (SELECT id FROM users), data = json_set(data, '$.partial', json('{"nextPage":21}')) WHERE id = 'tiny'`);
  rmSync(join(root, 'tiny.json'));
  t.after(() => writeFileSync(join(root, 'tiny.json'), JSON.stringify(BOOKS[0])));
  await app.restart();
  const partial = { nextPage: 21 };
  const ub = `/api/userbooks/${me.userBook.id}`;
  assert.deepEqual((await me.get('/api/me')).books[0].partial, partial);
  assert.deepEqual((await me.post(`${ub}/finish`, { to: { chapter: 2, para: 10 }, seconds: 1 })).partial, partial);
  assert.deepEqual(await me.get(`${ub}/bit`), { finished: true, partial });
});

test('an iPhone gets its audio in pieces, and each clip is paid for once', async (t) => {
  const app = await open(t);
  const [me, other] = [await app.reader(), await app.reader()];
  const first = await listenTo(me, 0, { range: 'bytes=0-1' });
  const [, total] = first.headers.get('content-range').match(/^bytes 0-1\/(\d+)$/);
  assert.deepEqual([first.status, first.bytes.length, first.headers.get('accept-ranges')], [206, 2, 'bytes']);
  const spent = app.sql('SELECT rupees FROM spend')[0].rupees;
  const rest = await listenTo(me, 0, { range: `bytes=2-${total - 1}` });
  assert.deepEqual([rest.status, rest.headers.get('content-range'), rest.bytes.length], [206, `bytes 2-${total - 1}/${total}`, total - 2]);
  assert.equal((await listenTo(me, 0, { range: 'bytes=-5' })).bytes.length, 5);
  assert.equal((await listenTo(me, 0, { range: `bytes=${total}-` })).status, 416);
  const whole = await listenTo(me);
  assert.equal(whole.status, 200);
  assert.ok(whole.bytes.equals(Buffer.concat([first.bytes, rest.bytes])));
  assert.equal(spoken(), 1);
  assert.equal(app.sql('SELECT rupees FROM spend')[0].rupees, spent);
  await listenTo(other, 0, { range: 'bytes=0-1' });
  assert.equal(spoken(), 2, 'never a clip made for someone else');
  app.clock.at += MINUTE;
  await listenTo(me, 0, { range: 'bytes=0-1' });
  assert.equal(spoken(), 3, 'kept for a minute only');

  const { id } = await callNow(me);
  assert.equal((await me.go('GET', `/api/calls/${id}/audio/0`, null, { range: 'bytes=0-1' })).status, 206);
});

test('audio is sent on while it arrives, and a piece asked for after hanging up is not paid for again', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  let finish;
  let asked = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/text-to-speech/stream')) return realFetch(url, init);
    asked++;
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(Buffer.from('first '));
        finish = () => { stream.enqueue(Buffer.from('second')); stream.close(); };
      },
    }));
  };
  const url = `${app.server.url}/api/userbooks/${me.userBook.id}/listen?chunk=0`;
  const res = await realFetch(url, { headers: { cookie: me.cookie, range: 'bytes=0-' } });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), 'first ');
  await reader.cancel();
  const piece = listenTo(me, 0, { range: 'bytes=6-' });
  await soon(300);
  finish();
  assert.equal((await piece).bytes.toString(), 'second');
  assert.equal(asked, 1);
});

test('a clip that stops halfway is dropped after ten seconds, and the next try gets a new one', { timeout: 20_000 }, async (t) => {
  const app = await open(t);
  const me = await app.reader();
  let asked = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/text-to-speech/stream') || ++asked > 1) return realFetch(url, init);
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(Buffer.from('first half'));
        init.signal.addEventListener('abort', () => stream.error(init.signal.reason));
      },
    }));
  };
  const realTimeout = setTimeout;
  t.mock.method(globalThis, 'setTimeout', (work, ms) => realTimeout(work, ms === 10_000 ? 500 : ms)); // ten seconds pass in a moment
  const first = listenTo(me).catch((err) => err);
  await soon();
  const [whole, piece] = await Promise.all([first, listenTo(me, 0, { range: 'bytes=0-1' })]);
  assert.ok(whole instanceof Error, 'the connection is closed, so the player knows that the clip is broken');
  assert.deepEqual([piece.status, asked], [502, 1]);
  assert.equal((await listenTo(me)).status, 200);
  assert.equal(asked, 2);
});

test('the list of many long books does not read their text again each time', async (t) => {
  const db = openDb(mkdtempSync(join(root, 'db-')));
  t.after(() => db.close());
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']; // as many pieces as a book may have, and more text than stays in memory
  for (const id of ids) db.saveBook({ id, title: id, chapters: [{ title: 'One', image: null, hook: 'h', paras: Array(100_000).fill('word '.repeat(10)) }] }, { at: 1 });
  const list = () => ids.map((id) => [db.cover(id).title, progress(db.cover(id), { chapter: 0, para: 99_999 }).wordsLeft]);
  const first = list();
  assert.deepEqual(first, ids.map((id) => [id, 10]));
  assert.deepEqual(db.cover('a').chapters, [{ title: 'One', image: null }]);
  const parsed = t.mock.method(JSON, 'parse').mock;
  assert.deepEqual(list(), first);
  assert.equal(parsed.callCount(), 0);
  db.saveBook({ ...db.book('a'), title: 'new' }, { at: 1 });
  assert.equal(db.cover('a').title, 'new');
});

test('a reason typed in English letters is made ready for the voice, in the background', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  // Stands in for Prism, which is asked if a reason is Hindi. `broken` is a part of the address that fails.
  let broken = null;
  let gate = null;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    sent.push(pathname);
    await gate;
    if (pathname === broken) return new Response('{}', { status: 500 });
    if (pathname !== '/v2/systemone') return realFetch(url, init);
    const { state, questions } = JSON.parse(init.body);
    assert.deepEqual(Object.keys(questions), ['hindi']);
    return Response.json({ answers: { hindi: { type: 'noul', noul: /dost ne|di thi/.test(state.reader_reason) ? 0.9 : 0.2 } } });
  };
  const start = (reasonText) => me.post('/api/books/start', { bookId: 'tale', chapter: 0, reasonKind: 'other', reasonText });
  const tale = async () => (await me.get('/api/me')).books.find((b) => b.bookId === 'tale');
  const spokenFor = async (reasonText) => {
    sent.length = 0;
    await start(reasonText);
    await soon();
    return (await tale()).reasonSpoken;
  };

  let open_;
  gate = new Promise((done) => { open_ = done; });
  assert.equal((await start('dost ne bola')).userBook.reasonSpoken, null, 'nobody waited for it');
  open_();
  await soon();
  assert.match((await tale()).reasonSpoken, /^[\u0900-\u097f ]+$/);
  assert.match(await spokenFor('mummy ne di thi'), /^[\u0900-\u097f ]+$/);
  assert.equal(await spokenFor('to hone my writing skills'), 'to hone my writing skills');
  assert.deepEqual(sent, ['/v2/systemone']);

  for (broken of ['/v2/systemone', '/transliterate']) assert.equal(await spokenFor('dost ne bola'), null, broken);
  broken = null;
  assert.equal(await spokenFor('दोस्त ने बोला, best book'), null);
  assert.deepEqual(sent, [], 'only for reasons in Latin letters');

  // Deleted while Sarvam was still busy with it.
  gate = new Promise((done) => { open_ = done; });
  await start('dost ne bola');
  const { notes } = await me.get('/api/memory');
  await me.del(`/api/memory/${notes.find((n) => n.kind === 'reason' && n.bookTitle === 'A Tale').id}`);
  open_();
  await soon();
  assert.deepEqual([(await tale()).reasonText, (await tale()).reasonSpoken], ['', null]);

  await me.patch('/api/me', { lang: 'ta-IN' });
  assert.equal(await spokenFor('dost ne bola'), null);
  assert.deepEqual(sent, [], 'only for the Hindi voices');
});

test('a database made before the newer columns keeps working', async (t) => {
  const app = await open(t);
  const me = await app.reader();
  await app.server.close();
  for (const column of ['userBooks DROP COLUMN reasonSpoken', 'users DROP COLUMN spent', 'users DROP COLUMN spentOn']) app.sql(`ALTER TABLE ${column}`);
  app.server = { close() {} };
  await app.restart();
  assert.equal((await me.get('/api/me')).books[0].reasonSpoken, null);
  assert.equal((await listenTo(me)).status, 200);
});

// Last, because Sarvam counts as refused for a minute after it said no, also for the tests that follow.
test('when Sarvam refuses the key or the credit is used up, no call rings until a request has worked again', async (t) => {
  const app = await open(t, ist('2026-12-28T20:50'));
  const me = await app.reader();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const pass = (ms) => {
    app.clock.at += ms;
    t.mock.timers.tick(ms);
  };
  let asked = 0;
  globalThis.fetch = async () => {
    asked++;
    return new Response('{}', { status: 402 });
  };
  const off = 'Voice is switched off right now. Reading still works.';
  assert.equal((await listenTo(me)).status, 502);
  for (const res of [await listenTo(me), await me.go('POST', '/api/calls/now', { userBookId: me.userBook.id })]) {
    assert.deepEqual([res.status, res.json.error], [503, off]);
  }
  // The refusal is ten minutes old when the call is due.
  pass(10 * MINUTE);
  assert.equal((await me.get('/api/me')).voiceOff, off);
  assert.equal(asked, 1);
  for (const seconds of [0, 15, 15, 15]) {
    pass(seconds * 1000);
    await app.tick();
  }
  assert.equal(asked, 2, 'one tiny question a minute');
  globalThis.fetch = async () => {
    asked++;
    return new Response('{}', { status: 500 });
  };
  for (const seconds of [60, 15, 15]) {
    pass(seconds * 1000);
    await app.tick();
  }
  assert.equal(asked, 3, 'also when it is not a refusal');
  assert.equal(await ringOf(me), null);

  globalThis.fetch = realFetch;
  assert.equal((await me.get('/api/me')).voiceOff, off);
  pass(MINUTE);
  await app.tick();
  assert.equal((await ringOf(me)).kind, 'session');
  assert.equal((await me.get('/api/me')).voiceOff, null);

  // With no call due, nobody would find out that voice is back: the screens hide every button that asks for it.
  await me.patch('/api/me', { plan: 'read' });
  globalThis.fetch = async () => new Response('{}', { status: 402 });
  assert.equal((await listenTo(me)).status, 502);
  globalThis.fetch = realFetch;
  pass(MINUTE - 1000);
  await app.tick();
  assert.equal((await me.get('/api/me')).voiceOff, off);
  pass(MINUTE);
  await app.tick();
  assert.equal((await me.get('/api/me')).voiceOff, null);
});
