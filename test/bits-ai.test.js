import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { answerPassageQuestion, getFramedBit } from '../server/bits-ai.js';

const sampleBook = {
  id: 'hound',
  title: 'Test Mystery',
  kind: 'fiction',
  credit: 'Project Gutenberg #1',
  chapters: [{
    title: 'Chapter 1',
    paras: Array.from({ length: 8 }, (_, i) => `Paragraph ${i} `.repeat(25).trim()),
  }],
};

test('getFramedBit picks validated cut offset, omits bridge at chapter start, and caches permanently', async () => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'adhoori-bits-')));
  let calls = 0;
  const fakeBrain = {
    async chatJson({ user }) {
      calls++;
      assert.match(user, /<next_preview>/);
      return { endParaOffset: 2, bridge: 'Should be cleared at start', cliffhanger: 'Wait until you see the footprints!', cutReason: 'tension peak' };
    },
  };
  const first = await getFramedBit({ db, book: sampleBook, position: { chapter: 0, para: 0 }, targetWords: 120, brain: fakeBrain });
  assert.equal(first.frame.bridge, '');
  assert.equal(first.frame.cliffhanger, 'Wait until you see the footprints!');
  assert.equal(calls, 1);

  const second = await getFramedBit({ db, book: sampleBook, position: { chapter: 0, para: 0 }, targetWords: 120, brain: fakeBrain });
  assert.equal(second.frame.cliffhanger, 'Wait until you see the footprints!');
  assert.equal(calls, 1);
  db.close();
});

test('getFramedBit falls back safely when AI fails', async () => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'adhoori-bits-fb-')));
  const failing = { async chatJson() { throw new Error('429'); } };
  const res = await getFramedBit({ db, book: sampleBook, position: { chapter: 0, para: 0 }, targetWords: 100, brain: failing });
  assert.ok(res.bit.paras.length > 0);
  assert.equal(res.frame.bridge, '');
  assert.equal(res.frame.cliffhanger, '');
  db.close();
});

test('answerPassageQuestion sends spoiler-safe context to classify chain', async () => {
  const fakeBrain = {
    async chat({ messages, chain }) {
      assert.equal(chain, 'classify');
      assert.match(messages[0].content, /<selected_passage>/);
      return 'That stick belongs to a country doctor who visited earlier.';
    },
  };
  const reply = await answerPassageQuestion({ book: sampleBook, position: { chapter: 0, para: 2 }, passage: 'A walking stick.', question: 'Whose stick?', brain: fakeBrain });
  assert.match(reply, /country doctor/);
});
