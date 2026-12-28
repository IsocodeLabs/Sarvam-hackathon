import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { BIT_WORDS, adaptBitWords, chunkForSpeech, countWords, nextBit, progress } from './books.js';
import { harmIn, startCall, takeTurn } from './call.js';
import { openDb, userBookOut, userOut } from './db.js';
import { enrichChapter, fallbackEnrichment, pickChapter } from './enrich.js';
import { CALL_WINDOW, PLANS, localParts, toUtc } from './planner.js';
import { isPushEndpoint, publicKey, pushRing } from './push.js';
import * as sarvam from './sarvam.js';
import { callsFrom, endCall, nextCallAt, promiseCall, resumeRings, stopCalling, tick } from './scheduler.js';
import { UploadError, importUpload, sniff } from './upload.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const DEMO_BOOKS = fileURLToPath(new URL('../content/books/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; "
    + "img-src 'self'; media-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'permissions-policy': 'microphone=(self)',
  'referrer-policy': 'same-origin',
};
const KB = 1024;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NO_KEY = 'Voice needs a Sarvam key. Add SARVAM_API_KEY to .env and restart.';
const REASONS = ['money', 'health', 'relationships', 'story', 'other'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const notFound = () => new HttpError(404, 'We could not find that. Reload the page and try again.');
const need = (ok, message) => {
  if (!ok) throw new HttpError(400, message);
};
const isIndex = (n, end) => Number.isInteger(n) && n >= 0 && n < end;
const cleanText = (value, max, message) => {
  need(typeof value === 'string' && value.trim().length <= max, message);
  return value.trim();
};
// Words of self-harm are answered here too, and not kept to be brought up on the next call.
const kindWords = (text) => need(harmIn(text) !== 'sure', 'You matter more than any book. Please call Tele-MANAS now on 14416. It is free, day and night.');
const isAhead = (a, b) => a.chapter > b.chapter || (a.chapter === b.chapter && a.para > b.para);
const inLatinLetters = (text) => /\p{Script=Latin}/u.test(text) && !/(?!\p{Script=Latin})\p{L}/u.test(text);

async function readBody(req, limit, message = `That is too big. The limit is ${limit >= 1024 * KB ? `${limit / 1024 / KB} MB` : `${limit / KB} KB`}.`) {
  const tooBig = new HttpError(413, message);
  if (Number(req.headers['content-length']) > limit) throw tooBig;
  const parts = [];
  let size = 0;
  let before = 0;
  // A phone that loses its network just goes silent, and its reader could send nothing else until this request is gone.
  // The floor grows with the size they announce, so that nobody holds a place by dripping: every upload is done within 15 minutes.
  const floor = Math.max(32 * KB, (Number(req.headers['content-length']) || 0) / 45);
  const watch = setInterval(() => {
    if (size - before < floor) req.destroy();
    before = size;
  }, 20_000);
  try {
    // Leaving the loop must not destroy the socket, or the reader never sees the 413 answer.
    for await (const part of req.iterator({ destroyOnReturn: false })) {
      size += part.length;
      if (size > limit) throw tooBig;
      parts.push(part);
    }
  } finally {
    clearInterval(watch);
  }
  return Buffer.concat(parts);
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send this as application/json.');
  const text = (await readBody(req, 16 * KB)).toString();
  let body = {};
  try {
    if (text) body = JSON.parse(text);
  } catch {
    body = null;
  }
  need(body && typeof body === 'object' && !Array.isArray(body), 'That request was not valid JSON.');
  return body;
}

export async function start({ port = 3000, dataDir = './data', now = Date.now, booksDir = DEMO_BOOKS } = {}) {
  const spendCap = Number(process.env.DAILY_SPEND_CAP_INR || 100);
  if (!(spendCap >= 0)) throw new Error('DAILY_SPEND_CAP_INR must be a number of rupees');
  const trustProxy = process.env.TRUST_PROXY === '1';
  const db = openDb(dataDir);
  let closed = false;

  for (const file of existsSync(booksDir) ? readdirSync(booksDir).filter((f) => f.endsWith('.json')) : []) {
    try {
      const book = JSON.parse(readFileSync(join(booksDir, file), 'utf8'));
      if (!book.id || !book.chapters?.length) throw new Error('no id or chapters');
      db.saveBook(book, { at: now() });
    } catch (err) {
      console.error(`demo book ${file} was skipped: ${err.message}`);
    }
  }
  const pushKey = publicKey(db);

  // --- limits and money ---

  // shortcut: counted in memory, so a restart resets them; move to the database when there is more than one server.
  const hits = new Map();
  function allow(key, max, windowMs) {
    const recent = (hits.get(key) ?? []).filter((at) => at > now() - windowMs);
    if (recent.length >= max) return false;
    hits.set(key, [...recent, now()]);
    return true;
  }
  function slowDown(user) {
    if (!allow(`paid:${user.id}`, 60, MINUTE)) throw new HttpError(429, 'That was a lot at once. Wait a minute and try again.');
  }
  // A body sits in memory several times over until it is dealt with. So each reader sends one at a time, and the server takes only
  // `max` together, and no more than 30 MB in all: with that it fits a host with 512 MB.
  function door(max, limit, message) {
    const inside = new Map(); // reader -> bytes
    return async (user, req, work) => {
      const size = Math.min(Number(req.headers['content-length']) || limit, limit);
      const full = inside.size >= max || (inside.size && inside.values().reduce((sum, n) => sum + n, size) > 30 * 1024 * KB);
      if (inside.has(user.id) || full) throw new HttpError(429, message);
      inside.set(user.id, size);
      try {
        return await work();
      } finally {
        inside.delete(user.id);
      }
    };
  }
  const adding = door(5, 26 * 1024 * KB, 'Another book is being added right now. Try again in a minute.');
  const listening = door(100, 1.5 * 1024 * KB, 'I was still busy listening. Try that again in a moment.');

  const holds = new Set(); // { userId, rupees, booked } for every paid request on its way, with `until` once we gave up on it
  const payer = new AsyncLocalStorage(); // the hold that a price from sarvam.js belongs to
  const spendDay = () => localParts(now(), 'Asia/Kolkata').date;
  function charge(rupees, hold) {
    if (closed) return;
    const day = spendDay();
    db.run('INSERT INTO spend (date, rupees) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET rupees = rupees + excluded.rupees', day, rupees);
    if (!hold) return;
    hold.booked += rupees;
    db.run('UPDATE users SET spent = ? + CASE WHEN spentOn = ? THEN spent ELSE 0 END, spentOn = ? WHERE id = ?', rupees, day, day, hold.userId);
  }
  sarvam.onSpend((rupees) => charge(rupees, payer.getStore()));

  const spentToday = (id) => ({
    all: db.get('SELECT rupees FROM spend WHERE date = ?', spendDay())?.rupees ?? 0,
    own: db.get('SELECT spent FROM users WHERE id = ? AND spentOn = ?', id, spendDay())?.spent ?? 0,
  });
  // Why no call can come to this reader for now, or null. The screens show it.
  function voiceOff({ id }, refused = sarvam.keyWorks() === false) {
    if (!sarvam.hasKey()) return NO_KEY;
    if (refused) return 'Voice is switched off right now. Reading still works.';
    const { all, own } = spentToday(id);
    if (all >= spendCap) return "Voice has reached today's spending limit. Reading still works, and calls are back tomorrow.";
    if (own >= spendCap / 4) return 'You have used your share of voice for today. Reading still works, and calls are back tomorrow.';
    return null;
  }
  // Held money is soon free again, so this keeps new work waiting but never cancels a call.
  function isBusy({ id }) {
    for (const hold of holds) if (hold.until <= now()) holds.delete(hold);
    const { all, own } = spentToday(id);
    const held = (list) => list.reduce((sum, { rupees, booked }) => sum + Math.max(0, rupees - booked), 0);
    return all + held([...holds]) >= spendCap || own + held([...holds].filter((h) => h.userId === id)) >= spendCap / 4;
  }
  const hasVoice = (user) => !voiceOff(user) && !isBusy(user);
  // Why this reader cannot have any paid work right now, or null. A minute after a refusal they may try again, which shows if voice is back.
  const voiceProblem = (user) => voiceOff(user, sarvam.isRefused()) ?? (isBusy(user) ? 'Voice is busy right now. Try again in a minute.' : null);
  function needVoice(user) {
    const problem = voiceProblem(user);
    if (problem) throw new HttpError(503, problem);
  }
  // Holds the likely price until the real one is booked, so that requests sent together cannot all slip under the cap.
  // The last one let in may still go over it, which is why every request has a highest price (a 20-page scan, Rs 10).
  async function paid(user, rupees, work) {
    needVoice(user);
    const hold = { userId: user.id, rupees, booked: 0 };
    holds.add(hold);
    try {
      return await payer.run(hold, work);
    } catch (err) {
      // We stopped waiting, but Sarvam may still finish the work and charge for it. Booking that would let a short outage use up the day.
      if ((err.cause ?? err).code === 'timeout') hold.until = now() + 10 * MINUTE;
      err.charged = hold.booked > 0 || Boolean(hold.until);
      throw err;
    } finally {
      if (!hold.until) holds.delete(hold);
    }
  }
  // Rupees for each character we send, on the high side of the prices in sarvam.js.
  const PER_CHAR = { chat: 5e-6, chatJson: 5e-6, decide: 2e-6, translate: 0.002, transliterate: 0.002, speak: 0.002 };
  // A running call may go on after the cap is reached: call.js then falls back to its hand-written lines.
  const sarvamFor = (user) => ({
    ...sarvam,
    ...Object.fromEntries(['chat', 'chatJson', 'decide', 'translate', 'transliterate'].map((name) =>
      [name, (args) => paid(user, 0.02 + JSON.stringify(args).length * PER_CHAR[name], () => sarvam[name](args))])),
  });
  // A phone that rings and then stays silent is worse than no call, so a call rings only when the last time we asked for speech it worked.
  // If we were refused, or nothing was spoken since the start, the tick first has one short word spoken, unheard, to find out.
  let probe = null;
  function tryVoice() {
    if (allow('probe', 1, MINUTE)) probe = sarvam.speakStream({ text: 'हाँ', lang: 'hi-IN', voice: 'friend' }).then(({ body }) => body.cancel()).catch(logError);
  }
  function mayRing(user) {
    if (sarvam.keyWorks()) return hasVoice(user);
    if (!voiceProblem(user)) tryVoice();
    return false;
  }
  resumeRings(db, now(), hasVoice);

  // --- readers ---

  const hash = (rid) => createHash('sha256').update(rid).digest('hex');
  const ridOf = (req) => /(?:^|;\s*)rid=([\w-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
  const userOf = (req) => {
    const rid = ridOf(req);
    return rid && db.get('SELECT * FROM users WHERE ridHash = ?', hash(rid));
  };
  function setCookie(req, res, rid, maxAge = 400 * 24 * 3600) {
    const secure = trustProxy && req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? '; Secure' : '';
    res.setHeader('set-cookie', `rid=${rid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
  }
  // shortcut: a visitor can fake the first forwarded address, the daily spend cap still holds; use the host's own client-IP header once a host is chosen.
  const ipOf = (req) => (trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress;
  function newReader(req, res) {
    if (!allow(`new:${ipOf(req)}`, 200, 60 * MINUTE)) throw new HttpError(429, 'Too many new readers from this network. Try again in an hour.');
    const rid = randomBytes(32).toString('base64url');
    const id = randomUUID();
    db.run("INSERT INTO users (id, ridHash, tz, lang, plan, sessionTime) VALUES (?, ?, 'Asia/Kolkata', 'hinglish', 'sure', '21:00')", id, hash(rid));
    setCookie(req, res, rid);
    return db.get('SELECT * FROM users WHERE id = ?', id);
  }

  function ownUserBook(user, id) {
    const userBook = db.get('SELECT * FROM userBooks WHERE id = ? AND userId = ?', id, user.id);
    if (!userBook) throw notFound();
    return userBook;
  }
  function ownCall(user, id) {
    const call = db.get('SELECT * FROM calls WHERE id = ? AND userId = ?', id, user.id);
    if (!call) throw notFound();
    return call;
  }
  const chapterOf = (book, n) => book.chapters[Math.min(n, book.chapters.length - 1)];

  function me(userId) {
    const user = userOut(db.get('SELECT * FROM users WHERE id = ?', userId));
    const today = localParts(now(), user.tz).date;
    const books = db.all('SELECT * FROM userBooks WHERE userId = ? ORDER BY id = ? DESC, lastReadAt DESC', userId, user.activeUserBookId).map((row) => {
      const book = db.book(row.bookId);
      const { percent, minutesLeft } = progress(book, row);
      const daysAway = row.lastReadAt && Math.round((Date.parse(today) - Date.parse(localParts(row.lastReadAt, user.tz).date)) / DAY);
      return { ...userBookOut(row), title: book.title, author: book.author, kind: book.kind, image: chapterOf(book, row.chapter).image, percent, minutesLeft, daysAway, partial: book.partial ?? null };
    });
    return { user, books, nextCallAt: nextCallAt(db, userId, now()), dropNotice: user.dropNotice, voiceOff: voiceOff(user) };
  }

  // --- reading ---

  function addNote(userId, userBookId, kind, text) {
    const note = { id: randomUUID(), at: now(), kind, text };
    db.run('INSERT INTO notes (id, userId, userBookId, at, kind, text) VALUES (?, ?, ?, ?, ?, ?)', note.id, userId, userBookId, note.at, kind, text);
    return note;
  }

  function setBookStatus(userBook, status) {
    db.run('UPDATE userBooks SET status = ? WHERE id = ?', status, userBook.id);
    if (status !== 'reading') {
      db.run("DELETE FROM calls WHERE userBookId = ? AND status = 'scheduled'", userBook.id);
      db.run("UPDATE calls SET status = 'cancelled', endedAt = rungAt WHERE userBookId = ? AND status = 'ringing'", userBook.id);
    }
    // Another half-read book takes over, or its calls would stop. With none left, a finished book stays open and a dropped one does not.
    if (status !== 'reading') {
      db.run(`UPDATE users SET activeUserBookId = coalesce((SELECT id FROM userBooks WHERE userId = users.id AND status = 'reading' ORDER BY lastReadAt DESC LIMIT 1), ?)
              WHERE id = ? AND activeUserBookId = ?`, status === 'finished' ? userBook.id : null, userBook.userId, userBook.id);
    }
  }

  // The Hindi voices read Roman letters badly, so a reason like "neend nahi aati" is also kept in Devanagari.
  // Nobody waits for this: until it is there, the caller manages without it.
  async function spellOut(user, userBookId, reason) {
    const voice = sarvamFor(user);
    const { hindi } = await voice.decide({
      state: { reader_reason: reason },
      questions: {
        hindi: {
          type: 'noul',
          instructions: 'Is this reason in Hindi or Hinglish, typed in English letters?',
          criteria: { true: 'Hindi or Hinglish: Hindi words in English letters, maybe with some English words between them', false: 'An English sentence, maybe with an Indian name in it' },
        },
      },
    });
    const spoken = hindi.noul > 0.5 ? await voice.transliterate({ text: reason }) : reason;
    // They may have changed or deleted the reason meanwhile.
    if (!closed) db.run('UPDATE userBooks SET reasonSpoken = ? WHERE id = ? AND reasonText = ?', spoken, userBookId, reason);
  }

  // Moves the reader forward and logs the words. A call counts as one bit however many chunks it was read in.
  function advance(userBook, to, words, callId = null) {
    const book = db.book(userBook.bookId);
    db.run('UPDATE userBooks SET chapter = ?, para = ? WHERE id = ?', to.chapter, to.para, userBook.id);
    if (words > 0) {
      db.run('UPDATE userBooks SET lastReadAt = ? WHERE id = ?', now(), userBook.id);
      db.run('INSERT INTO bits (id, userId, userBookId, callId, at, words) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (callId) DO UPDATE SET words = words + excluded.words',
        randomUUID(), userBook.userId, userBook.id, callId, now(), words);
    }
    if (!nextBit(book, to, userBook.bitWords)) setBookStatus(userBook, 'finished');
  }
  function bitFinished(userBook) {
    const { bitWords, finishedStreak } = adaptBitWords(userBookOut(userBook), 'finished');
    db.run('UPDATE userBooks SET bitWords = ?, finishedStreak = ? WHERE id = ?', bitWords, finishedStreak, userBook.id);
    return bitWords;
  }

  // --- calls ---

  const queues = new Map();
  function inOrder(callId, job) {
    const run = (queues.get(callId) ?? Promise.resolve()).then(job);
    const tail = run.catch(() => {}).then(() => {
      if (queues.get(callId) === tail) queues.delete(callId);
    });
    queues.set(callId, tail);
    return run;
  }

  function callOut(call) {
    const userBook = db.get('SELECT * FROM userBooks WHERE id = ?', call.userBookId);
    const book = db.book(userBook.bookId);
    const chapter = chapterOf(book, userBook.chapter);
    const line = { promise: 'You asked me to call at this time.', reminder: 'Trying you once more. Free for 3 minutes?' }[call.kind] ?? chapter.hook;
    return { id: call.id, kind: call.kind, title: book.title, author: book.author, image: chapter.image, line };
  }

  function contextOf(call) {
    const user = db.get('SELECT * FROM users WHERE id = ?', call.userId);
    const userBook = db.get('SELECT * FROM userBooks WHERE id = ?', call.userBookId);
    const notes = db.all(`SELECT id, at, kind, text FROM notes WHERE userId = ? AND (userBookId = ? OR kind = 'life') ORDER BY at DESC LIMIT 30`, user.id, userBook.id).reverse();
    return { user: userOut(user), userBook: userBookOut(userBook), book: db.book(userBook.bookId), notes, kind: call.kind, now: now(), callsFrom: callsFrom(db, user, now()), sarvam: sarvamFor(user) };
  }

  const endedTurn = (userId, heard = null) => ({ heard, says: [], expects: 'none', ended: true, next: nextCallAt(db, userId, now()), resume: false });

  function applyEffect(call, effect) {
    const userBook = db.get('SELECT * FROM userBooks WHERE id = ?', call.userBookId);
    if (effect.type === 'position') {
      // The reader may have read further on the page while the call was running.
      if (isAhead(effect.to, userBook)) advance(userBook, effect.to, effect.words, call.id);
    } else if (effect.type === 'note') {
      if (effect.text?.trim()) addNote(call.userId, userBook.id, effect.kind, effect.text.trim().slice(0, 500));
    } else if (effect.type === 'promise') {
      promiseCall(db, call.userId, userBook.id, effect.at, now());
      const next = nextCallAt(db, call.userId, now());
      if (next) {
        const { tz } = db.get('SELECT tz FROM users WHERE id = ?', call.userId);
        const when = new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(next);
        addNote(call.userId, userBook.id, 'promise', `You asked for a call on ${when}`);
      }
    } else if (effect.type === 'plan') {
      stopCalling(db, call.userId);
    } else if (effect.type === 'book') {
      setBookStatus(userBook, 'dropped');
    } else if (effect.type === 'outcome') {
      if (effect.value === 'read' && call.outcome !== 'read') {
        bitFinished(userBook);
        db.run('UPDATE calls SET led = 1 WHERE id = ?', call.id);
      }
      call.outcome = effect.value;
      db.run('UPDATE calls SET outcome = ? WHERE id = ?', effect.value, call.id);
    }
  }

  function commitTurn(userId, callId, turn, heard) {
    // On its own first, so that nothing that fails below can undo "stop calling me".
    if (turn.effects.some((e) => e.type === 'plan')) db.tx(() => stopCalling(db, userId));
    return db.tx(() => {
      const call = db.get('SELECT * FROM calls WHERE id = ?', callId);
      if (!call) throw notFound();
      for (const effect of turn.effects) applyEffect(call, effect);
      // Hung up while this turn was being worked out: what they did or said still counts, the call stays over.
      if (call.status !== 'active') return endedTurn(userId, heard);
      const says = JSON.parse(call.says ?? '[]');
      const fresh = turn.says.map(({ text, voice, chunk = null }, i) => ({ n: says.length + i, text, voice, chunk }));
      const all = JSON.stringify([...(turn.ended ? says.map(() => null) : says), ...fresh]);
      if (turn.ended) endCall(db, callId, now(), { says: all });
      const reply = { heard, says: fresh, expects: turn.expects, ended: turn.ended, helpline: turn.helpline, next: turn.ended ? nextCallAt(db, userId, now()) : null, resume: !turn.ended && !fresh.length };
      if (!turn.ended) {
        db.run('UPDATE calls SET state = ?, says = ?, turn = ?, lastAt = ? WHERE id = ?', JSON.stringify(turn.state), all, JSON.stringify(reply), now(), callId);
      }
      return reply;
    });
  }

  const answer = (user, id) => inOrder(id, async () => {
    const call = ownCall(user, id);
    if (call.status === 'active' && call.turn) return JSON.parse(call.turn);
    if (call.status !== 'ringing' && call.status !== 'active') throw new HttpError(410, 'That call is over. Tap “Talk about it” to start a new one.');
    slowDown(user);
    try {
      needVoice(user);
    } catch (err) {
      // They did pick up, so this must not count as a call they ignored. When voice is only busy, it rings on and they can try again.
      if (voiceOff(user)) {
        endCall(db, id, now(), { status: 'cancelled' });
        db.run('UPDATE users SET ignoredStreak = 0 WHERE id = ?', user.id);
      } else db.run('UPDATE calls SET lastAt = ? WHERE id = ?', now(), id);
      throw err;
    }
    db.run("UPDATE calls SET status = 'active', answeredAt = coalesce(answeredAt, ?), lastAt = ? WHERE id = ?", now(), now(), id);
    db.run('UPDATE users SET ignoredStreak = 0 WHERE id = ?', user.id);
    return commitTurn(user.id, id, await startCall(contextOf(call)), null);
  });

  const talk = (user, id, input) => inOrder(id, async () => {
    const call = ownCall(user, id);
    if (call.status === 'ringing' || (call.status === 'active' && !call.state)) throw new HttpError(409, 'Answer the call first.');
    if (call.status !== 'active') return endedTurn(user.id);
    // Working out a turn can take a while, and the call must not be tidied away as idle meanwhile.
    db.run('UPDATE calls SET lastAt = ? WHERE id = ?', now(), id);
    let heard = input.text ?? null;
    if (input.audio) {
      const { title, author } = contextOf(call).book;
      // The price of the longest clip Sarvam takes, 30 seconds.
      heard = (await paid(user, 0.25, () => sarvam.transcribe(input.audio, { mime: 'audio/wav', keyterms: [title, author].filter(Boolean), timeoutMs: 6000 }))).text.trim();
      ownCall(user, id); // They may have deleted everything while we listened.
    }
    // A cough or a passing car is not an answer. Real silence is reported by the screen's own timer.
    if (!input.event && !heard) return { heard, says: [], expects: JSON.parse(call.turn).expects, ended: false, next: null, resume: true };
    return commitTurn(user.id, id, await takeTurn(contextOf(call), JSON.parse(call.state), input.event ? input : { text: heard }), heard);
  });

  // --- speaking ---

  // An iPhone asks for one clip in several pieces. So each clip is paid for once and stays in memory for a minute after its last use.
  // The reader's id is part of the key: nobody is ever sent a clip made for someone else.
  const clips = new Map();
  function forgetOldClips() {
    let size = 0;
    for (const [key, clip] of [...clips].reverse()) {
      size += clip.size;
      // shortcut: past 50 MB of audio in one minute the oldest clips go and may be paid for again, keep them on disk once that many listen.
      if (clip.at <= now() - MINUTE || size > 50 * 1024 * KB) clips.delete(key);
    }
  }
  function newClip(user, key, { text, lang, voice }) {
    slowDown(user);
    const clip = { size: 0 };
    clip.asked = paid(user, text.length * PER_CHAR.speak, () => sarvam.speakStream({ text, lang, voice })).then((upstream) => {
      // Two copies: one to send on as it arrives, one to keep. The second goes on even if the reader hangs up.
      const [live, copy] = upstream.body.tee();
      const bytes = new Response(copy).arrayBuffer().then((buffer) => {
        clip.size = buffer.byteLength;
        return Buffer.from(buffer);
      });
      return { type: upstream.headers.get('content-type') ?? 'audio/mpeg', live, bytes };
    });
    clip.asked.then(({ bytes }) => bytes).catch(() => clips.delete(key));
    return clip;
  }

  async function sendSpeech(req, res, user, { text: full, lang, voice }, extra = {}) {
    const text = full.slice(0, 3500); // Sarvam takes no more, and this keeps a lid on the price
    const key = JSON.stringify([user.id, lang, voice, text]);
    forgetOldClips();
    const known = clips.get(key);
    const clip = known ?? newClip(user, key, { text, lang, voice });
    clip.at = now();
    clips.delete(key); // so that the clips stay in the order of their last use
    clips.set(key, clip);
    const { type, live, bytes } = await clip.asked;
    const headers = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', ...extra };
    const range = req.headers.range === 'bytes=0-' ? null : /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (!known && !range) {
      res.writeHead(200, headers);
      // A reader who hangs up closes the connection halfway, which is not an error.
      await pipeline(Readable.fromWeb(live), res).catch(() => {});
      return;
    }
    if (!known) live.cancel().catch(() => {});
    const all = await bytes;
    const [, from, to] = range ?? [];
    // "bytes=-500" means the last 500.
    const start = from ? Number(from) : to ? Math.max(0, all.length - Number(to)) : 0;
    const end = from && to ? Math.min(Number(to), all.length - 1) : all.length - 1;
    if (range && start > end) res.writeHead(416, { ...headers, 'content-range': `bytes */${all.length}` }).end();
    else {
      res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1, ...(range && { 'content-range': `bytes ${start}-${end}/${all.length}` }) });
      res.end(all.subarray(start, end + 1));
    }
  }

  // --- making uploads better in the background ---

  const enriching = new Set();
  function enrichMore() {
    while (!closed && enriching.size < 2) {
      let job;
      for (const row of db.all(`SELECT b.id, b.ownerId, b.todo, ub.chapter FROM books b JOIN userBooks ub ON ub.bookId = b.id AND ub.userId = b.ownerId
                                WHERE b.todo != '[]' AND ub.status != 'dropped' ORDER BY b.createdAt`)) {
        // Only chapters near the reader: a file with thousands of them must not keep everyone else waiting. The rest follow as they read on.
        const todo = JSON.parse(row.todo).filter((n) => Math.abs(n - row.chapter) <= 20 && !enriching.has(`${row.id} ${n}`));
        if (todo.length && hasVoice({ id: row.ownerId })) {
          job = { bookId: row.id, ownerId: row.ownerId, n: todo.find((n) => n >= row.chapter) ?? todo[0] };
          break;
        }
      }
      if (!job) return;
      const key = `${job.bookId} ${job.n}`;
      enriching.add(key);
      // After a failure the next tick tries again, so that a broken disk cannot turn this into a paid loop.
      enrichOne(job).finally(() => enriching.delete(key)).then(enrichMore).catch(logError);
    }
  }
  async function enrichOne({ bookId, ownerId, n }) {
    const { kind, chapters } = db.book(bookId);
    const { title, paras } = chapters[n];
    // shortcut: one try per chapter, the plain hook stays if the model fails; add a retry count if that is common.
    // About the price of the longest chapter: Rs 0.25.
    const extra = await paid({ id: ownerId }, 0.25, () => enrichChapter({ title, paras, kind })).catch(logError);
    if (closed) return;
    const row = db.get('SELECT ownerId, todo, createdAt FROM books WHERE id = ?', bookId);
    if (!row) return;
    const book = db.book(bookId);
    Object.assign(book.chapters[n], extra);
    db.saveBook(book, { ownerId: row.ownerId, todo: JSON.parse(row.todo).filter((c) => c !== n), at: row.createdAt });
  }

  // Adds a book and says what came of it. It runs behind the door above, one at a time for each reader.
  async function addBook(req, user, type) {
    if (!allow(`try:${user.id}`, 15, DAY)) throw new HttpError(429, 'That was a lot of tries for one day. Try again tomorrow.');
    const body = await readBody(req, 25 * 1024 * KB, 'That is over 25 MB. We read only 20 pages at a time, so save those pages as a smaller PDF, or add photos of them.');
    // Reading the form makes an object of every part, so thousands of tiny ones would use up the memory. Ours has 26 at most.
    const boundary = /^multipart\/form-data; *boundary=([\w-]+)$/i.exec(type)?.[1];
    let parts = 0;
    for (let at = 0; boundary && parts <= 60 && at >= 0; at = body.indexOf(`--${boundary}`, at + 1)) parts++;
    need(boundary && parts <= 60, 'That upload arrived damaged. Try again.');
    const form = await new Response(body, { headers: { 'content-type': type } }).formData().catch(() => {
      throw new HttpError(400, 'That upload arrived damaged. Try again.');
    });
    const uploads = form.getAll('file').filter((f) => typeof f !== 'string' && f.size);
    need(uploads.length, 'Pick a file first.');
    const field = (name, fallback) => {
      const value = form.get(name);
      return typeof value === 'string' && value.trim() ? value.trim() : fallback;
    };
    const title = cleanText(field('title', uploads[0].name.replace(/\.[^.]*$/, '')), 200, 'Keep the title under 200 characters.');
    const author = cleanText(field('author', ''), 200, 'Keep the author under 200 characters.');
    const kind = field('kind', 'nonfiction');
    need(kind === 'fiction' || kind === 'nonfiction', 'Say if the book is fiction or non-fiction.');
    const startPage = Number(field('startPage', '1'));
    need(Number.isInteger(startPage) && startPage >= 1, 'The start page must be a whole number.');
    const language = field('language', 'en-IN');
    need(language !== 'hinglish' && sarvam.LANGS.some((l) => l.id === language), 'We cannot read books in that language yet.');
    const files = await Promise.all(uploads.map(async (f) => ({ name: f.name, mime: f.type, bytes: Buffer.from(await f.arrayBuffer()) })));
    const types = files.map((f) => sniff(f.bytes));
    if (files.some((f, i) => types[i] === 'text' && f.bytes.length > 5 * 1024 * KB)) {
      throw new HttpError(413, 'That is over 5 MB, and only a PDF, JPG or PNG may be that big. Use one of those, or a smaller .txt file.');
    }
    if (!allow(`upload:${user.id}`, 5, DAY)) throw new HttpError(429, 'You can add 5 books a day. Try again tomorrow.');
    // How many pages Sarvam may charge for: a photo is one, and a PDF counts as 20 until it has been opened. Other files are not sent.
    const pages = types.reduce((sum, type) => sum + (type === 'pdf' ? 20 : Number(type.startsWith('image/'))), 0);
    const onPages = (count) => { payer.getStore().rupees = count * 0.5; };
    const work = () => importUpload({ files, title, author, kind, startPage, language, onPages });
    const { missing, ...made } = await (pages ? paid(user, Math.min(pages, 20) * 0.5, work) : work()).catch((err) => {
      if (!err.charged) hits.get(`upload:${user.id}`)?.pop(); // no book and nothing to pay, so it does not count
      throw err;
    });
    const book = {
      id: randomUUID(),
      ...made,
      chapters: made.chapters.map((c) => ({ image: null, ...c, ...fallbackEnrichment({ title: c.title, paras: c.paras, kind: made.kind }) })),
    };
    if (!db.get('SELECT 1 FROM users WHERE id = ?', user.id)) throw signedOut();
    db.saveBook(book, { ownerId: user.id, todo: book.chapters.map((_, n) => n), at: now() });
    return { bookId: book.id, title: book.title, chapters: book.chapters.map((c) => ({ title: c.title })), missing };
  }

  function logError(err) {
    if (closed) return;
    // Other errors can quote what a reader said or wrote, so only their kind and place are logged.
    if (err instanceof sarvam.SarvamError) console.error(err.message);
    else console.error(err.name, err.code ?? '', ...(err.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 3));
  }

  // --- API ---

  const api = {
    'GET /api/config': () => ({
      live: sarvam.hasKey(),
      languages: sarvam.LANGS.map(({ id, label }) => ({ id, label })),
      plans: Object.entries(PLANS).map(([id, { label, callsPerDay }]) => ({ id, label, callsPerDay })),
      window: CALL_WINDOW,
      pushKey,
    }),

    'GET /api/me': ({ req, res, user }) => me((user ?? newReader(req, res)).id),

    async 'PATCH /api/me'({ req, user }) {
      const body = await readJson(req);
      const set = {};
      if ('tz' in body) {
        need(typeof body.tz === 'string' && body.tz.length <= 64 && isTimeZone(body.tz), 'We do not know that time zone.');
        set.tz = body.tz;
      }
      if ('lang' in body) {
        need(sarvam.LANGS.some((l) => l.id === body.lang), 'We do not speak that language yet.');
        set.lang = body.lang;
      }
      if ('plan' in body) {
        need(typeof body.plan === 'string' && Object.hasOwn(PLANS, body.plan), 'Pick Read, ReadSure or ReadSure+.');
        if (body.plan !== user.plan) Object.assign(set, { plan: body.plan, ignoredStreak: 0, dropNotice: null });
      }
      if ('sessionTime' in body) {
        need(typeof body.sessionTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.sessionTime) && body.sessionTime >= CALL_WINDOW.from && body.sessionTime <= CALL_WINDOW.to,
          `Pick a call time between ${CALL_WINDOW.from} and ${CALL_WINDOW.to}.`);
        set.sessionTime = body.sessionTime;
      }
      if ('dropNotice' in body) {
        need(body.dropNotice === null, 'The notice can only be cleared.');
        set.dropNotice = null;
      }
      db.tx(() => {
        for (const [column, value] of Object.entries(set)) db.run(`UPDATE users SET ${column} = ? WHERE id = ?`, value, user.id);
        if (set.plan === 'read') stopCalling(db, user.id);
      });
      return me(user.id);
    },

    async 'DELETE /api/me'({ req, res, user }) {
      await readJson(req);
      const books = db.all('SELECT id FROM books WHERE ownerId = ?', user.id);
      db.run('DELETE FROM users WHERE id = ?', user.id);
      for (const { id } of books) db.forgetBook(id);
      for (const key of clips.keys()) if (JSON.parse(key)[0] === user.id) clips.delete(key);
      db.emptyLog();
      setCookie(req, res, '', 0);
      return { ok: true };
    },

    'GET /api/library': ({ user }) =>
      db.all('SELECT id FROM books WHERE ownerId IS NULL OR ownerId = ? ORDER BY ownerId IS NOT NULL, createdAt, id', user?.id ?? null).map(({ id }) => {
        const { title, author, kind, credit, chapters } = db.book(id);
        return { id, title, author, kind, credit, image: chapters[0].image, chapters: chapters.map((c) => ({ title: c.title })) };
      }),

    async 'POST /api/books/start'({ req, user }) {
      const { bookId, chapter, reasonKind, reasonText = '' } = await readJson(req);
      need(typeof bookId === 'string', 'Pick a book first.');
      if (!db.get('SELECT 1 FROM books WHERE id = ? AND (ownerId IS NULL OR ownerId = ?)', bookId, user.id)) throw notFound();
      const book = db.book(bookId);
      need(isIndex(chapter, book.chapters.length), 'Pick the chapter where you stopped.');
      need(REASONS.includes(reasonKind), 'Pick why you started this book.');
      const reason = cleanText(reasonText, 500, 'Keep your reason under 500 characters.');
      kindWords(reason);
      const userBook = db.tx(() => {
        db.run(`INSERT INTO userBooks (id, userId, bookId, reasonKind, reasonText, chapter, bitWords) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (userId, bookId) DO UPDATE SET reasonKind = excluded.reasonKind, reasonText = excluded.reasonText, reasonSpoken = NULL,
                chapter = excluded.chapter, para = 0, status = 'reading'`,
          randomUUID(), user.id, bookId, reasonKind, reason, chapter, BIT_WORDS.start);
        const row = db.get('SELECT * FROM userBooks WHERE userId = ? AND bookId = ?', user.id, bookId);
        db.run('UPDATE users SET activeUserBookId = ? WHERE id = ?', row.id, user.id);
        db.run("DELETE FROM notes WHERE userBookId = ? AND kind = 'reason'", row.id);
        if (reason) addNote(user.id, row.id, 'reason', reason);
        return row;
      });
      enrichMore();
      let suggestion = null;
      if (reason && !voiceProblem(user) && allow(`paid:${user.id}`, 60, MINUTE)) {
        if (['hinglish', 'hi-IN'].includes(user.lang) && inLatinLetters(reason)) spellOut(user, userBook.id, reason).catch(logError);
        const pick = await paid(user, 0.1, () => pickChapter(book, reason)).catch(() => null);
        if (pick && pick.confidence >= 0.45 && pick.chapter !== chapter) suggestion = { chapter: pick.chapter, title: book.chapters[pick.chapter].title };
      }
      return { userBook: userBookOut(userBook), suggestion };
    },

    async 'POST /api/books/upload'({ req, user }) {
      const type = req.headers['content-type'] ?? '';
      if (!/^multipart\/form-data\b/i.test(type)) throw new HttpError(415, 'Send the book as a file upload.');
      slowDown(user);
      return adding(user, req, () => addBook(req, user, type));
    },

    async 'POST /api/userbooks/:id/activate'({ req, user, id }) {
      await readJson(req);
      const userBook = ownUserBook(user, id);
      db.tx(() => {
        db.run('UPDATE users SET activeUserBookId = ? WHERE id = ?', userBook.id, user.id);
        if (userBook.status === 'dropped') setBookStatus(userBook, 'reading');
      });
      return { ok: true };
    },

    async 'PATCH /api/userbooks/:id'({ req, user, id }) {
      const { chapter, status } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      need(chapter !== undefined || status !== undefined, 'Send a chapter or a status.');
      need(chapter === undefined || isIndex(chapter, book.chapters.length), 'That chapter does not exist.');
      need([undefined, 'dropped', 'reading'].includes(status), 'A book can be set to reading or dropped.');
      db.tx(() => {
        // Picking up a finished book again starts it from the beginning.
        const jump = chapter ?? (status === 'reading' && !nextBit(book, userBook, userBook.bitWords) ? 0 : undefined);
        if (jump !== undefined) db.run('UPDATE userBooks SET chapter = ?, para = 0 WHERE id = ?', jump, id);
        setBookStatus(userBook, status ?? 'reading');
        if (status !== 'dropped') db.run('UPDATE users SET activeUserBookId = coalesce(activeUserBookId, ?) WHERE id = ?', id, user.id);
      });
      return { userBook: userBookOut(ownUserBook(user, id)) };
    },

    'GET /api/userbooks/:id/bit'({ user, id }) {
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const bit = nextBit(book, userBook, userBook.bitWords);
      if (!bit) return { finished: true, partial: book.partial ?? null };
      const { image, hook, tryThis, askThis } = book.chapters[bit.chapter];
      return { bit, image, hook, progress: progress(book, userBook), tryThis, askThis };
    },

    async 'POST /api/userbooks/:id/finish'({ req, user, id }) {
      const { to } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const { chapters } = book;
      need(isIndex(to?.chapter, chapters.length) && isIndex(to?.para, chapters[to.chapter].paras.length + 1), 'That is not a place in this book.');
      let { bitWords } = userBook;
      // A second tap, or a second tab, sends a place already passed: it gets the same answer and counts nothing twice.
      if (isAhead(to, userBook)) {
        // Any place up to the end of this chapter is fine: the bit may have been resized since the page was opened.
        const rest = nextBit(book, userBook, Infinity);
        const toEnd = to.chapter === rest.to.chapter && to.para === rest.to.para;
        if (!toEnd && to.chapter !== rest.chapter) throw new HttpError(409, 'You have moved in this book since. Reload to see where you are.');
        const read = toEnd ? rest.paras : rest.paras.slice(0, to.para - rest.from.para);
        db.tx(() => {
          advance(userBook, to, read.reduce((sum, p) => sum + countWords(p), 0));
          bitWords = bitFinished(userBook);
          db.run(`UPDATE calls SET led = 1 WHERE id = (SELECT id FROM calls WHERE userId = ? AND answeredAt IS NOT NULL
                  AND (status = 'active' OR endedAt >= ?) ORDER BY answeredAt DESC LIMIT 1)`, user.id, now() - 10 * MINUTE);
          db.run("UPDATE calls SET status = 'cancelled', endedAt = ? WHERE userId = ? AND status = 'ringing' AND kind IN ('session', 'reminder')", now(), user.id);
        });
      }
      const chapter = chapters[to.para ? to.chapter : Math.max(chapters.findLastIndex((c, n) => n < to.chapter && c.paras.length), 0)];
      const endsChapter = to.para === 0 || to.para === chapters[to.chapter].paras.length;
      return {
        // Before the end of the chapter, its own idea or question may give away what they have not read yet.
        progress: progress(book, to), tryThis: endsChapter ? chapter.tryThis : null, askThis: endsChapter ? chapter.askThis : null, bitWords,
        endsChapter, endsBook: !nextBit(book, to, bitWords), partial: book.partial ?? null,
      };
    },

    async 'POST /api/userbooks/:id/note'({ req, user, id }) {
      const { kind, text } = await readJson(req);
      const userBook = ownUserBook(user, id);
      need(['stuck', 'tried', 'life'].includes(kind), 'We cannot save that kind of note.');
      const clean = cleanText(text, 500, 'Keep the note under 500 characters.');
      need(clean, 'Write something first.');
      kindWords(clean);
      return { note: addNote(user.id, userBook.id, kind, clean) };
    },

    async 'GET /api/userbooks/:id/listen'({ req, res, user, id, query }) {
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const bit = nextBit(book, userBook, userBook.bitWords);
      const chunks = bit ? chunkForSpeech(bit.paras) : [];
      const chunk = chunks[/^\d{1,3}$/.test(query.get('chunk') ?? '0') ? Number(query.get('chunk')) : -1];
      if (!chunk) throw new HttpError(404, 'There is nothing more to read aloud here.');
      await sendSpeech(req, res, user, { text: chunk.text, lang: book.language, voice: 'book' }, { 'x-chunks': String(chunks.length) });
    },

    'GET /api/memory'({ user }) {
      const notes = db.all('SELECT n.id, n.at, n.kind, n.text, ub.bookId FROM notes n JOIN userBooks ub ON ub.id = n.userBookId WHERE n.userId = ? ORDER BY n.at DESC', user.id)
        .map(({ bookId, ...note }) => ({ ...note, bookTitle: db.book(bookId).title }));
      const { bitsRead, wordsRead } = db.get('SELECT count(*) AS bitsRead, coalesce(sum(words), 0) AS wordsRead FROM bits WHERE userId = ?', user.id);
      const { callsAnswered, callsThatLedToReading } = db.get(
        'SELECT count(answeredAt) AS callsAnswered, coalesce(sum(led), 0) AS callsThatLedToReading FROM calls WHERE userId = ?', user.id);
      const hours = db.all('SELECT at FROM bits WHERE userId = ? ORDER BY at DESC LIMIT 30', user.id).map(({ at }) => localParts(at, user.tz).time.slice(0, 2));
      const count = (hour) => hours.filter((h) => h === hour).length;
      const usualTime = hours.length < 3 ? null : `${hours.toSorted((a, b) => count(b) - count(a))[0]}:00`;
      return { notes, stats: { bitsRead, wordsRead, callsAnswered, callsThatLedToReading, usualTime } };
    },

    async 'DELETE /api/memory/:id'({ req, user, id }) {
      await readJson(req);
      const note = db.get('SELECT kind, userBookId FROM notes WHERE id = ? AND userId = ?', id, user.id);
      if (!note) throw notFound();
      db.tx(() => {
        db.run('DELETE FROM notes WHERE id = ?', id);
        // The caller also knows the reason from the book itself, so forgetting it means both places.
        if (note.kind === 'reason') db.run("UPDATE userBooks SET reasonText = '', reasonSpoken = NULL WHERE id = ?", note.userBookId);
      });
      return { ok: true };
    },

    async 'POST /api/calls/now'({ req, user }) {
      const { userBookId } = await readJson(req);
      need(typeof userBookId === 'string', 'Pick a book first.');
      const userBook = ownUserBook(user, userBookId);
      if (!nextBit(db.book(userBook.bookId), userBook, userBook.bitWords)) throw new HttpError(409, 'You have finished this book. Pick a chapter to read again first.');
      slowDown(user);
      needVoice(user);
      const today = toUtc(localParts(now(), user.tz).date, '00:00', user.tz);
      if (db.get('SELECT count(*) AS n FROM calls WHERE userId = ? AND rungAt >= ?', user.id, today).n >= 12) {
        throw new HttpError(429, 'That is 12 calls today. We can talk again tomorrow, and reading still works.');
      }
      const id = randomUUID();
      db.tx(() => {
        // One call at a time: a call left open in another tab, or one ringing now, gives way to this one.
        for (const other of db.all("SELECT id, status FROM calls WHERE userId = ? AND status IN ('ringing', 'active')", user.id)) {
          endCall(db, other.id, now(), { status: other.status === 'active' ? 'ended' : 'cancelled' });
        }
        db.run("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, rungAt) VALUES (?, ?, ?, 'now', 'ringing', ?, ?)", id, user.id, userBook.id, now(), now());
      });
      return { call: callOut(ownCall(user, id)) };
    },

    'GET /api/ring'({ user }) {
      const call = user && db.get("SELECT * FROM calls WHERE userId = ? AND status = 'ringing' AND kind != 'now' AND rungAt > ?", user.id, now() - 45_000);
      return { call: call ? callOut(call) : null };
    },

    async 'POST /api/calls/:id/answer'({ req, user, id }) {
      await readJson(req);
      return answer(user, id);
    },

    async 'POST /api/calls/:id/decline'({ req, user, id }) {
      const { again = null } = await readJson(req);
      const call = ownCall(user, id);
      need(again === null || (Number.isInteger(again) && again >= 1 && again <= 7 * 24 * 60), 'Pick a time within the next week.');
      if (call.status === 'ringing') {
        db.tx(() => {
          endCall(db, id, now(), { status: 'declined' });
          db.run('UPDATE users SET ignoredStreak = 0 WHERE id = ?', user.id);
          if (again) promiseCall(db, user.id, call.userBookId, now() + again * MINUTE, now());
        });
      }
      return { ok: true, nextCallAt: nextCallAt(db, user.id, now()) };
    },

    async 'POST /api/calls/:id/turn'({ req, user, id }) {
      const audio = /^audio\/wav\b/i.test(req.headers['content-type'] ?? '');
      ownCall(user, id);
      slowDown(user);
      let input;
      if (audio) input = { audio: await listening(user, req, () => readBody(req, 1.5 * 1024 * KB)) };
      else {
        const { text, event, chunk } = await readJson(req);
        if (event !== undefined) {
          need(['silence', 'heard', 'resume'].includes(event), 'We do not know that event.');
          need(event !== 'heard' || isIndex(chunk, 1000), 'Say which chunk was heard.');
          input = { event, ...(event === 'heard' && { chunk }) };
        } else input = { text: cleanText(text, 1000, 'Keep it under 1000 characters.') };
      }
      return talk(user, id, input);
    },

    async 'POST /api/calls/:id/hangup'({ req, user, id }) {
      await readJson(req);
      const call = ownCall(user, id);
      if (call.status === 'active') endCall(db, id, now());
      // The call screen also hangs up when picking up did not work. With voice only busy for a moment, the call must ring on.
      if (call.status === 'ringing' && !call.lastAt) endCall(db, id, now(), { status: 'declined' });
      return { ok: true };
    },

    async 'GET /api/calls/:id/audio/:n'({ req, res, user, id, n }) {
      const call = ownCall(user, id);
      const say = JSON.parse(call.says ?? '[]')[/^\d{1,4}$/.test(n) ? Number(n) : -1];
      if (!say) throw new HttpError(404, 'That part of the call is gone.');
      const { book } = contextOf(call);
      await sendSpeech(req, res, user, { text: say.text, lang: say.voice === 'book' ? book.language : user.lang, voice: say.voice });
    },

    async 'POST /api/push'({ req, user }) {
      const { endpoint } = await readJson(req);
      need(isPushEndpoint(endpoint), 'This browser’s notification service is not supported.');
      db.tx(() => {
        db.run('INSERT INTO pushSubs (endpoint, userId) VALUES (?, ?) ON CONFLICT (endpoint) DO UPDATE SET userId = excluded.userId', endpoint, user.id);
        db.run('DELETE FROM pushSubs WHERE userId = ? AND rowid NOT IN (SELECT rowid FROM pushSubs WHERE userId = ? ORDER BY rowid DESC LIMIT 10)', user.id, user.id);
      });
      return { ok: true };
    },
  };
  const WITHOUT_READER = new Set(['GET /api/config', 'GET /api/me', 'GET /api/library', 'GET /api/ring']);
  const signedOut = () => new HttpError(401, 'We do not know this browser yet. Reload the page to start.');
  const routes = Object.entries(api).map(([name, handler]) => {
    const [method, path] = name.split(' ');
    return { name, method, handler, match: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[\\w-]{1,64})')}$`) };
  });

  async function serveApi(req, res, path, query) {
    if (req.method !== 'GET' && req.headers['x-adhoori'] !== '1') throw new HttpError(403, 'This request did not come from the app. Reload the page and try again.');
    for (const { name, method, handler, match } of routes) {
      const found = method === req.method && match.exec(path);
      if (!found) continue;
      const user = userOf(req);
      if (!user && !WITHOUT_READER.has(name)) throw signedOut();
      const result = await handler({ req, res, user, query, ...found.groups });
      if (result === undefined) return;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(result));
      return;
    }
    throw notFound();
  }

  async function serveFile(req, res, path) {
    const name = path === '/' ? '/index.html' : path;
    const type = TYPES[extname(name).toLowerCase()];
    // Plain names only: no "..", backslash, colon, percent sign or dotfile can reach the disk.
    if (!type || !/^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/.test(name)) throw notFound();
    const file = join(PUBLIC, name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw notFound();
    if (name === '/index.html' && req.method === 'GET') {
      if (userOf(req)) setCookie(req, res, ridOf(req));
      else {
        try {
          newReader(req, res);
        } catch (err) {
          // The page still opens, and /api/me then explains the limit.
          if (!(err instanceof HttpError)) throw err;
        }
      }
    }
    const etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    res.setHeader('etag', etag);
    res.setHeader('cache-control', 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304).end();
      return;
    }
    const bytes = await readFile(file);
    res.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }

  function sendError(req, res, err) {
    if (closed || res.headersSent || res.destroyed) return res.destroy();
    let { status, message } = err;
    if (err instanceof UploadError) status = 400;
    else if (!(err instanceof HttpError)) {
      logError(err);
      [status, message] = err instanceof sarvam.SarvamError
        ? [502, 'The voice service did not answer. Try again in a moment.']
        : [500, 'Something went wrong on our side. Try again in a moment.'];
    }
    if (!req.complete) {
      // Browsers only show an early answer if the upload is not cut off, so the rest is read and thrown away for a while.
      req.resume();
      setTimeout(() => req.complete || req.destroy(), 30_000).unref();
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: message }));
  }

  // Node's own limit is 5 minutes, too short for a 25 MB book on a slow phone. readBody drops the ones that stall.
  const server = createServer({ requestTimeout: 15 * MINUTE }, (req, res) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    const [path, search = ''] = req.url.split('?', 2);
    const served = path === '/healthz' ? res.setHeader('content-type', 'text/plain').end('ok')
      : path.startsWith('/api/') ? serveApi(req, res, path, new URLSearchParams(search))
      : req.method === 'GET' || req.method === 'HEAD' ? serveFile(req, res, path)
      : Promise.reject(notFound());
    Promise.resolve(served).catch((err) => sendError(req, res, err));
  });

  async function runTick() {
    for (const [key, times] of hits) if (!(times.at(-1) > now() - DAY)) hits.delete(key);
    forgetOldClips();
    enrichMore();
    // While voice is off, the screens hide every button that could show it is back.
    if (sarvam.keyWorks() === false && !sarvam.isRefused() && spentToday(null).all < spendCap) tryVoice();
    const push = tick(db, now(), mayRing);
    if (probe) {
      const answered = probe;
      probe = null;
      await answered;
      if (closed) return;
      push.push(...tick(db, now(), mayRing));
    }
    db.emptyLog();
    await Promise.all(push.map((user) => pushRing(db, user, now())));
  }
  const timer = setInterval(() => runTick().catch(logError), 15_000);

  await new Promise((resolve, reject) => server.once('error', reject).listen(port, resolve));
  return {
    url: `http://localhost:${server.address().port}`,
    tick: runTick,
    async close() {
      closed = true;
      clearInterval(timer);
      const done = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await done;
      db.close();
    },
  };
}

function isTimeZone(tz) {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: tz }));
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const { url } = await start({ port: Number(process.env.PORT) || 3000, dataDir: process.env.DATA_DIR || './data' });
  console.log(`Adhoori is open at ${url}${sarvam.hasKey() ? '' : `\n${NO_KEY}`}`);
}
