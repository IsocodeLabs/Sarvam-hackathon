// Smart spoiler-safe bit framing (bookends + natural paragraph cut), N+1 prefetch, and tap-to-ask.
import { randomUUID } from 'node:crypto';
import { countWords, lastRead, nextBit } from './books.js';
import * as groq from './groq.js';
import { BIT_FRAME_SYSTEM, TAP_ASK_SYSTEM } from './prompts.js';

const pickBrain = (brain) => brain ?? (groq.hasKey() ? groq : null);

function candidateWindow(book, position, targetWords, isRescue) {
  const base = nextBit(book, position, isRescue ? 150 : targetWords);
  if (!base) return null;
  const ch = book.chapters[base.chapter];
  const minW = isRescue ? 90 : Math.max(200, Math.round(targetWords * 0.68));
  const maxW = isRescue ? 220 : Math.min(850, Math.round(targetWords * 1.25));
  let end = base.from.para;
  let words = 0;
  const candidates = [];
  while (end < ch.paras.length) {
    const w = countWords(ch.paras[end]);
    words += w;
    end++;
    candidates.push({ offset: end - base.from.para - 1, paraIndex: end - 1, words, text: ch.paras[end - 1] });
    if (words >= maxW && candidates.length >= 2) break;
  }
  const allowedOffsets = candidates.filter((c) => c.words >= minW || c.paraIndex === ch.paras.length - 1).map((c) => c.offset);
  const defaultOffset = Math.max(0, Math.min(candidates.length - 1, base.paras.length - 1));
  return { base, ch, candidates, allowedOffsets: allowedOffsets.length ? allowedOffsets : [defaultOffset], defaultOffset };
}

function bitFromCut(book, base, ch, cutParaEnd) {
  const paras = ch.paras.slice(base.from.para, cutParaEnd);
  const words = paras.reduce((s, p) => s + countWords(p), 0);
  const endsChapter = cutParaEnd >= ch.paras.length;
  const following = book.chapters.findIndex((c, i) => i > base.chapter && c.paras.length);
  const endsBook = endsChapter && following < 0;
  return {
    from: base.from,
    to: endsChapter && !endsBook ? { chapter: following, para: 0 } : { chapter: base.chapter, para: cutParaEnd },
    chapter: base.chapter,
    chapterTitle: ch.title,
    paras,
    words,
    endsChapter,
    endsBook,
  };
}

function cacheLookup(db, bookId, ownerId, fromChapter, fromPara, isRescue) {
  return db.get(
    `SELECT * FROM bitFrames WHERE bookId = ? AND (ownerId IS NULL OR ownerId = ?) AND fromChapter = ? AND fromPara = ? AND isRescue = ? ORDER BY createdAt DESC LIMIT 1`,
    bookId, ownerId ?? '', fromChapter, fromPara, isRescue ? 1 : 0,
  );
}

export async function getFramedBit({ db, book, position, targetWords, ownerId = null, isRescue = false, brain = null, now = Date.now }) {
  const base = nextBit(book, position, isRescue ? 150 : targetWords);
  if (!base) return null;
  const sharedOwner = book.credit === 'Your upload' ? ownerId : null;
  const cached = cacheLookup(db, book.id, sharedOwner, base.from.chapter, base.from.para, isRescue);
  if (cached) {
    const ch = book.chapters[base.from.chapter];
    const bit = bitFromCut(book, base, ch, Math.min(ch.paras.length, cached.toPara || (base.from.para + base.paras.length)));
    return { bit, frame: { bridge: cached.bridge, cliffhanger: cached.cliffhanger, cutReason: cached.cutReason, isRescue: Boolean(cached.isRescue) } };
  }

  const ai = pickBrain(brain);
  if (!ai) {
    return { bit: base, frame: { bridge: '', cliffhanger: '', cutReason: '', isRescue } };
  }

  const win = candidateWindow(book, position, targetWords, isRescue);
  const isChapterStart = base.from.para === 0;
  const prevTail = isChapterStart ? '' : lastRead(book, base.from, 280);
  const lastCandEnd = base.from.para + win.candidates.length;
  const nextPreview = win.ch.paras.slice(lastCandEnd, lastCandEnd + 3).join('\n\n').split(/\s+/).slice(0, 200).join(' ');

  const numbered = win.candidates.map((c) => `[${c.offset}] (${c.words}w cumulative) ${c.text.slice(0, 420)}`).join('\n\n');
  const user = `<chapter_title>${win.ch.title.replace(/[<>]/g, ' ')}</chapter_title>
<is_chapter_start>${isChapterStart}</is_chapter_start>
<prev_tail>${prevTail.replace(/[<>]/g, ' ')}</prev_tail>
<allowed_end_offsets>${win.allowedOffsets.join(', ')}</allowed_end_offsets>
<candidate_paragraphs>
${numbered.replace(/[<>]/g, ' ')}
</candidate_paragraphs>
<next_preview>${nextPreview.replace(/[<>]/g, ' ')}</next_preview>`;

  let made = null;
  try {
    made = await ai.chatJson({
      system: BIT_FRAME_SYSTEM,
      user,
      name: 'bit_frame',
      chain: 'heavy',
      maxTokens: 320,
      timeoutMs: 8000,
      schema: {
        type: 'object',
        properties: {
          endParaOffset: { type: 'integer' },
          bridge: { type: 'string' },
          cliffhanger: { type: 'string' },
          cutReason: { type: 'string' },
        },
        required: ['endParaOffset', 'bridge', 'cliffhanger', 'cutReason'],
        additionalProperties: false,
      },
    });
  } catch {
    return { bit: base, frame: { bridge: '', cliffhanger: '', cutReason: '', isRescue } };
  }

  const chosenOffset = win.allowedOffsets.includes(made?.endParaOffset) ? made.endParaOffset : win.defaultOffset;
  const cutParaEnd = base.from.para + chosenOffset + 1;
  const bit = bitFromCut(book, base, win.ch, cutParaEnd);
  const bridge = isChapterStart ? '' : String(made?.bridge ?? '').trim().slice(0, 260);
  const cliffhanger = bit.endsChapter ? '' : String(made?.cliffhanger ?? '').trim().slice(0, 260);
  const cutReason = String(made?.cutReason ?? '').trim().slice(0, 140);

  db.run(
    `INSERT INTO bitFrames (id, bookId, ownerId, fromChapter, fromPara, toChapter, toPara, bridge, cliffhanger, cutReason, isRescue, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(), book.id, sharedOwner, bit.from.chapter, bit.from.para, bit.to.chapter, cutParaEnd, bridge, cliffhanger, cutReason, isRescue ? 1 : 0, now(),
  );
  return { bit, frame: { bridge, cliffhanger, cutReason, isRescue } };
}

const prefetching = new Set();
export function prefetchNextBit({ db, book, afterPosition, targetWords, ownerId = null, brain = null, now = Date.now }) {
  const key = `${book.id}:${ownerId ?? 'shared'}:${afterPosition.chapter}:${afterPosition.para}`;
  if (prefetching.has(key)) return;
  prefetching.add(key);
  getFramedBit({ db, book, position: afterPosition, targetWords, ownerId, isRescue: false, brain, now })
    .catch(() => {})
    .finally(() => prefetching.delete(key));
}

export async function answerPassageQuestion({ book, position, passage, question, brain = null }) {
  const ai = pickBrain(brain);
  if (!ai) return 'I cannot answer right now, but keep reading—it will get clearer!';
  const prior = lastRead(book, position, 450);
  const user = `<book>${book.title.replace(/[<>]/g, ' ')} (${book.kind})</book>
<already_read>${prior.replace(/[<>]/g, ' ')}</already_read>
<selected_passage>${String(passage ?? '').slice(0, 800).replace(/[<>]/g, ' ')}</selected_passage>
<reader_question>${String(question ?? '').slice(0, 300).replace(/[<>]/g, ' ')}</reader_question>`;
  try {
    return await ai.chat({ system: TAP_ASK_SYSTEM, messages: [{ role: 'user', content: user }], maxTokens: 120, timeoutMs: 5000, chain: 'classify' });
  } catch {
    return 'I hit a quick snag—try asking again in a moment!';
  }
}
