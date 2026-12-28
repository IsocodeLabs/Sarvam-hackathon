import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { evaluateAchievements } from '../server/achievements.js';

test('evaluateAchievements unlocks expected badges deterministically', () => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'adhoori-ach-')));
  db.run("INSERT INTO users (id, ridHash, tz, lang, plan, sessionTime) VALUES ('u1', 'h1', 'Asia/Kolkata', 'en-IN', 'read', '21:00')");
  db.run("INSERT INTO books (id, ownerId, data, createdAt) VALUES ('b1', NULL, '{}', 1)");
  db.run("INSERT INTO userBooks (id, userId, bookId, reasonKind, reasonText, chapter, bitWords, status) VALUES ('ub1', 'u1', 'b1', 'story', '', 0, 450, 'finished')");
  // Early morning bit + comeback 3 days later + 3rd bit
  const day1 = Date.parse('2026-12-20T02:30:00Z'); // 08:00 IST
  const day4 = day1 + 3 * 24 * 3600_000;
  const day5 = day4 + 3600_000;
  db.run("INSERT INTO bits (id, userId, userBookId, at, words) VALUES ('x1', 'u1', 'ub1', ?, 400)", day1);
  db.run("INSERT INTO bits (id, userId, userBookId, at, words) VALUES ('x2', 'u1', 'ub1', ?, 400)", day4);
  db.run("INSERT INTO bits (id, userId, userBookId, at, words) VALUES ('x3', 'u1', 'ub1', ?, 400)", day5);
  db.run("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, answeredAt) VALUES ('c1', 'u1', 'ub1', 'now', 'ended', 1, 2)");
  for (let i = 0; i < 3; i++) {
    db.run("INSERT INTO journal (id, userId, userBookId, bitKey, text, status, createdAt, updatedAt) VALUES (?, 'u1', 'ub1', ?, 'note', 'saved', 1, 1)", `j${i}`, `0.${i}`);
  }
  const res = evaluateAchievements(db, 'u1', { tz: 'Asia/Kolkata' });
  assert.equal(res.unlockedCount, res.totalCount);
  assert.equal(res.newlyUnlocked.length, 7);
  db.close();
});
