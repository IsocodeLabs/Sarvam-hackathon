import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { proposeJournalEntry } from '../server/journal.js';

test('proposeJournalEntry creates v1 from call and merges v2 from feedback into the SAME entry', async () => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'adhoori-journal-')));
  db.run("INSERT INTO users (id, ridHash, tz, lang, plan, sessionTime) VALUES ('u1', 'h1', 'Asia/Kolkata', 'en-IN', 'read', '21:00')");
  db.run("INSERT INTO books (id, ownerId, data, createdAt) VALUES ('b1', NULL, '{}', 1)");
  db.run("INSERT INTO userBooks (id, userId, bookId, reasonKind, reasonText, chapter, bitWords) VALUES ('ub1', 'u1', 'b1', 'story', '', 0, 450)");

  const brain = {
    async chat({ messages }) {
      const m = messages[0].content;
      if (m.includes('<existing_entry>')) return 'Merged entry combining the call discussion and my feedback note.';
      return 'First entry from my call with Riya.';
    },
  };

  const first = await proposeJournalEntry({
    db, userId: 'u1', userBookId: 'ub1', bitKey: '0.0', callId: 'c1', source: 'call',
    sourceText: 'We talked about Holmes noticing tooth marks.', bookTitle: 'Hound', chapterTitle: 'Ch 1', brain,
  });
  assert.equal(first.isUpdate, false);
  assert.equal(first.entry.version, 1);
  assert.equal(first.entry.updatedFrom, 'call');

  const second = await proposeJournalEntry({
    db, userId: 'u1', userBookId: 'ub1', bitKey: '0.0', source: 'feedback',
    sourceText: 'I liked how patient Watson was.', bookTitle: 'Hound', chapterTitle: 'Ch 1', brain,
  });
  assert.equal(second.isUpdate, true);
  assert.equal(second.entry.id, first.entry.id);
  assert.equal(second.entry.version, 2);
  assert.equal(second.entry.updatedFrom, 'both');
  assert.match(second.entry.text, /Merged entry/);
  assert.equal(db.get('SELECT count(*) AS n FROM journal WHERE userId = ?', 'u1').n, 1);
  db.close();
});
