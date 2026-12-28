// Tailored post-bit feedback and living book journal with strict single-entry merge rule per (user, book, bitKey).
import { randomUUID } from 'node:crypto';
import * as groq from './groq.js';
import { FEEDBACK_SYSTEM, JOURNAL_MERGE_SYSTEM, JOURNAL_PROPOSAL_SYSTEM } from './prompts.js';

const pickBrain = (brain) => brain ?? (groq.hasKey() ? groq : null);

export async function generateTailoredFeedback({ book, bitText, progressPercent, userText = '', brain = null }) {
  const ai = pickBrain(brain);
  const fallback = userText.trim()
    ? `Thanks for sharing that thought on ${book.title}—your reflection helps lock in what you just read.`
    : `You just moved forward in ${book.title} (${progressPercent}% done). Keep that momentum for the next bit!`;
  if (!ai) return fallback;
  const user = `<book>${book.title.replace(/[<>]/g, ' ')} (${book.kind}, ${progressPercent}% done)</book>
<bit_excerpt>${String(bitText ?? '').slice(0, 1400).replace(/[<>]/g, ' ')}</bit_excerpt>
<reader_feedback>${String(userText ?? '').slice(0, 500).replace(/[<>]/g, ' ')}</reader_feedback>`;
  try {
    return await ai.chat({ system: FEEDBACK_SYSTEM, messages: [{ role: 'user', content: user }], maxTokens: 130, timeoutMs: 7000, chain: 'heavy' });
  } catch {
    return fallback;
  }
}

export async function proposeJournalEntry({
  db, userId, userBookId, bitKey, callId = null, source = 'feedback', sourceText = '',
  bookTitle = '', chapterTitle = '', brain = null, now = Date.now,
}) {
  const cleanSource = String(sourceText ?? '').trim().slice(0, 1200);
  if (!cleanSource) return null;
  const existing = db.get('SELECT * FROM journal WHERE userId = ? AND userBookId = ? AND bitKey = ?', userId, userBookId, bitKey);
  const ai = pickBrain(brain);
  const isUpdate = Boolean(existing);

  let text;
  if (!isUpdate) {
    text = `While reading ${chapterTitle || bookTitle}, I noted: ${cleanSource}`;
    if (ai) {
      try {
        text = await ai.chat({
          system: JOURNAL_PROPOSAL_SYSTEM,
          messages: [{ role: 'user', content: `<book>${bookTitle}</book>\n<chapter>${chapterTitle}</chapter>\n<source>${source}</source>\n<notes>${cleanSource.replace(/[<>]/g, ' ')}</notes>` }],
          maxTokens: 200, timeoutMs: 8000, chain: 'heavy',
        });
      } catch { /* fallback kept */ }
    }
    const id = randomUUID();
    const ts = now();
    db.run(
      `INSERT INTO journal (id, userId, userBookId, bitKey, callId, text, status, version, updatedFrom, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'proposed', 1, ?, ?, ?)`,
      id, userId, userBookId, bitKey, callId, text.slice(0, 1500), source, ts, ts,
    );
    return { entry: db.get('SELECT * FROM journal WHERE id = ?', id), isUpdate: false };
  }

  // Merge rule: update the SAME entry for this bitKey instead of creating a duplicate.
  text = `${existing.text.trim()} ${cleanSource}`;
  if (ai) {
    try {
      text = await ai.chat({
        system: JOURNAL_MERGE_SYSTEM,
        messages: [{ role: 'user', content: `<book>${bookTitle}</book>\n<existing_entry>${existing.text.replace(/[<>]/g, ' ')}</existing_entry>\n<new_source>${source}</new_source>\n<new_notes>${cleanSource.replace(/[<>]/g, ' ')}</new_notes>` }],
        maxTokens: 240, timeoutMs: 8000, chain: 'heavy',
      });
    } catch { /* combined fallback kept */ }
  }
  const updatedFrom = existing.updatedFrom === source ? source : 'both';
  const version = existing.version + 1;
  db.run(
    `UPDATE journal SET text = ?, callId = coalesce(?, callId), status = 'proposed', version = ?, updatedFrom = ?, updatedAt = ? WHERE id = ?`,
    text.slice(0, 1500), callId, version, updatedFrom, now(), existing.id,
  );
  return { entry: db.get('SELECT * FROM journal WHERE id = ?', existing.id), isUpdate: true };
}
