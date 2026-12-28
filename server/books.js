export const BIT_WORDS = { start: 450, min: 150, max: 900 };

const PARA_WORDS = 180;
const WORDS_PER_MINUTE = BIT_WORDS.start / 3;
const LEFTOVER = 0.35;
const FRONT_MATTER_WORDS = 50;

export function countWords(text) {
  return text.match(/\S+/g)?.length ?? 0;
}

// Counting every word of a long book on each request would stop the server for everyone, so the counts stay with the parsed book.
const counted = new WeakMap();
function sizesOf(book) {
  if (!counted.has(book)) counted.set(book, book.chapters.map((c) => c.paras.map(countWords)));
  return counted.get(book);
}
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

// All that a list of books needs, without the text. progress() takes it too.
export function coverOf(book) {
  const cover = { ...book, chapters: book.chapters.map(({ title, image }) => ({ title, image })) };
  counted.set(cover, sizesOf(book));
  return cover;
}

const SENTENCE_END = /[।॥?!.…]["'”’)\]»]*$/;
const ABBREVIATION = /^["'“‘(]*(?:Mr|Mrs|Ms|Dr|St|Prof|Rev|Capt|Col|Sr|Jr|No|vs|डॉ|\p{Lu})\.$/u;

function endsSentence(word, next = '') {
  const saidHe = /["'”’]$/.test(word) && /^\p{Ll}/u.test(next);   // “Really?” said he.
  return SENTENCE_END.test(word) && !ABBREVIATION.test(word) && !saidHe;
}

function splitLong(para) {
  const words = para.split(' ');
  const parts = [];
  let at = 0;
  while (words.length - at > PARA_WORDS) {
    let cut = PARA_WORDS;
    while (cut && !endsSentence(words[at + cut - 1], words[at + cut])) cut--;
    parts.push(words.slice(at, at += cut || PARA_WORDS).join(' '));
  }
  return [...parts, words.slice(at).join(' ')];
}

export function toParas(text) {
  return text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)
    .map((block) => block.replace(/(?<=\p{L})-\n\s*(?=\p{Ll})/gu, '-').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .flatMap(splitLong);
}

const COUNT = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen'
  + '|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?'
  + '|एक|दो|तीन|चार|पाँच|पांच|छह|छः|सात|आठ|नौ|दस|ग्यारह|बारह|तेरह|चौदह|पंद्रह|सोलह|सत्रह|अठारह|उन्नीस|बीस';
const CHAPTER = new RegExp(`^(?:chapter|अध्याय|भाग)(?:\\s+|\\s*[-–—:]\\s*)(?:\\d+|[०-९]+|[ivxlc]+|${COUNT})(?![\\p{L}\\p{M}\\p{N}])(.{0,90})$`, 'iu');
const NUMERAL = /^((?:XL|L?X{0,3})(?:IX|IV|V?I{0,3}))(?:\.|[.:)]?\s+(\P{Ll}.{0,80}[^.,;]))?$/u;
const ROMAN = { I: 1, V: 5, X: 10, L: 50 };

// The name printed after "Chapter 4", '' if there is none, null if the line is prose such as "Chapter 4 explains why".
function chapterName(line) {
  const rest = CHAPTER.exec(line)?.[1];
  if (rest === undefined) return null;
  if (/^\s*[.:।—–-]/.test(rest)) return rest.replace(/^[\s.:।—–-]+/, '');
  return /^(?:$|\s+\P{Ll}.*[^.,;?!।]$)/u.test(rest) ? rest.trim() : null;
}

function numeral(line) {
  const [, digits, name = ''] = NUMERAL.exec(line) ?? [];
  if (!digits) return null;
  const n = [...digits].reduce((sum, d, i, all) => sum + (ROMAN[d] < ROMAN[all[i + 1]] ? -ROMAN[d] : ROMAN[d]), 0);
  return { n, name };
}

const nextFilled = (lines, i) => {
  do i++; while (i < lines.length && !lines[i]);
  return i;
};

function findHeadings(lines) {
  const opens = (i) => !lines[i - 1] || SENTENCE_END.test(lines[i - 1]) || chapterName(lines[i - 1]) !== null || numeral(lines[i - 1]);
  const chapters = lines.flatMap((line, i) => {
    const name = chapterName(line);
    return name !== null && opens(i) ? [{ i, name }] : [];
  });
  if (chapters.length) return chapters;

  // A lone "I" is often the word or a drop capital, so a numeral only counts as part of a run: the first I before a II.
  const found = lines.flatMap((line, i) => {
    const it = numeral(line);
    return it && opens(i) && !/^\p{Ll}/u.test(lines[nextFilled(lines, i)] ?? '') ? [{ i, ...it }] : [];
  }).filter(({ n }, k, all) => n !== 1 || all[k - 1]?.n !== 1);
  let last = 0;
  return found.filter(({ n }, k) => {
    const keep = n === 1 ? last !== 1 && found[k + 1]?.n === 2 : !last || n === last + 1;
    if (keep) last = n;
    return keep;
  });
}

// Project Gutenberg wraps its licence around the book. Older files also name who typed it, and say "End of Project Gutenberg's …".
function withoutLicence(text) {
  const book = text
    .replace(/^[\s\S]*?\*\*\* ?START OF TH(?:E|IS) PROJECT GUTENBERG[^*]*\*\*\*(?:\s*Produced by [^\r\n]+(?:\r?\n[^\r\n]+)*)?/i, '')
    .replace(/\*\*\* ?END OF TH(?:E|IS) PROJECT GUTENBERG[\s\S]*$/i, '').trimEnd();
  return book.slice(0, -300) + book.slice(-300).replace(/End of (?:the )?Project Gutenberg[\s\S]*$/i, '');
}

// Word saves plain text with one line for each paragraph and no empty line between them. Most of its lines end a sentence, few wrapped ones do.
function withGaps(text) {
  const lines = text.split('\n').map((line) => line.trim());
  const filled = lines.filter(Boolean);
  const oneLineEach = filled.length > 5 && lines.length - filled.length < filled.length / 5
    && filled.filter((line) => SENTENCE_END.test(line)).length > filled.length / 2;
  return oneLineEach ? filled.join('\n\n') : text;
}

// A long text with no chapters still needs places to start from: equal parts of 3,000 words or a little more, 40 at most.
function toParts(paras) {
  const sizes = paras.map(countWords);
  const total = sum(sizes);
  const count = Math.min(40, Math.floor(total / 3000));
  if (count < 4) return null;
  const parts = Array.from({ length: count }, () => []);
  let words = 0;
  paras.forEach((para, i) => {
    parts[Math.floor(words / total * count)].push(para);
    words += sizes[i];
  });
  return parts.map((part, k) => ({ title: `Part ${k + 1} of ${parts.length}`, paras: part }));
}

const STRUCTURED_HEADING = /^(?:part|module|unit|section|lecture|topic)\s+(?:[a-z0-9ivx]+)(?:\s*[:.—–-]\s*(.+)|\s+(\p{Lu}.+))$/iu;

function cleanHeadingTitle(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').replace(/^[•\-–—*]\s*/, '').replace(/\s*\([^)]{0,60}\)\s*$/, '').trim().slice(0, 72);
}

/**
 * Ensures long uploaded docs (e.g. OCR'd PDFs without "Chapter N" lines) still become
 * a navigable multi-chapter list while keeping EVERY single paragraph verbatim.
 */
export function ensureChapters(chapters, fallbackTitle = 'My book') {
  if (chapters.length >= 2) return chapters;
  const all = chapters[0]?.paras ?? [];
  const totalWords = sum(all.map(countWords));
  if (all.length < 16 || totalWords < 1000) return chapters;

  // 1) First try splitting on structured headings (PART P:, PART A —, MODULE 1:, UNIT 2:, etc.)
  const marks = [];
  all.forEach((p, idx) => {
    const trimmed = p.trim();
    if (trimmed.length >= 4 && trimmed.length <= 105 && STRUCTURED_HEADING.test(trimmed)) {
      marks.push({ idx, title: cleanHeadingTitle(trimmed) });
    }
  });

  let groups = [];
  if (marks.length >= 2) {
    if (marks[0].idx > 0) {
      groups.push({ title: 'Overview & intro', paras: all.slice(0, marks[0].idx) });
    }
    marks.forEach((m, k) => {
      const end = marks[k + 1]?.idx ?? all.length;
      if (end > m.idx) groups.push({ title: m.title || `Part ${k + 1}`, paras: all.slice(m.idx, end) });
    });
  } else {
    groups = [{ title: chapters[0]?.title || fallbackTitle, paras: all }];
  }

  // 2) Subdivide any oversized section (> ~1,400 words) so no single chapter is a giant wall.
  const TARGET = 950;
  const result = [];
  let autoPart = 1;
  for (const g of groups) {
    const gWords = sum(g.paras.map(countWords));
    if (gWords <= 1450 || g.paras.length < 12) {
      result.push(g);
      continue;
    }
    const partsCount = Math.max(2, Math.min(20, Math.round(gWords / TARGET)));
    let cursor = 0;
    for (let k = 0; k < partsCount; k++) {
      const isLast = k === partsCount - 1;
      const targetChunk = gWords / partsCount;
      const slice = [];
      let w = 0;
      while (cursor < g.paras.length && (isLast || w < targetChunk || !slice.length)) {
        slice.push(g.paras[cursor]);
        w += countWords(g.paras[cursor]);
        cursor++;
        if (!isLast && g.paras.length - cursor <= partsCount - k - 1) break;
      }
      if (slice.length) {
        const suffix = groups.length > 1 ? `${g.title} (${k + 1}/${partsCount})` : `Part ${autoPart} of ${partsCount}`;
        autoPart++;
        result.push({ title: suffix.slice(0, 72), paras: slice });
      }
    }
  }
  return result.length >= 2 ? result.map((c) => ({ ...c, image: null })) : chapters;
}

export function textToChapters(text, fallbackTitle) {
  const book = withGaps(withoutLicence(text).replace(/\r\n?/g, '\n'));
  const lines = book.split('\n').map((line) => line.trim());
  const headings = findHeadings(lines);
  const starts = new Set(headings.map((h) => h.i));

  const chapters = headings.map(({ i, name }, k) => {
    let title = lines[i];
    let from = i + 1;
    const sub = nextFilled(lines, i);
    if (!name && !starts.has(sub) && (!lines[sub + 1] || starts.has(sub + 1))
      && /^[\p{Lu}\p{Lo}\p{N}].{0,80}(?<![.,;:?!।…"'”’—-])$/u.test(lines[sub] ?? '')) {
      title = `${title.replace(/[\s.:]+$/, '')}: ${lines[sub]}`;
      from = sub + 1;
    }
    return { title: title.replace(/\s+/g, ' '), paras: toParas(lines.slice(from, headings[k + 1]?.i).join('\n')) };
  }).filter((c) => c.paras.length);   // a heading with nothing under it is a line of the contents page

  if (!chapters.length) {
    const all = toParas(book);
    return toParts(all) ?? (all.length ? [{ title: fallbackTitle, paras: all }] : []);
  }
  const front = toParas(lines.slice(0, headings[0].i).join('\n'));
  if (countWords(front.join(' ')) >= FRONT_MATTER_WORDS) chapters.unshift({ title: 'Before the first chapter', paras: front });
  return chapters;
}

export function nextBit(book, position, targetWords) {
  let { chapter, para } = position;
  while (chapter < book.chapters.length && para >= book.chapters[chapter].paras.length) {
    chapter++;
    para = 0;
  }
  if (chapter >= book.chapters.length) return null;

  const { title, paras } = book.chapters[chapter];
  const sizes = sizesOf(book)[chapter];
  let end = para + 1;
  let words = sizes[para];
  // Stop at whichever paragraph end lands closest to the target.
  while (end < paras.length && Math.abs(words + sizes[end] - targetWords) <= targetWords - words) words += sizes[end++];
  const left = sum(sizes.slice(end));
  if (left < targetWords * LEFTOVER) {
    words += left;
    end = paras.length;
  }

  const endsChapter = end === paras.length;
  const following = book.chapters.findIndex((c, i) => i > chapter && c.paras.length);
  const endsBook = endsChapter && following < 0;
  return {
    from: { chapter, para },
    // After the last bit the chapter stays a real one, so book.chapters[to.chapter] is always safe.
    to: endsChapter && !endsBook ? { chapter: following, para: 0 } : { chapter, para: end },
    chapter, chapterTitle: title, paras: paras.slice(para, end), words, endsChapter, endsBook,
  };
}

const parasBefore = (book, position) => book.chapters.flatMap((c, i) =>
  i < position.chapter ? c.paras : i === position.chapter ? c.paras.slice(0, position.para) : []);

export function progress(book, position) {
  const sizes = sizesOf(book);
  const total = sum(sizes.map(sum));
  const wordsLeft = total - sum(sizes.slice(0, position.chapter).map(sum)) - sum((sizes[position.chapter] ?? []).slice(0, position.para));
  return {
    percent: total ? Math.floor(100 * (total - wordsLeft) / total) : 100,
    wordsLeft,
    minutesLeft: Math.ceil(wordsLeft / WORDS_PER_MINUTE),
  };
}

export function adaptBitWords({ bitWords, finishedStreak }, event) {
  const streak = event === 'finished' ? finishedStreak + 1 : 0;
  const factor = event === 'missed' ? 0.7 : streak >= 3 ? 1.2 : 1;
  return {
    bitWords: Math.min(BIT_WORDS.max, Math.max(BIT_WORDS.min, Math.round(bitWords * factor))),
    finishedStreak: streak % 3,
  };
}

export function lastRead(book, position, words) {
  // Only the end is needed, and splitting a whole long book for it on every turn of a call is slow.
  const before = parasBefore(book, position);
  let from = before.length;
  for (let n = 0; from && n <= words;) n += countWords(before[--from]);
  const all = before.slice(from).join(' ').split(' ');
  const cut = all.length - words;
  if (cut <= 0) return all.join(' ');
  // Start on a whole sentence when that costs less than half of what was asked for.
  const whole = all.findIndex((w, i) => i >= cut && endsSentence(all[i - 1], w));
  return all.slice(whole >= 0 && whole - cut < words / 2 ? whole : cut).join(' ');
}

export function chunkForSpeech(paras, maxChars = 1400) {
  const chunks = [];
  for (const para of paras) {
    const last = chunks.at(-1);
    if (last && last.text.length + 2 + para.length <= maxChars) {
      last.text += `\n\n${para}`;
      last.paraCount++;
    } else {
      chunks.push({ text: para, paraCount: 1 });
    }
  }
  return chunks;
}
