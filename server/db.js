import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { coverOf } from './books.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spend (date TEXT PRIMARY KEY, rupees REAL NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, ridHash TEXT NOT NULL UNIQUE, tz TEXT NOT NULL, lang TEXT NOT NULL, plan TEXT NOT NULL,
  sessionTime TEXT NOT NULL, ignoredStreak INTEGER NOT NULL DEFAULT 0, activeUserBookId TEXT, dropNotice TEXT);
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, ownerId TEXT REFERENCES users ON DELETE CASCADE, data TEXT NOT NULL,
  todo TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS userBooks (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, bookId TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
  reasonKind TEXT NOT NULL, reasonText TEXT NOT NULL, chapter INTEGER NOT NULL, para INTEGER NOT NULL DEFAULT 0,
  bitWords INTEGER NOT NULL, finishedStreak INTEGER NOT NULL DEFAULT 0, lastReadAt INTEGER, status TEXT NOT NULL DEFAULT 'reading',
  missedOn TEXT, UNIQUE (userId, bookId));
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  kind TEXT NOT NULL, status TEXT NOT NULL, dueAt INTEGER NOT NULL, rungAt INTEGER, answeredAt INTEGER, lastAt INTEGER, endedAt INTEGER,
  outcome TEXT, led INTEGER NOT NULL DEFAULT 0, state TEXT, says TEXT, turn TEXT);
CREATE TABLE IF NOT EXISTS bits (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  callId TEXT UNIQUE, at INTEGER NOT NULL, words INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pushSubs (endpoint TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS aiUsage (
  date TEXT NOT NULL, model TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0,
  promptTokens INTEGER NOT NULL DEFAULT 0, completionTokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, model));
CREATE TABLE IF NOT EXISTS bitFrames (
  id TEXT PRIMARY KEY, bookId TEXT NOT NULL, ownerId TEXT REFERENCES users ON DELETE CASCADE,
  fromChapter INTEGER NOT NULL, fromPara INTEGER NOT NULL, toChapter INTEGER NOT NULL, toPara INTEGER NOT NULL,
  bridge TEXT NOT NULL DEFAULT '', cliffhanger TEXT NOT NULL DEFAULT '', cutReason TEXT NOT NULL DEFAULT '',
  isRescue INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  bitKey TEXT NOT NULL, text TEXT NOT NULL, aiReply TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS journal (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  bitKey TEXT NOT NULL, callId TEXT, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'proposed',
  version INTEGER NOT NULL DEFAULT 1, updatedFrom TEXT NOT NULL DEFAULT 'call',
  createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, UNIQUE (userId, userBookId, bitKey));
CREATE TABLE IF NOT EXISTS discoveries (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, bookId TEXT NOT NULL,
  messages TEXT NOT NULL DEFAULT '[]', derivedWhy TEXT NOT NULL DEFAULT '', updatedAt INTEGER NOT NULL,
  UNIQUE (userId, bookId));
CREATE TABLE IF NOT EXISTS achievements (
  userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, badgeId TEXT NOT NULL, unlockedAt INTEGER NOT NULL,
  PRIMARY KEY (userId, badgeId));
CREATE TABLE IF NOT EXISTS googleAuth (
  userId TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, email TEXT NOT NULL DEFAULT '',
  refreshTokenEnc TEXT NOT NULL, accessToken TEXT NOT NULL DEFAULT '', expiresAt INTEGER NOT NULL DEFAULT 0,
  calendarId TEXT NOT NULL DEFAULT 'primary', connectedAt INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS callsByUser ON calls (userId, status);
CREATE INDEX IF NOT EXISTS callsByStatus ON calls (status);
CREATE INDEX IF NOT EXISTS notesByUser ON notes (userId, at);
CREATE INDEX IF NOT EXISTS bitsByUser ON bits (userId, at);
CREATE INDEX IF NOT EXISTS booksList ON books (ownerId, createdAt, id, todo);
CREATE INDEX IF NOT EXISTS bitFramesLookup ON bitFrames (bookId, fromChapter, fromPara, isRescue);
CREATE INDEX IF NOT EXISTS journalByBook ON journal (userId, userBookId, updatedAt);
`;
// Newer columns, added one by one so that a database made before them keeps working. users.spent is in rupees, for the day spentOn.
const ADDED = [['userBooks', 'reasonSpoken', 'TEXT'], ['users', 'spentOn', 'TEXT'], ['users', 'spent', 'REAL NOT NULL DEFAULT 0'],
  ['calls', 'shown', 'INTEGER NOT NULL DEFAULT 0'], ['calls', 'turnNo', 'INTEGER'],
  ['calls', 'reason', 'TEXT'], ['calls', 'calendarEventId', 'TEXT'], ['calls', 'seen', 'INTEGER NOT NULL DEFAULT 0'],
  ['calls', 'space', 'TEXT'], ['calls', 'meta', 'TEXT'],
  ['userBooks', 'reminderEnabled', 'INTEGER NOT NULL DEFAULT 1'], ['userBooks', 'callTime', 'TEXT'],
  ['userBooks', 'planOverride', 'TEXT'], ['userBooks', 'syncCalendar', 'INTEGER NOT NULL DEFAULT 0'],
  ['userBooks', 'isFresh', 'INTEGER NOT NULL DEFAULT 0'], ['userBooks', 'discoveryWhy', 'TEXT'],
  ['userBooks', 'coveredSummary', 'TEXT']];

// Keeps the last things put in, up to `limit` in size together.
function shelf(limit) {
  const things = new Map(); // id -> { thing, size }
  let held = 0;
  const drop = (id) => {
    held -= things.get(id)?.size ?? 0;
    things.delete(id);
  };
  return {
    drop,
    get: (id) => things.get(id)?.thing,
    put(id, thing, size) {
      drop(id);
      for (const old of things.keys()) {
        if (held + size <= limit) break;
        drop(old);
      }
      things.set(id, { thing, size });
      held += size;
      return thing;
    },
  };
}

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const sqlite = new DatabaseSync(join(dataDir, 'adhoori.db'));
  // secure_delete: "delete everything" must also wipe the text from the file.
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 3000;');
  sqlite.exec(SCHEMA);
  for (const [table, column, type] of ADDED) {
    const there = sqlite.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column);
    if (!there) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }

  // Parsing a whole novel on every request is slow, so the last books stay in memory: 30 million letters of JSON.
  const books = shelf(30e6);
  // A list of many long books would still parse them all each time. Covers are small, so hundreds fit in 50 MB.
  const covers = shelf(50e6);
  const db = {
    get: (sql, ...args) => sqlite.prepare(sql).get(...args),
    all: (sql, ...args) => sqlite.prepare(sql).all(...args),
    run: (sql, ...args) => sqlite.prepare(sql).run(...args),
    tx(work) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        sqlite.exec('COMMIT');
        return result;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    book(id) {
      const kept = books.get(id);
      if (kept) return kept;
      const row = db.get('SELECT data FROM books WHERE id = ?', id);
      return row ? books.put(id, JSON.parse(row.data), row.data.length) : null;
    },
    // The book without its text, for lists.
    cover(id) {
      const kept = covers.get(id);
      if (kept) return kept;
      const book = db.book(id);
      // About how many bytes it takes: a title for each chapter, a number for each paragraph.
      return covers.put(id, coverOf(book), book.chapters.reduce((sum, c) => sum + 300 + 8 * c.paras.length, 0));
    },
    saveBook(book, { ownerId = null, todo = [], at }) {
      db.forgetBook(book.id);
      const data = JSON.stringify(book);
      db.run(
        `INSERT INTO books (id, ownerId, data, todo, createdAt) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, todo = excluded.todo`,
        book.id, ownerId, data, JSON.stringify(todo), at);
      books.put(book.id, book, data.length);
    },
    forgetBook(id) {
      books.drop(id);
      covers.drop(id);
    },
    // Deleted text and the words of ended calls stay readable in the log file until it is emptied. That cannot be done while
    // another program reads the database, and waiting would stop the whole server, so it gives up at once: every tick tries again.
    emptyLog() {
      sqlite.exec('PRAGMA busy_timeout = 0');
      try {
        sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        sqlite.exec('PRAGMA busy_timeout = 3000');
      }
    },
    close: () => sqlite.close(),
  };
  return db;
}

export const userOut = ({ ridHash, spentOn, spent, ...user }) => user;
export const userBookOut = ({ userId, missedOn, ...userBook }) => userBook;
