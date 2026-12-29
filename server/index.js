import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { BIT_WORDS, adaptBitWords, chunkForSpeech, countWords, ensureChapters, nextBit, progress } from './books.js';
import { DISCOVERY_SYSTEM, FEEDBACK_SYSTEM, INSIGHT_SYSTEM, JOURNAL_MERGE_SYSTEM, JOURNAL_PROPOSAL_SYSTEM } from './prompts.js';
import { answerPassageQuestion, getFramedBit, prefetchNextBit } from './bits-ai.js';
import { evaluateAchievements, generatePatternInsight } from './achievements.js';
import { generateTailoredFeedback, proposeJournalEntry } from './journal.js';
import { harmIn, mustHear, startCall, takeTurn } from './call.js';
import { openDb, userBookOut, userOut } from './db.js';
import { enrichChapter, fallbackBookSummary, fallbackEnrichment, generateBookOverview, pickChapter, updateCoveredSummary } from './enrich.js';
import { CALL_WINDOW, PLANS, localParts, toUtc } from './planner.js';
import { isPushEndpoint, publicKey, pushRing } from './push.js';
import * as gcal from './gcal.js';
import * as groq from './groq.js';
import * as sarvam from './sarvam.js';
import { cancelPromises, callsFrom, endCall, nextCallAt, promiseCall, resumeRings, stopCalling, tick } from './scheduler.js';
import { SWITCHED_OFF, UploadError, importUpload, sniff } from './upload.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const DEMO_BOOKS = fileURLToPath(new URL('../content/books/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com https://api.fontshare.com; font-src 'self' https://fonts.gstatic.com https://cdn.fontshare.com; "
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
  function slowDown(user, what = 'paid', max = 60) {
    if (!allow(`${what}:${user.id}`, max, MINUTE)) throw new HttpError(429, 'That was a lot at once. Wait a minute and try again.');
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

  // A reader is only a cookie, and every private window makes a new one. So money is also counted for each address.
  // shortcut: in memory like the limits above, so a restart forgets it; move to the database when there is more than one server.
  const addressOf = new Map(); // reader -> where they were last seen
  const spentFrom = new Map(); // day and address -> rupees
  const holds = new Set(); // { userId, ip, rupees, booked } for every paid request on its way, with `until` once we gave up on it
  const payer = new AsyncLocalStorage(); // the hold that a price from sarvam.js belongs to
  const spendDay = () => localParts(now(), 'Asia/Kolkata').date;
  function charge(rupees, hold) {
    if (closed) return;
    const day = spendDay();
    db.run('INSERT INTO spend (date, rupees) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET rupees = rupees + excluded.rupees', day, rupees);
    if (!hold) return;
    hold.booked += rupees;
    const from = `${day} ${hold.ip}`;
    if (hold.ip) spentFrom.set(from, (spentFrom.get(from) ?? 0) + rupees);
    db.run('UPDATE users SET spent = ? + CASE WHEN spentOn = ? THEN spent ELSE 0 END, spentOn = ? WHERE id = ?', rupees, day, day, hold.userId);
  }
  sarvam.onSpend((rupees) => charge(rupees, payer.getStore()));
  groq.onUsage(({ model, promptTokens, completionTokens }) => {
    if (closed) return;
    db.run(
      `INSERT INTO aiUsage (date, model, requests, promptTokens, completionTokens) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT (date, model) DO UPDATE SET requests = requests + 1, promptTokens = promptTokens + excluded.promptTokens, completionTokens = completionTokens + excluded.completionTokens`,
      spendDay(), model, promptTokens, completionTokens);
  });

  const spentToday = (id) => ({
    all: db.get('SELECT rupees FROM spend WHERE date = ?', spendDay())?.rupees ?? 0,
    own: db.get('SELECT spent FROM users WHERE id = ? AND spentOn = ?', id, spendDay())?.spent ?? 0,
    here: spentFrom.get(`${spendDay()} ${addressOf.get(id)}`) ?? 0,
  });
  // Why no call can come to this reader for now, or null. The screens show it.
  function voiceOff({ id }, refused = sarvam.keyWorks() === false) {
    if (!sarvam.hasKey()) return NO_KEY;
    if (refused) return 'Voice is switched off right now. Reading still works.';
    const { all, own, here } = spentToday(id);
    if (all >= spendCap) return "Voice has reached today's spending limit. Reading still works, and calls are back tomorrow.";
    if (own >= spendCap / 4) return 'You have used your share of voice for today. Reading still works, and calls are back tomorrow.';
    if (here >= spendCap / 2) return 'Your network has used its share of voice for today. Reading still works, and calls are back tomorrow.';
    return null;
  }
  // Held money is soon free again, so this keeps new work waiting but never cancels a call.
  function isBusy({ id }) {
    for (const hold of holds) if (hold.until <= now()) holds.delete(hold);
    const { all, own, here } = spentToday(id);
    const ip = addressOf.get(id);
    const held = (counts) => [...holds].filter(counts).reduce((sum, { rupees, booked }) => sum + Math.max(0, rupees - booked), 0);
    return all + held(() => true) >= spendCap || own + held((h) => h.userId === id) >= spendCap / 4 || here + held((h) => ip && h.ip === ip) >= spendCap / 2;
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
    const hold = { userId: user.id, ip: addressOf.get(user.id), rupees, booked: 0 };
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
  // When GROQ_API_KEY is set, Groq handles ALL intelligence (chat, chatJson, decide); Sarvam handles Vision, STT, TTS & Translate/Transliterate only.
  const useGroq = () => groq.hasKey();
  const sarvamFor = (user) => ({
    ...sarvam,
    ...Object.fromEntries(['translate', 'transliterate'].map((name) =>
      [name, (args) => paid(user, 0.02 + JSON.stringify(args).length * PER_CHAR[name], () => sarvam[name](args))])),
    ...Object.fromEntries(['chat', 'chatJson', 'decide'].map((name) =>
      [name, (args) => (useGroq()
        ? groq[name](args)
        : paid(user, 0.02 + JSON.stringify(args).length * PER_CHAR[name], () => sarvam[name](args)))])),
  });
  // A phone that rings and then stays silent is worse than no call, so a call rings only when the last time we asked for speech it worked.
  // If we were refused, or nothing was spoken since the start, the tick first has one short word spoken, unheard, to find out.
  let probe = null;
  function tryVoice() {
    if (allow('probe', 1, MINUTE)) probe = sarvam.speakStream({ text: 'हाँ', lang: 'hi-IN', voice: 'friend' }).then((res) => res.arrayBuffer()).catch(logError);
  }
  function mayRing(user) {
    if (sarvam.keyWorks()) return hasVoice(user);
    if (!voiceProblem(user)) tryVoice();
    return false;
  }
  resumeRings(db, now(), hasVoice);

  // --- readers ---

  const oauthStates = new Map();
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
  // A visitor can start x-forwarded-for with anything, and the proxy adds the real address at its end. These hosts have more than one proxy.
  // They write it in a header of their own, which a visitor cannot set, and they name themselves in the environment.
  const [, addressHeader = 'x-forwarded-for'] = [['FLY_APP_NAME', 'fly-client-ip'], ['RENDER', 'cf-connecting-ip'], ['RAILWAY_ENVIRONMENT_NAME', 'x-real-ip']]
    .find(([name]) => process.env[name]) ?? [];
  function ipOf(req) {
    const forwarded = trustProxy && req.headers[addressHeader]?.split(',').at(-1).trim();
    // Every home can use 2^64 IPv6 addresses, so only the first half counts, which is the same for all of them.
    return (forwarded || req.socket.remoteAddress || '').split(':').slice(0, 4).join(':');
  }
  function newReader(req, res) {
    if (!allow(`new:${ipOf(req)}`, 200, 60 * MINUTE)) throw new HttpError(429, 'Too many new readers from this network. Try again in an hour.');
    const rid = randomBytes(32).toString('base64url');
    const id = randomUUID();
    db.run("INSERT INTO users (id, ridHash, tz, lang, plan, sessionTime) VALUES (?, ?, 'Asia/Kolkata', 'hinglish', 'read', '21:00')", id, hash(rid));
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
      const book = db.cover(row.bookId);
      const { percent, minutesLeft } = progress(book, row);
      const daysAway = row.lastReadAt && Math.round((Date.parse(today) - Date.parse(localParts(row.lastReadAt, user.tz).date)) / DAY);
      return { ...userBookOut(row), title: book.title, author: book.author, kind: book.kind, language: book.language, image: chapterOf(book, row.chapter).image, percent, minutesLeft, daysAway, partial: book.partial ?? null };
    });
    const missedRow = db.get(`SELECT c.id, c.userBookId, c.kind, c.reason, c.rungAt, c.endedAt, ub.bookId, ub.chapter
      FROM calls c JOIN userBooks ub ON ub.id = c.userBookId
      WHERE c.userId = ? AND c.status = 'missed' AND c.seen = 0 ORDER BY coalesce(c.endedAt, c.rungAt) DESC LIMIT 1`, userId);
    const unseenMissed = db.get("SELECT count(*) AS n FROM calls WHERE userId = ? AND status = 'missed' AND seen = 0", userId)?.n ?? 0;
    const latestMissed = missedRow && {
      id: missedRow.id, userBookId: missedRow.userBookId, bookTitle: db.cover(missedRow.bookId).title,
      chapterTitle: chapterOf(db.cover(missedRow.bookId), missedRow.chapter).title,
      reason: missedRow.reason || (missedRow.kind === 'reminder' ? 'Missed-call reminder from Riya' : missedRow.kind === 'promise' ? 'Callback you asked Riya for' : 'Daily reading call'),
      at: missedRow.endedAt || missedRow.rungAt,
    };
    const journalCount = db.get("SELECT count(*) AS n FROM journal WHERE userId = ? AND status != 'dismissed'", userId)?.n ?? 0;
    const pendingJournalCount = db.get("SELECT count(*) AS n FROM journal WHERE userId = ? AND status = 'proposed'", userId)?.n ?? 0;
    const latestJournalRow = db.get(`SELECT j.id, j.userBookId, j.text, j.status, j.version, j.updatedFrom, j.updatedAt, ub.bookId
      FROM journal j JOIN userBooks ub ON ub.id = j.userBookId
      WHERE j.userId = ? AND j.status != 'dismissed' ORDER BY j.updatedAt DESC LIMIT 1`, userId);
    const latestJournal = latestJournalRow && {
      id: latestJournalRow.id, userBookId: latestJournalRow.userBookId,
      bookTitle: db.cover(latestJournalRow.bookId).title,
      text: latestJournalRow.text, status: latestJournalRow.status,
      version: latestJournalRow.version, updatedFrom: latestJournalRow.updatedFrom, updatedAt: latestJournalRow.updatedAt,
    };
    return { user, books, nextCallAt: nextCallAt(db, userId, now()), dropNotice: user.dropNotice, voiceOff: voiceOff(user), unseenMissed, latestMissed, journalCount, pendingJournalCount, latestJournal };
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
    const reason = call.reason || ({ promise: 'Callback you asked Riya for', reminder: 'Missed-call reminder from Riya', session: 'Scheduled daily reading call', discuss: 'Chapter discussion with Riya' }[call.kind] ?? 'Quick call with Riya');
    const line = { promise: 'You asked Riya to call at this time.', reminder: 'Riya is trying once more. Free for 3 minutes?' }[call.kind] ?? chapter.hook;
    const { lang } = db.get('SELECT lang FROM users WHERE id = ?', call.userId);
    return { id: call.id, kind: call.kind, title: book.title, author: book.author, image: chapter.image, line, reason, lang, bookLang: book.language };
  }

  function contextOf(call) {
    const user = db.get('SELECT * FROM users WHERE id = ?', call.userId);
    const userBook = db.get('SELECT * FROM userBooks WHERE id = ?', call.userBookId);
    const book = db.book(userBook.bookId);
    const notes = db.all(`SELECT id, at, kind, text FROM notes WHERE userId = ? AND (userBookId = ? OR kind = 'life') ORDER BY at DESC LIMIT 30`, user.id, userBook.id).reverse();
    let meta = {};
    try { meta = JSON.parse(call.meta || '{}'); } catch { meta = {}; }
    const defaultSpace = ['session', 'reminder', 'promise'].includes(call.kind) ? 'reminder' : 'home';
    const space = call.space || defaultSpace;
    const bookSummary = book.summary || fallbackBookSummary(book);
    const coveredSummary = userBook.coveredSummary || '';
    const justRead = meta.bitText || '';
    const userIntent = meta.intent || call.reason || '';
    return {
      user: userOut(user), userBook: userBookOut(userBook), book, notes,
      kind: call.kind, space, bookSummary, coveredSummary, justRead, userIntent,
      now: now(), callsFrom: callsFrom(db, user, now()), sarvam: sarvamFor(user),
    };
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
        const scheduled = db.get("SELECT id FROM calls WHERE userId = ? AND status = 'scheduled' ORDER BY dueAt DESC LIMIT 1", call.userId);
        if (scheduled && gcal.isConfigured()) {
          gcal.syncCallEvent(db, {
            userId: call.userId, callId: scheduled.id, bookTitle: db.cover(userBook.bookId).title,
            reason: 'Promised reading call with Riya', startMs: next, tz,
          }).catch(() => {});
        }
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

  function commitTurn(userId, callId, turn, heard, n = null) {
    // On its own first, so that nothing that fails below can undo "stop calling me".
    if (turn.effects.some((e) => e.type === 'plan')) db.tx(() => stopCalling(db, userId));
    return db.tx(() => {
      const call = db.get('SELECT * FROM calls WHERE id = ?', callId);
      if (!call) throw notFound();
      for (const effect of turn.effects) applyEffect(call, effect);
      // Hung up while this turn was being worked out: what they did or said still counts, the call stays over.
      if (call.status !== 'active') return { ...endedTurn(userId, heard), helpline: turn.helpline };
      const says = JSON.parse(call.says ?? '[]');
      const fresh = turn.says.map(({ text, voice, chunk = null }, i) => ({ n: says.length + i, text, voice, chunk }));
      const all = JSON.stringify([...(turn.ended ? says.map(() => null) : says), ...fresh]);
      if (turn.ended) endCall(db, callId, now(), { says: all });
      const reply = { heard, says: fresh, expects: turn.expects, ended: turn.ended, helpline: turn.helpline, next: turn.ended ? nextCallAt(db, userId, now()) : null, resume: !turn.ended && !fresh.length };
      if (!turn.ended) {
        db.run('UPDATE calls SET state = ?, says = ?, turn = ?, turnNo = ?, lastAt = ? WHERE id = ?', JSON.stringify(turn.state), all, JSON.stringify(reply), n, now(), callId);
      } else db.run('UPDATE calls SET turn = ?, turnNo = ? WHERE id = ?', JSON.stringify({ ...reply, heard: null }), n, callId); // a goodbye can get lost too
      return reply;
    });
  }

  const answer = (user, id) => inOrder(id, async () => {
    const call = ownCall(user, id);
    if (call.status === 'active' && call.turn) return JSON.parse(call.turn);
    if (call.status !== 'ringing' && call.status !== 'active') throw new HttpError(410, 'That call is over. Tap “Call me now” to start a new one.');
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

  // Her own voice, picked up by the microphone: nearly every three words in a row are also in what she is saying.
  // Only the words they put in themselves are left of it.
  function withoutEcho(heard, says) {
    const wordsOf = (text) => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{M}\p{N}]+(?:'\p{L}+)*/gu) ?? [];
    const triples = (words) => words.slice(2).map((word, i) => `${words[i]} ${words[i + 1]} ${word}`);
    const words = wordsOf(heard);
    const hers = new Set(triples(wordsOf(says.map((say) => say.text).join(' '))));
    const isHers = triples(words).map((three) => hers.has(three));
    if (isHers.length < 4 || isHers.filter(Boolean).length < isHers.length * 0.7) return heard;
    const rest = words.map((word, i) => (isHers[i - 2] || isHers[i - 1] || isHers[i] ? ',' : word)).join(' ');
    const own = rest.replace(/[ ,]+/g, ' ').trim();
    // One word of hers may be written down wrongly, four in a row are not hers.
    if (mustHear(own) || rest.split(',').some((run) => countWords(run) >= 4)) return own;
    // "I do not want to live", with "do not want" in the book too.
    return mustHear(heard) && !says.some((say) => mustHear(say.text)) ? heard : '';
  }

  // n counts the page's turns. When an answer gets lost on the way, the page asks again with the same n and must not be heard twice.
  const talk = (user, id, input, { n, late, wasOn } = {}) => inOrder(id, async () => {
    const call = ownCall(user, id);
    if (call.status === 'ringing' || (call.status === 'active' && !call.state)) throw new HttpError(409, 'Answer the call first.');
    if (n && call.turn && call.turnNo === n) return JSON.parse(call.turn);
    const listen = async () => {
      const { title, author } = contextOf(call).book;
      // The price of the longest clip Sarvam takes, 30 seconds.
      // Only pass book-specific nouns as keyterms; biasing STT with stop phrases ('stop', 'बस करो', 'रुको')
      // causes Saaras v4 to hallucinate them on short noise/echo clips and hang up the call.
      return (await paid(user, 0.25, () => sarvam.transcribe(input.audio, { mime: 'audio/wav', lang: user.lang, keyterms: [title, author].filter(Boolean), timeoutMs: 6000 }))).text.trim();
    };
    if (call.status !== 'active') {
      // Hung up while their words were still on the way: a cry for help in them must be heard all the same.
      const last = wasOn && (input.text ?? (input.audio && await listen()));
      return { ...endedTurn(user.id), helpline: Boolean(last && harmIn(last)) };
    }
    // Working out a turn can take a while, and the call must not be tidied away as idle meanwhile.
    db.run('UPDATE calls SET lastAt = ? WHERE id = ?', now(), id);
    let heard = input.text ?? null;
    if (input.audio) {
      heard = await listen();
      ownCall(user, id); // They may have deleted everything while we listened.
    }
    // A cough or a passing car is not an answer. Real silence is reported by the screen's own timer.
    if (input.audio) heard = withoutEcho(heard, JSON.parse(call.says).filter(Boolean).slice(-4));
    if (!input.event && !heard) return { heard: '', says: [], expects: JSON.parse(call.turn).expects, ended: false, next: null, resume: true };
    return commitTurn(user.id, id, await takeTurn(contextOf(call), JSON.parse(call.state), input.event ? input : { text: heard, late }), heard, n);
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
      return { type: upstream.headers.get('content-type') ?? 'audio/aac', live, bytes };
    });
    clip.asked.then(({ bytes }) => bytes).catch(() => clips.delete(key));
    return clip;
  }

  // Demo-book TTS audio is identical for every reader, so cache it on disk to save Bulbul credits across demos and judges.
  const audioCacheDir = join(dataDir, 'audio-cache');
  mkdirSync(audioCacheDir, { recursive: true });

  async function sendAudioBuffer(req, res, all, type, extra = {}) {
    const headers = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', ...extra };
    const range = req.headers.range === 'bytes=0-' ? null : /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    const [, from, to] = range ?? [];
    const start = from ? Number(from) : to ? Math.max(0, all.length - Number(to)) : 0;
    const end = from && to ? Math.min(Number(to), all.length - 1) : all.length - 1;
    if (range && start > end) res.writeHead(416, { ...headers, 'content-range': `bytes */${all.length}` }).end();
    else {
      res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1, ...(range && { 'content-range': `bytes ${start}-${end}/${all.length}` }) });
      res.end(all.subarray(start, end + 1));
    }
  }

  async function sendSpeech(req, res, user, { text: full, lang, voice }, extra = {}, diskKey = null) {
    const text = full.slice(0, 3500); // Sarvam takes no more, and this keeps a lid on the price
    const diskPath = diskKey ? join(audioCacheDir, `${createHash('sha256').update(JSON.stringify([diskKey, lang, voice, text])).digest('hex')}.aac`) : null;
    if (diskPath) {
      const saved = await readFile(diskPath).catch(() => null);
      if (saved?.length) return sendAudioBuffer(req, res, saved, 'audio/aac', extra);
    }
    const key = JSON.stringify([user.id, lang, voice, text]);
    forgetOldClips();
    const known = clips.get(key);
    const clip = known ?? newClip(user, key, { text, lang, voice });
    clip.at = now();
    clips.delete(key); // so that the clips stay in the order of their last use
    clips.set(key, clip);
    const { type, live, bytes } = await clip.asked;
    if (diskPath) {
      bytes.then(async (buf) => {
        if (!buf.length || closed) return;
        const tmp = `${diskPath}.${process.pid}.tmp`;
        await writeFile(tmp, buf);
        await rename(tmp, diskPath);
      }).catch(() => {});
    }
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
    return sendAudioBuffer(req, res, all, type, extra);
  }

  // --- making uploads better in the background ---

  const enriching = new Set();
  function enrichMore() {
    while (!closed && enriching.size < 2) {
      let job;
      // CROSS JOIN keeps to this order, so that the index booksList answers for all books without reading their text.
      for (const row of db.all(`SELECT b.id, b.ownerId, b.todo, ub.chapter FROM books b CROSS JOIN userBooks ub ON ub.bookId = b.id AND ub.userId = b.ownerId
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
    const extra = useGroq()
      ? await enrichChapter({ title, paras, kind, brain: groq }).catch(logError)
      : await paid({ id: ownerId }, 0.25, () => enrichChapter({ title, paras, kind })).catch(logError);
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
    const sent = form.getAll('file').filter((f) => typeof f !== 'string' && f.name);
    const uploads = sent.filter((f) => f.size);
    need(uploads.length || !sent.length, 'This file is empty. Open it to check, then add it again.');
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
    // How many pages Sarvam may charge for: a photo is one, and a PDF counts as 20 until it has been opened. Other files are not sent.
    const pages = types.reduce((sum, type) => sum + (type === 'pdf' ? 20 : Number(type.startsWith('image/'))), 0);
    if (pages && voiceOff(user, sarvam.isRefused())) throw new HttpError(503, SWITCHED_OFF);
    const [mine, here] = [`upload:${user.id}`, `uploads:${ipOf(req)}`];
    if (!allow(mine, 5, DAY)) throw new HttpError(429, 'You can add 5 books a day. Try again tomorrow.');
    if (!allow(here, 30, DAY)) {
      hits.get(mine).pop();
      throw new HttpError(429, 'Your network has added a lot of books today. Try again tomorrow.');
    }
    const onPages = (count) => { payer.getStore().rupees = count * 0.5; };
    const work = () => importUpload({ files, title, author, kind, startPage, language, onPages });
    const { missing, ...made } = await (pages ? paid(user, Math.min(pages, 20) * 0.5, work) : work()).catch((err) => {
      if (!err.charged) for (const key of [mine, here]) hits.get(key)?.pop(); // no book and nothing to pay, so it does not count
      throw err;
    });
    // Every list of books goes through all of these, so a file of endless tiny pieces would stop the server for everyone.
    if (made.chapters.length > 3000 || made.chapters.reduce((sum, c) => sum + c.paras.length, 0) > 100_000) {
      throw new HttpError(400, 'This file is cut into too many tiny pieces to read as a book. Save it with whole paragraphs, then add it again.');
    }
    const splitChapters = ensureChapters(made.chapters, made.title);
    let chaptersWithMeta = splitChapters.map((c) => ({ image: null, ...c, ...fallbackEnrichment({ title: c.title, paras: c.paras, kind: made.kind }) }));
    let summary = fallbackBookSummary({ title: made.title, author: made.author, kind: made.kind, chapters: chaptersWithMeta });
    if (useGroq()) {
      const overview = await generateBookOverview({ title: made.title, author: made.author, kind: made.kind, chapters: chaptersWithMeta, brain: groq });
      summary = overview.summary || summary;
      chaptersWithMeta = chaptersWithMeta.map((c, i) => ({ ...c, title: overview.chapterTitles[i] || c.title }));
    }
    const book = { id: randomUUID(), ...made, summary, chapters: chaptersWithMeta };
    if (!db.get('SELECT 1 FROM users WHERE id = ?', user.id)) throw signedOut();
    db.saveBook(book, { ownerId: user.id, todo: book.chapters.map((_, n) => n), at: now() });
    return { bookId: book.id, title: book.title, summary: book.summary, chapters: book.chapters.map((c) => ({ title: c.title })), missing };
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
      groqLive: groq.hasKey(),
      googleConfigured: gcal.isConfigured(),
      brainProvider: groq.hasKey() ? 'groq' : 'sarvam',
      languages: sarvam.LANGS.map(({ id, label }) => ({ id, label })),
      plans: Object.entries(PLANS).map(([id, { label, callsPerDay }]) => ({ id, label, callsPerDay })),
      window: CALL_WINDOW,
      pushKey,
    }),

    'GET /api/integrations/google/status'({ user }) {
      const row = db.get('SELECT email, calendarId, connectedAt FROM googleAuth WHERE userId = ?', user.id);
      return { configured: gcal.isConfigured(), connected: Boolean(row), email: row?.email ?? '', calendarId: row?.calendarId ?? 'primary', connectedAt: row?.connectedAt ?? null };
    },

    'GET /api/integrations/google/start'({ req, res, user }) {
      if (!gcal.isConfigured()) throw new HttpError(503, 'Google Calendar is ready in code, waiting for GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.');
      const state = randomBytes(16).toString('base64url');
      oauthStates.set(state, { userId: user.id, exp: now() + 10 * MINUTE });
      const proto = trustProxy && req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? 'https' : 'http';
      const origin = `${proto}://${req.headers.host || 'localhost:3000'}`;
      res.writeHead(302, { location: gcal.authUrl({ state, origin }) }).end();
    },

    async 'GET /api/integrations/google/callback'({ req, res, query }) {
      const code = query.get('code');
      const state = query.get('state');
      const entry = state && oauthStates.get(state);
      oauthStates.delete(state);
      if (!code || !entry || entry.exp < now()) {
        res.writeHead(302, { location: '/#/calls?google=error' }).end();
        return;
      }
      try {
        const proto = trustProxy && req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? 'https' : 'http';
        const origin = `${proto}://${req.headers.host || 'localhost:3000'}`;
        const tokens = await gcal.exchangeCode({ code, origin });
        const info = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { authorization: `Bearer ${tokens.access_token}` } }).then((r) => r.json()).catch(() => ({}));
        const enc = tokens.refresh_token ? gcal.encryptToken(db, tokens.refresh_token) : (db.get('SELECT refreshTokenEnc FROM googleAuth WHERE userId = ?', entry.userId)?.refreshTokenEnc ?? '');
        db.run(
          `INSERT INTO googleAuth (userId, email, refreshTokenEnc, accessToken, expiresAt, calendarId, connectedAt)
           VALUES (?, ?, ?, ?, ?, 'primary', ?)
           ON CONFLICT (userId) DO UPDATE SET email = excluded.email, refreshTokenEnc = excluded.refreshTokenEnc, accessToken = excluded.accessToken, expiresAt = excluded.expiresAt`,
          entry.userId, info.email || '', enc, tokens.access_token || '', now() + (tokens.expires_in ?? 3600) * 1000, now(),
        );
        res.writeHead(302, { location: '/#/calls?google=connected' }).end();
      } catch (err) {
        logError(err);
        res.writeHead(302, { location: '/#/calls?google=error' }).end();
      }
    },

    async 'POST /api/integrations/google/disconnect'({ req, user }) {
      await readJson(req);
      db.run('DELETE FROM googleAuth WHERE userId = ?', user.id);
      return { ok: true };
    },

    'GET /api/ai/usage': () => ({
      provider: groq.hasKey() ? 'groq' : 'sarvam',
      date: spendDay(),
      models: db.all('SELECT model, requests, promptTokens, completionTokens FROM aiUsage WHERE date = ? ORDER BY requests DESC', spendDay()),
      cooldowns: groq.modelCooldowns(),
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
        // The time they choose now counts more than one they said on an earlier call.
        if (set.sessionTime && set.sessionTime !== user.sessionTime) cancelPromises(db, user.id);
      });
      return me(user.id);
    },

    async 'DELETE /api/me'({ req, res, user }) {
      await readJson(req);
      const books = db.all('SELECT id FROM books WHERE ownerId = ?', user.id);
      db.run('DELETE FROM users WHERE id = ?', user.id);
      for (const { id } of books) db.forgetBook(id);
      addressOf.delete(user.id);
      for (const key of clips.keys()) if (JSON.parse(key)[0] === user.id) clips.delete(key);
      db.emptyLog();
      setCookie(req, res, '', 0);
      return { ok: true };
    },

    'GET /api/library': ({ user }) =>
      db.all('SELECT id FROM books WHERE ownerId IS NULL OR ownerId = ? ORDER BY ownerId IS NOT NULL, createdAt, id', user?.id ?? null).map(({ id }) => {
        const { title, author, kind, language, credit, chapters } = db.cover(id);
        return { id, title, author, kind, language, credit, image: chapters[0].image, chapters: chapters.map((c) => ({ title: c.title })) };
      }),

    async 'POST /api/books/start'({ req, user }) {
      const { bookId, chapter, reasonKind = 'other', reasonText = '', isFresh = false, discoveryWhy = '' } = await readJson(req);
      need(typeof bookId === 'string', 'Pick a book first.');
      if (!db.get('SELECT 1 FROM books WHERE id = ? AND (ownerId IS NULL OR ownerId = ?)', bookId, user.id)) throw notFound();
      const book = db.book(bookId);
      need(isIndex(chapter, book.chapters.length), 'Pick the chapter where you stopped.');
      need(REASONS.includes(reasonKind), 'Pick why you started this book.');
      const reason = cleanText(reasonText, 500, 'Keep your reason under 500 characters.');
      const discWhy = cleanText(discoveryWhy, 300, 'Keep it under 300 characters.');
      kindWords(reason);
      const userBook = db.tx(() => {
        db.run(`INSERT INTO userBooks (id, userId, bookId, reasonKind, reasonText, chapter, bitWords, isFresh, discoveryWhy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (userId, bookId) DO UPDATE SET reasonKind = excluded.reasonKind, reasonText = excluded.reasonText, reasonSpoken = NULL,
                chapter = excluded.chapter, para = 0, status = 'reading', isFresh = excluded.isFresh, discoveryWhy = excluded.discoveryWhy`,
          randomUUID(), user.id, bookId, reasonKind, reason, chapter, BIT_WORDS.start, isFresh ? 1 : 0, discWhy || null);
        const row = db.get('SELECT * FROM userBooks WHERE userId = ? AND bookId = ?', user.id, bookId);
        db.run('UPDATE users SET activeUserBookId = ? WHERE id = ?', row.id, user.id);
        db.run("DELETE FROM notes WHERE userBookId = ? AND kind = 'reason'", row.id);
        if (reason) addNote(user.id, row.id, 'reason', reason);
        return row;
      });
      enrichMore();
      let suggestion = null;
      if (!isFresh && reason && (useGroq() || !voiceProblem(user)) && allow(`paid:${user.id}`, 60, MINUTE)) {
        if (!voiceProblem(user) && ['hinglish', 'hi-IN'].includes(user.lang) && inLatinLetters(reason)) spellOut(user, userBook.id, reason).catch(logError);
        const pick = await (useGroq() ? pickChapter(book, reason, groq) : paid(user, 0.1, () => pickChapter(book, reason))).catch(() => null);
        if (pick && pick.confidence >= 0.45 && pick.chapter !== chapter) suggestion = { chapter: pick.chapter, title: book.chapters[pick.chapter].title };
      }
      return { userBook: userBookOut(userBook), suggestion };
    },

    async 'POST /api/dictate'({ req, user }) {
      const audio = await listening(user, req, () => readBody(req, 1.5 * 1024 * KB));
      slowDown(user);
      needVoice(user);
      const { text } = await paid(user, 0.25, () => sarvam.transcribe(audio, { mime: 'audio/wav', lang: user.lang, timeoutMs: 8000 }));
      return { text: text.trim() };
    },

    async 'POST /api/discovery/:bookId/message'({ req, user, bookId }) {
      if (!db.get('SELECT 1 FROM books WHERE id = ? AND (ownerId IS NULL OR ownerId = ?)', bookId, user.id)) throw notFound();
      const book = db.book(bookId);
      const { text } = await readJson(req);
      const clean = cleanText(text, 500, 'Keep your message under 500 characters.');
      need(clean, 'Write or dictate a message first.');
      kindWords(clean);
      const row = db.get('SELECT * FROM discoveries WHERE userId = ? AND bookId = ?', user.id, bookId);
      const history = row ? JSON.parse(row.messages || '[]') : [];
      const nextHistory = [...history.slice(-8), { role: 'user', content: clean }];
      const ch1 = book.chapters[0] ?? {};
      const context = `<book>${book.title} by ${book.author || 'unknown'} (${book.kind})</book>\n<chapter_1_title>${ch1.title || ''}</chapter_1_title>\n<chapter_1_hook>${ch1.hook || ''}</chapter_1_hook>\n<conversation>\n${nextHistory.map((m) => `${m.role}: ${m.content}`).join('\n')}\n</conversation>`;
      let reply = `This ${book.kind === 'fiction' ? 'story' : 'book'} starts with a sharp opening—try the first 3 minutes with me and see if it hooks you!`;
      let suggestedWhy = '';
      if (useGroq()) {
        try {
          const out = await groq.chatJson({
            system: DISCOVERY_SYSTEM,
            user: context,
            name: 'discovery_reply',
            chain: 'chat',
            maxTokens: 260,
            timeoutMs: 8000,
            schema: { type: 'object', properties: { reply: { type: 'string' }, suggestedWhy: { type: 'string' } }, required: ['reply', 'suggestedWhy'], additionalProperties: false },
          });
          if (out?.reply) reply = String(out.reply).trim().slice(0, 420);
          if (out?.suggestedWhy) suggestedWhy = String(out.suggestedWhy).trim().slice(0, 140);
        } catch { /* keep warm fallback */ }
      }
      const saved = [...nextHistory, { role: 'assistant', content: reply }].slice(-12);
      db.run(
        `INSERT INTO discoveries (id, userId, bookId, messages, derivedWhy, updatedAt) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (userId, bookId) DO UPDATE SET messages = excluded.messages, derivedWhy = excluded.derivedWhy, updatedAt = excluded.updatedAt`,
        row?.id ?? randomUUID(), user.id, bookId, JSON.stringify(saved), suggestedWhy || row?.derivedWhy || '', now(),
      );
      return { reply, suggestedWhy, messages: saved };
    },

    async 'GET /api/discovery/:bookId/speak'({ req, res, user, bookId, query }) {
      if (!db.get('SELECT 1 FROM books WHERE id = ? AND (ownerId IS NULL OR ownerId = ?)', bookId, user.id)) throw notFound();
      const text = String(query.get('text') ?? '').trim().slice(0, 450);
      need(text, 'Nothing to speak.');
      await sendSpeech(req, res, user, { text, lang: user.lang, voice: 'friend' });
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
      const { chapter, para = 0, status, reminderEnabled, callTime, planOverride, syncCalendar } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const hasSettings = [reminderEnabled, callTime, planOverride, syncCalendar].some((v) => v !== undefined);
      need(chapter !== undefined || status !== undefined || hasSettings, 'Send a chapter, status, or setting.');
      need(chapter === undefined || isIndex(chapter, book.chapters.length), 'That chapter does not exist.');
      need(para === 0 || isIndex(para, book.chapters[chapter]?.paras.length), 'That is not a place in this book.');
      need([undefined, 'dropped', 'reading'].includes(status), 'A book can be set to reading or dropped.');
      need(planOverride === undefined || planOverride === null || planOverride === '' || Object.hasOwn(PLANS, planOverride), 'Pick Read, ReadSure, or ReadSure+.');
      need(callTime === undefined || callTime === null || callTime === '' || (/^([01]\d|2[0-3]):[0-5]\d$/.test(callTime) && callTime >= CALL_WINDOW.from && callTime <= CALL_WINDOW.to), `Pick a call time between ${CALL_WINDOW.from} and ${CALL_WINDOW.to}.`);
      db.tx(() => {
        if (chapter !== undefined || status !== undefined) {
          const jump = chapter ?? (status === 'reading' && !nextBit(book, userBook, userBook.bitWords) ? 0 : undefined);
          if (jump !== undefined) db.run('UPDATE userBooks SET chapter = ?, para = ? WHERE id = ?', jump, para, id);
          setBookStatus(userBook, status ?? 'reading');
          if (status !== 'dropped') db.run('UPDATE users SET activeUserBookId = coalesce(activeUserBookId, ?) WHERE id = ?', id, user.id);
          if (chapter !== undefined && !status) {
            db.run('UPDATE users SET activeUserBookId = ? WHERE id = ?', id, user.id);
            const words = progress(book, { chapter, para }).wordsLeft - progress(book, userBook).wordsLeft;
            db.run('DELETE FROM bits WHERE callId IS NULL AND words = ? AND rowid = (SELECT max(rowid) FROM bits WHERE userBookId = ?)', words, id);
          }
        }
        if (reminderEnabled !== undefined) db.run('UPDATE userBooks SET reminderEnabled = ? WHERE id = ?', reminderEnabled ? 1 : 0, id);
        if (callTime !== undefined) db.run('UPDATE userBooks SET callTime = ? WHERE id = ?', callTime || null, id);
        if (planOverride !== undefined) db.run('UPDATE userBooks SET planOverride = ? WHERE id = ?', planOverride || null, id);
        if (syncCalendar !== undefined) db.run('UPDATE userBooks SET syncCalendar = ? WHERE id = ?', syncCalendar ? 1 : 0, id);
      });
      return { userBook: userBookOut(ownUserBook(user, id)) };
    },

    async 'GET /api/userbooks/:id/bit'({ user, id, query }) {
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const isRescue = query.get('rescue') === '1';
      const today = localParts(now(), user.tz).date;
      const daysAway = userBook.lastReadAt ? Math.round((Date.parse(today) - Date.parse(localParts(userBook.lastReadAt, user.tz).date)) / DAY) : 0;
      const framed = await getFramedBit({
        db, book, position: userBook, targetWords: userBook.bitWords,
        ownerId: user.id, isRescue, brain: useGroq() ? groq : null, now,
      });
      if (!framed) return { finished: true, partial: book.partial ?? null };
      const { bit, frame } = framed;
      if (useGroq() && !bit.endsBook && !isRescue) {
        prefetchNextBit({ db, book, afterPosition: bit.to, targetWords: userBook.bitWords, ownerId: user.id, brain: groq, now });
      }
      const { image, hook, tryThis, askThis } = book.chapters[bit.chapter];
      const chParas = book.chapters[bit.chapter].paras;
      // Compute 1-based bit index within this chapter + estimated total bits + previous bit anchor.
      let bitIndex = 1;
      let chapterBitCount = 0;
      let cursor = 0;
      let prevPara = 0;
      while (cursor < chParas.length) {
        const b = nextBit({ chapters: [book.chapters[bit.chapter]] }, { chapter: 0, para: cursor }, userBook.bitWords);
        if (!b) break;
        chapterBitCount++;
        if (b.from.para < bit.from.para) {
          bitIndex++;
          prevPara = b.from.para;
        }
        cursor = b.to.chapter === 0 ? b.to.para : chParas.length;
        if (cursor <= b.from.para) break;
      }
      const prevBitFrom = bit.from.para > 0
        ? { chapter: bit.chapter, para: prevPara }
        : bit.chapter > 0
          ? { chapter: bit.chapter - 1, para: 0 }
          : null;
      const chapters = book.chapters.map((c, index) => ({
        index,
        title: c.title,
        minutes: Math.max(1, Math.ceil(c.paras.reduce((s, p) => s + countWords(p), 0) / 150)),
        status: index < bit.chapter ? 'done' : index === bit.chapter ? 'current' : 'upcoming',
      }));
      return {
        bit, image, hook, frame, offerRescue: daysAway >= 2 && !isRescue,
        progress: progress(book, userBook), tryThis, askThis,
        bookTitle: book.title, author: book.author || '', bookKind: book.kind,
        bookSummary: book.summary || '',
        totalChapters: book.chapters.length, chapters,
        bitIndex, chapterBitCount: Math.max(bitIndex, chapterBitCount), prevBitFrom,
      };
    },

    async 'POST /api/userbooks/:id/ask'({ req, user, id }) {
      const { passage, question } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const cleanQ = cleanText(question, 300, 'Keep your question under 300 characters.');
      need(cleanQ, 'Ask a short question first.');
      kindWords(cleanQ);
      const answer = await answerPassageQuestion({
        book, position: userBook, passage: String(passage ?? '').slice(0, 800), question: cleanQ,
        brain: useGroq() ? groq : null,
      });
      return { answer };
    },

    async 'POST /api/userbooks/:id/finish'({ req, user, id }) {
      const { to } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const { chapters } = book;
      need(isIndex(to?.chapter, chapters.length) && isIndex(to?.para, chapters[to.chapter].paras.length + 1), 'That is not a place in this book.');
      let { bitWords } = userBook;
      let newlyUnlocked = [];
      // A second tap, or a second tab, sends a place already passed: it gets the same answer and counts nothing twice.
      if (isAhead(to, userBook)) {
        // Any place up to the end of this chapter is fine: the bit may have been resized since the page was opened.
        const rest = nextBit(book, userBook, Infinity);
        const toEnd = to.chapter === rest.to.chapter && to.para === rest.to.para;
        if (!toEnd && to.chapter !== rest.chapter) throw new HttpError(409, 'You have moved in this book since. Reload to see where you are.');
        const read = toEnd ? rest.paras : rest.paras.slice(0, to.para - rest.from.para);
        const readText = read.join('\n\n');
        const readChTitle = chapters[rest.chapter]?.title || '';
        db.tx(() => {
          advance(userBook, to, read.reduce((sum, p) => sum + countWords(p), 0));
          bitWords = bitFinished(userBook);
          db.run(`UPDATE calls SET led = 1 WHERE id = (SELECT id FROM calls WHERE userId = ? AND answeredAt IS NOT NULL
                  AND (status = 'active' OR endedAt >= ?) ORDER BY answeredAt DESC LIMIT 1)`, user.id, now() - 10 * MINUTE);
          db.run("UPDATE calls SET status = 'cancelled', endedAt = ? WHERE userId = ? AND status = 'ringing' AND kind IN ('session', 'reminder')", now(), user.id);
        });
        newlyUnlocked = evaluateAchievements(db, user.id, { tz: user.tz, now }).newlyUnlocked;
        // Maintain rolling summary of all bits covered so far in the background so Riya remembers earlier context.
        if (readText) {
          updateCoveredSummary({ existing: userBook.coveredSummary || '', bitText: readText, chapterTitle: readChTitle, brain: useGroq() ? groq : null })
            .then((sum) => { if (!closed && sum) db.run('UPDATE userBooks SET coveredSummary = ? WHERE id = ?', sum, id); })
            .catch(() => {});
        }
      }
      const chapter = chapters[to.para ? to.chapter : Math.max(chapters.findLastIndex((c, n) => n < to.chapter && c.paras.length), 0)];
      const endsChapter = to.para === 0 || to.para === chapters[to.chapter].paras.length;
      return {
        // Before the end of the chapter, its own idea or question may give away what they have not read yet.
        progress: progress(book, to), tryThis: endsChapter ? chapter.tryThis : null, askThis: endsChapter ? chapter.askThis : null, bitWords,
        endsChapter, endsBook: !nextBit(book, to, bitWords), partial: book.partial ?? null,
        newlyUnlocked,
      };
    },

    async 'POST /api/userbooks/:id/feedback'({ req, user, id }) {
      const { bitKey = '', bitText = '', text = '', journalNote = '' } = await readJson(req);
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      const cleanFeedback = cleanText(text, 600, 'Keep feedback under 600 characters.');
      const cleanJournal = cleanText(journalNote, 800, 'Keep journal note under 800 characters.');
      kindWords(cleanFeedback);
      kindWords(cleanJournal);
      const key = String(bitKey || `${userBook.chapter}.${userBook.para}`).slice(0, 40);
      const prog = progress(book, userBook);
      const reply = await generateTailoredFeedback({
        book, bitText: String(bitText).slice(0, 1400), progressPercent: prog.percent,
        userText: cleanFeedback, brain: useGroq() ? groq : null,
      });
      if (cleanFeedback) {
        db.run('INSERT INTO feedback (id, userId, userBookId, bitKey, text, aiReply, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
          randomUUID(), user.id, userBook.id, key, cleanFeedback, reply, now());
      }
      const sourceText = [cleanFeedback, cleanJournal].filter(Boolean).join('\n');
      let journal = null;
      if (sourceText) {
        journal = await proposeJournalEntry({
          db, userId: user.id, userBookId: userBook.id, bitKey: key, source: 'feedback', sourceText,
          bookTitle: book.title, chapterTitle: chapterOf(book, userBook.chapter).title,
          brain: useGroq() ? groq : null, now,
        });
      }
      return { reply, journal };
    },

    async 'POST /api/calls/:id/journal'({ req, user, id }) {
      const call = ownCall(user, id);
      const body = await readJson(req);
      const userBook = ownUserBook(user, call.userBookId);
      const book = db.book(userBook.bookId);
      const recentNotes = db.all('SELECT text FROM notes WHERE userId = ? AND userBookId = ? AND at >= ? ORDER BY at', user.id, userBook.id, call.answeredAt || 0).map((n) => n.text);
      const summary = [String(body.notes ?? '').trim(), ...recentNotes].filter(Boolean).join(' ')
        || `Completed a ${call.outcome || 'short'} reading call with Riya on ${book.title} (${chapterOf(book, userBook.chapter).title}).`;
      const bitKey = `${userBook.chapter}.${userBook.para}`;
      const journal = await proposeJournalEntry({
        db, userId: user.id, userBookId: userBook.id, bitKey, callId: call.id, source: 'call', sourceText: summary,
        bookTitle: book.title, chapterTitle: chapterOf(book, userBook.chapter).title,
        brain: useGroq() ? groq : null, now,
      });
      return { journal };
    },

    'GET /api/journal'({ user, query }) {
      const ubId = query.get('userBookId');
      const rows = ubId
        ? db.all(`SELECT j.*, ub.bookId FROM journal j JOIN userBooks ub ON ub.id = j.userBookId WHERE j.userId = ? AND j.userBookId = ? AND j.status != 'dismissed' ORDER BY j.updatedAt DESC`, user.id, ubId)
        : db.all(`SELECT j.*, ub.bookId FROM journal j JOIN userBooks ub ON ub.id = j.userBookId WHERE j.userId = ? AND j.status != 'dismissed' ORDER BY j.updatedAt DESC LIMIT 50`, user.id);
      return { entries: rows.map(({ bookId, ...r }) => ({ ...r, bookTitle: db.cover(bookId).title })) };
    },

    async 'POST /api/journal'({ req, user }) {
      const { userBookId, text } = await readJson(req);
      need(typeof userBookId === 'string', 'Pick a book for this entry.');
      const userBook = ownUserBook(user, userBookId);
      const clean = cleanText(text, 1500, 'Keep journal entry under 1500 characters.');
      need(clean, 'Write or dictate something first.');
      kindWords(clean);
      const id = randomUUID();
      const at = now();
      const bitKey = `manual.${at}.${id.slice(0, 6)}`;
      db.run(`INSERT INTO journal (id, userId, userBookId, bitKey, callId, text, status, version, updatedFrom, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, NULL, ?, 'saved', 1, 'manual', ?, ?)`, id, user.id, userBook.id, bitKey, clean, at, at);
      const row = db.get('SELECT * FROM journal WHERE id = ?', id);
      return { entry: { ...row, bookTitle: db.cover(userBook.bookId).title } };
    },

    async 'PATCH /api/journal/:id'({ req, user, id }) {
      const row = db.get('SELECT * FROM journal WHERE id = ? AND userId = ?', id, user.id);
      if (!row) throw notFound();
      const { text, status } = await readJson(req);
      need(status === undefined || ['proposed', 'saved', 'dismissed'].includes(status), 'Invalid journal status.');
      const nextText = text !== undefined ? cleanText(text, 1500, 'Keep journal entry under 1500 characters.') : row.text;
      if (text !== undefined) kindWords(nextText);
      db.run('UPDATE journal SET text = ?, status = ?, updatedAt = ? WHERE id = ?', nextText, status ?? row.status, now(), id);
      return { entry: db.get('SELECT * FROM journal WHERE id = ?', id) };
    },

    async 'DELETE /api/journal/:id'({ req, user, id }) {
      await readJson(req);
      const row = db.get('SELECT id FROM journal WHERE id = ? AND userId = ?', id, user.id);
      if (!row) throw notFound();
      db.run('DELETE FROM journal WHERE id = ?', id);
      return { ok: true };
    },

    async 'POST /api/userbooks/:id/note'({ req, user, id }) {
      const { kind, text } = await readJson(req);
      const userBook = ownUserBook(user, id);
      need(['stuck', 'tried', 'life'].includes(kind), 'We cannot save that kind of note.');
      const clean = cleanText(text, 500, 'Keep the note under 500 characters.');
      need(clean, 'Write something first.');
      kindWords(clean);
      if (!allow(`notes:${user.id}`, 200, DAY)) throw new HttpError(429, 'That is a lot of notes for one day. Try again tomorrow.');
      return { note: addNote(user.id, userBook.id, kind, clean) };
    },

    async 'GET /api/userbooks/:id/listen'({ req, res, user, id, query }) {
      const userBook = ownUserBook(user, id);
      const book = db.book(userBook.bookId);
      // The page names the paragraphs it shows. Browsers replay a clip they have already heard at the same address, and another tab may have moved on.
      const [, chapter, from, to] = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(query.get('at') ?? '') ?? [];
      const paras = to ? book.chapters[chapter]?.paras.slice(from, to) : nextBit(book, userBook, userBook.bitWords)?.paras;
      const chunks = paras?.length ? chunkForSpeech(paras) : [];
      const chunk = chunks[/^\d{1,3}$/.test(query.get('chunk') ?? '0') ? Number(query.get('chunk')) : -1];
      if (!chunk) throw new HttpError(404, 'There is nothing more to read aloud here.');
      // Shared disk cache for built-in demo books saves Bulbul TTS credits when DEMO_AUDIO_CACHE=1.
      const diskKey = process.env.DEMO_AUDIO_CACHE === '1' && book.credit !== 'Your upload' ? `book:${book.id}` : null;
      await sendSpeech(req, res, user, { text: chunk.text, lang: book.language, voice: 'book' }, { 'x-chunks': String(chunks.length) }, diskKey);
    },

    'GET /api/achievements'({ user }) {
      return evaluateAchievements(db, user.id, { tz: user.tz, now });
    },

    async 'GET /api/memory'({ user }) {
      const notes = db.all('SELECT n.id, n.at, n.kind, n.text, ub.bookId FROM notes n JOIN userBooks ub ON ub.id = n.userBookId WHERE n.userId = ? ORDER BY n.at DESC', user.id)
        .map(({ bookId, ...note }) => ({ ...note, bookTitle: db.cover(bookId).title }));
      const { bitsRead, wordsRead } = db.get('SELECT count(*) AS bitsRead, coalesce(sum(words), 0) AS wordsRead FROM bits WHERE userId = ?', user.id);
      const { callsAnswered, callsThatLedToReading } = db.get(
        'SELECT count(answeredAt) AS callsAnswered, coalesce(sum(led), 0) AS callsThatLedToReading FROM calls WHERE userId = ?', user.id);
      const hours = db.all('SELECT at FROM bits WHERE userId = ? ORDER BY at DESC LIMIT 30', user.id).map(({ at }) => localParts(at, user.tz).time.slice(0, 2));
      const count = (hour) => hours.filter((h) => h === hour).length;
      const usualTime = hours.length < 3 ? null : `${hours.toSorted((a, b) => count(b) - count(a))[0]}:00`;
      const stats = { bitsRead, wordsRead, callsAnswered, callsThatLedToReading, usualTime };
      const achievements = evaluateAchievements(db, user.id, { tz: user.tz, now });
      const insight = await generatePatternInsight({ db, userId: user.id, stats, tz: user.tz, now, brain: useGroq() ? groq : null });
      return { notes, stats, achievements, insight };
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

    'GET /api/calls/log'({ user }) {
      const items = db.all(`SELECT c.id, c.userBookId, c.kind, c.status, c.outcome, c.reason, c.dueAt, c.rungAt, c.answeredAt, c.endedAt, c.led, c.seen, ub.bookId, ub.chapter
        FROM calls c JOIN userBooks ub ON ub.id = c.userBookId WHERE c.userId = ? ORDER BY coalesce(c.rungAt, c.dueAt) DESC LIMIT 50`, user.id)
        .map(({ bookId, chapter, ...row }) => {
          const cover = db.cover(bookId);
          return {
            ...row,
            bookTitle: cover.title,
            chapterTitle: chapterOf(cover, chapter).title,
            reason: row.reason || ({ session: 'Scheduled daily reading call', reminder: 'Missed-call reminder from Riya', promise: 'Callback you asked Riya for', now: 'Quick call with Riya', discuss: 'Chapter discussion with Riya' }[row.kind] ?? 'Reading call with Riya'),
          };
        });
      const unseenMissed = items.filter((i) => i.status === 'missed' && !i.seen).length;
      return { calls: items, unseenMissed };
    },

    async 'POST /api/calls/log/seen'({ req, user }) {
      await readJson(req);
      db.run("UPDATE calls SET seen = 1 WHERE userId = ? AND status = 'missed' AND seen = 0", user.id);
      return { ok: true };
    },

    async 'POST /api/calls/now'({ req, user }) {
      const { userBookId, reason: customReason = '', space: rawSpace = 'home', bitText = '', intent = '' } = await readJson(req);
      need(typeof userBookId === 'string', 'Pick a book first.');
      const userBook = ownUserBook(user, userBookId);
      if (!nextBit(db.book(userBook.bookId), userBook, userBook.bitWords)) throw new HttpError(409, 'You have finished this book. Pick a chapter to read again first.');
      slowDown(user);
      needVoice(user);
      const today = toUtc(localParts(now(), user.tz).date, '00:00', user.tz);
      if (db.get('SELECT count(*) AS n FROM calls WHERE userId = ? AND rungAt >= ?', user.id, today).n >= 12) {
        throw new HttpError(429, 'That is 12 calls today. We can talk again tomorrow, and reading still works.');
      }
      const allowedSpaces = ['home', 'reading', 'feedback', 'callback', 'reminder'];
      const space = allowedSpaces.includes(rawSpace) ? rawSpace : 'home';
      const id = randomUUID();
      const defaultReasons = { feedback: 'Chapter discussion after reading', reading: 'Help while reading this bit', callback: 'Calling Riya back after missed call', reminder: 'Scheduled reading reminder', home: 'Quick call with Riya' };
      const reason = typeof customReason === 'string' && customReason.trim() ? customReason.trim().slice(0, 120) : defaultReasons[space];
      const meta = JSON.stringify({ bitText: String(bitText ?? '').slice(0, 1800), intent: String(intent ?? '').slice(0, 400) });
      db.tx(() => {
        // One call at a time: a call left open in another tab, or one ringing now, gives way to this one.
        for (const other of db.all("SELECT id, status FROM calls WHERE userId = ? AND status IN ('ringing', 'active')", user.id)) {
          endCall(db, other.id, now(), { status: other.status === 'active' ? 'ended' : 'cancelled' });
        }
        db.run("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, rungAt, reason, space, meta) VALUES (?, ?, ?, 'now', 'ringing', ?, ?, ?, ?, ?)", id, user.id, userBook.id, now(), now(), reason, space, meta);
      });
      return { call: callOut(ownCall(user, id)) };
    },

    'GET /api/ring'({ user }) {
      const call = user && db.get("SELECT * FROM calls WHERE userId = ? AND status = 'ringing' AND kind != 'now' AND rungAt > ?", user.id, now() - 45_000);
      if (call && !call.shown) db.run('UPDATE calls SET shown = 1 WHERE id = ?', call.id);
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
      // The ring may have run out a moment before they tapped.
      if (call.status === 'ringing' || (again && call.status === 'missed' && call.endedAt > now() - MINUTE)) {
        db.tx(() => {
          endCall(db, id, now(), { status: 'declined' });
          // That miss was the third in a row and has just lowered the plan, but they did react to it.
          const { plan, ignoredStreak, dropNotice } = db.get('SELECT * FROM users WHERE id = ?', user.id);
          if (call.status === 'missed' && !ignoredStreak && dropNotice) db.run('UPDATE users SET plan = ?, dropNotice = NULL WHERE id = ?', plan === 'read' ? 'sure' : 'plus', user.id);
          db.run('UPDATE users SET ignoredStreak = 0 WHERE id = ?', user.id);
          if (again) promiseCall(db, user.id, call.userBookId, now() + again * MINUTE, now());
        });
      }
      return { ok: true, nextCallAt: nextCallAt(db, user.id, now()) };
    },

    async 'POST /api/calls/:id/turn'({ req, user, id, query }) {
      const audio = /^audio\/wav\b/i.test(req.headers['content-type'] ?? '');
      const wasOn = ownCall(user, id).status === 'active';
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
      return talk(user, id, input, { n: /^\d{1,4}$/.test(query.get('n')) ? Number(query.get('n')) : null, late: query.get('late') === '1', wasOn });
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
      if (user) {
        slowDown(user, 'any', 300); // twenty open windows that each ask for a ring every 5 seconds stay under this
        addressOf.set(user.id, ipOf(req));
      }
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
    for (const id of addressOf.keys()) if (!hits.has(`any:${id}`)) addressOf.delete(id);
    for (const key of spentFrom.keys()) if (!key.startsWith(spendDay())) spentFrom.delete(key);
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
    await Promise.all(push.map((user) => pushRing(db, user)));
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
