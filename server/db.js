import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
CREATE INDEX IF NOT EXISTS callsByUser ON calls (userId, status);
CREATE INDEX IF NOT EXISTS callsByStatus ON calls (status);
CREATE INDEX IF NOT EXISTS notesByUser ON notes (userId, at);
CREATE INDEX IF NOT EXISTS bitsByUser ON bits (userId, at);
CREATE INDEX IF NOT EXISTS booksByOwner ON books (ownerId);
`;
// Newer columns, added one by one so that a database made before them keeps working. users.spent is in rupees, for the day spentOn.
const ADDED = [['userBooks', 'reasonSpoken', 'TEXT'], ['users', 'spentOn', 'TEXT'], ['users', 'spent', 'REAL NOT NULL DEFAULT 0']];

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

  const books = new Map();
  let held = 0; // how many letters of JSON they are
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
    // Parsing a whole novel on every request is slow, so the last books stay in memory, up to 30 million letters of them.
    book(id) {
      if (!books.has(id)) {
        const row = db.get('SELECT data FROM books WHERE id = ?', id);
        if (!row) return null;
        for (const [old, { size }] of books) {
          if (held + row.data.length <= 30e6) break;
          books.delete(old);
          held -= size;
        }
        books.set(id, { book: JSON.parse(row.data), size: row.data.length });
        held += row.data.length;
      }
      return books.get(id).book;
    },
    saveBook(book, { ownerId = null, todo = [], at }) {
      db.forgetBook(book.id);
      db.run(
        `INSERT INTO books (id, ownerId, data, todo, createdAt) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, todo = excluded.todo`,
        book.id, ownerId, JSON.stringify(book), JSON.stringify(todo), at);
    },
    forgetBook(id) {
      held -= books.get(id)?.size ?? 0;
      books.delete(id);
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
