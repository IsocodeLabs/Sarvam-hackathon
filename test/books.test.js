import test from 'node:test';
import assert from 'node:assert/strict';
import { BIT_WORDS, adaptBitWords, chunkForSpeech, countWords, coverOf, ensureChapters, lastRead, nextBit, progress, textToChapters, toParas } from '../server/books.js';

const run = (n, word = 'word') => Array(n).fill(word).join(' ');
const sentence = (n, word) => `${run(n, word)}.`;
const bookOf = (...chapters) => ({ chapters: chapters.map((sizes, i) => ({ title: `C${i + 1}`, paras: sizes.map((n, j) => sentence(n, `c${i}p${j}`)) })) });

test('countWords', () => {
  assert.equal(countWords('  one two\nthree\t'), 3);
  assert.equal(countWords('कल सुबह आठ बजे'), 4);
  assert.equal(countWords(' \n '), 0);
});

test('toParas joins hard line breaks and keeps paragraphs apart', () => {
  assert.deepEqual(toParas('It was a dark\r\nand stormy night.\r\n\r\n  \r\nThe well-\nknown rain   fell.\n\n\n'), ['It was a dark and stormy night.', 'The well-known rain fell.']);
  assert.deepEqual(toParas(' \n\n '), []);
});

test('toParas splits a long paragraph at a sentence end, and loses no word', () => {
  const text = [sentence(100, 'a'), sentence(70, 'b'), sentence(50, 'c')].join(' ');
  assert.deepEqual(toParas(text), [`${sentence(100, 'a')} ${sentence(70, 'b')}`, sentence(50, 'c')]);
  assert.equal(toParas(sentence(180)).length, 1);
});

test('toParas cuts a paragraph with no sentence ends at 180 words', () => {
  const paras = toParas(run(400));
  assert.deepEqual(paras.map(countWords), [180, 180, 40]);
  assert.equal(paras.join(' '), run(400));
});

test('toParas understands danda, closing quotes and abbreviations', () => {
  const hindi = `${run(100, 'शब्द')}। ${run(100, 'बात')}॥ ${run(20, 'अंत')} ।`;
  assert.deepEqual(toParas(hindi).map(countWords), [100, 121]);
  assert.match(toParas(hindi)[0], /।$/);
  assert.deepEqual(toParas(`${run(100)}!” Then ${run(49)} Mr. ${run(80)}`).map(countWords), [100, 131], 'not after "Mr."');
  assert.deepEqual(toParas(`${run(90)}. “${run(60)}?” said he. ${run(80)}`).map(countWords), [152, 80], 'not before "said he"');
});

const body = (name) => `${name} text begins here and it runs on for a while.\n\nAnd this is the second paragraph.`;

test('five megabytes in one paragraph do not freeze the server', () => {
  const started = performance.now();
  for (const text of ['word another ', 'It was so. ', 'नदी किनारे\n', 'a', 'End of Project Gutenberg ']) {
    const size = Math.floor(5e6 / Buffer.byteLength(text));
    assert.ok(textToChapters(text.repeat(size), 'x').length);
  }
  assert.ok(performance.now() - started < 5000);
});

test('textToChapters leaves out the licence around a Project Gutenberg book', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = `The Project Gutenberg eBook of A Tale\n\nThis eBook is for the use of anyone anywhere.\n\n*** START OF THE PROJECT GUTENBERG EBOOK A TALE\nWITH A LONG NAME ***\n\nProduced by Someone.\nHTML by Another.\n\nChapter 1\n\n${body('First')}\n\nEnd of the Project Gutenberg EBook of A Tale,\nby Someone\n\n*** END OF THE PROJECT GUTENBERG EBOOK A TALE ***\n\nSection 1. General terms.`;
    assert.deepEqual(textToChapters(text.replaceAll('\n', eol), 'x'), [{ title: 'Chapter 1', paras: toParas(body('First')) }]);
  }
  const about = 'Project Gutenberg is a library. *** The end of it is not near.';
  assert.deepEqual(textToChapters(about, 'x')[0].paras, [about], 'a book that only speaks of it stays whole');
});

test('textToChapters finds the usual headings', () => {
  for (const heads of [
    ['CHAPTER 1', 'CHAPTER 2'], ['CHAPTER I.', 'CHAPTER II.'], ['Chapter One', 'Chapter Twenty-One'], ['Chapter 1', 'chapter 2'],
    ['I', 'II'], ['I.', 'II.'], ['IV', 'V'], ['अध्याय 1', 'अध्याय 2'], ['अध्याय २', 'अध्याय ३'], ['अध्याय एक', 'अध्याय दो'],
  ]) {
    const chapters = textToChapters(`${heads[0]}\n\n${body('First')}\n\n${heads[1]}\n\n${body('Second')}`, 'My book');
    assert.deepEqual(chapters.map((c) => c.title), heads);
    assert.deepEqual(chapters.map((c) => c.paras.length), [2, 2], heads[0]);
    assert.match(chapters[1].paras[0], /^Second text/);
  }
});

test('textToChapters takes the name from the same line or the next one', () => {
  const titles = (text) => textToChapters(text, 'My book').map((c) => c.title);
  assert.deepEqual(titles(`Chapter 1.\nMr. Sherlock Holmes\n\n\n${body('Mr.')}\n\nCHAPTER 2. Loomings.\n\n${body('Call')}`), ['Chapter 1: Mr. Sherlock Holmes', 'CHAPTER 2. Loomings.']);
  assert.deepEqual(titles(`I\n\nTHE DAILY MIRACLE\n\n${body('Yes')}\n\nII\n\nTHE DESIRE\n\n${body('But')}`), ['I: THE DAILY MIRACLE', 'II: THE DESIRE']);
  assert.deepEqual(titles(`I. A Scandal in Bohemia\n\n${body('To')}\n\nII. The Red-Headed League\n\n${body('I had')}`), ['I. A Scandal in Bohemia', 'II. The Red-Headed League']);
});

test('textToChapters skips the contents page and a short title page', () => {
  const text = `My Book\n\nby Someone\n\nContents\n\n Chapter 1 The Start\n Chapter 2 The End\n\n\nChapter 1\nThe Start\n\n${body('First')}\n\nChapter 2\nThe End\n\n${body('Second')}`;
  const chapters = textToChapters(text, 'My book');
  assert.deepEqual(chapters.map((c) => c.title), ['Chapter 1: The Start', 'Chapter 2: The End']);
  assert.match(chapters[0].paras[0], /^First/);

  const names = ['A Fairly Long Name', 'Another Quite Long Name', 'The Third Name'];
  const long = Array.from({ length: 5 }, () => names).flat();
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];
  const book = `CONTENTS\n\n${roman.map((n, i) => `${n} ${long[i]}`).join('\n')}\n\n${roman.map((n) => `${n}\n\n${body(n)}`).join('\n\n')}`;
  assert.deepEqual(textToChapters(book, 'My book').map((c) => c.title), roman);
});

test('textToChapters keeps real text that comes before the first heading', () => {
  const chapters = textToChapters(`${sentence(80)}\n\nChapter 5\n\n${body('Fifth')}`, 'My book');
  assert.deepEqual(chapters.map((c) => c.title), ['Before the first chapter', 'Chapter 5']);
});

test('textToChapters finds headings with a dash, Hindi parts and big numbers in words', () => {
  for (const heads of [['अध्याय - 1', 'अध्याय - 2'], ['अध्याय-1', 'अध्याय-2'], ['अध्याय — 1', 'अध्याय — 2'], ['भाग 1', 'भाग 2'], ['CHAPTER - 1', 'CHAPTER - 2'], ['Chapter-1', 'Chapter-2'], ['Chapter Fifty-Nine', 'Chapter Sixty', 'Chapter Sixty-One', 'Chapter Ninety-Nine']]) {
    const text = heads.map((head, i) => `${head}\n\n${body(`H${i}`)}`).join('\n\n');
    assert.deepEqual(textToChapters(text, 'x').map((c) => c.title), heads);
  }
  assert.equal(textToChapters('भाग लेना ज़रूरी है।\n\nसब ने कहा।', 'x').length, 1, 'the word for "take part" is not a heading');
});

test('a long text without chapters is cut into parts, and loses no paragraph', () => {
  const text = Array.from({ length: 400 }, (_, i) => `Number ${i}. ${sentence(60)}`);
  const parts = textToChapters(text.join('\n\n'), 'My book');
  assert.equal(parts.length, 8, '24,800 words');
  for (const { paras } of parts) assert.ok(countWords(paras.join(' ')) > 2900, 'no scrap at the end');
  assert.deepEqual([parts[0].title, parts.at(-1).title], [`Part 1 of ${parts.length}`, `Part ${parts.length} of ${parts.length}`]);
  assert.deepEqual(parts.flatMap((p) => p.paras), textToChapters(text.slice(0, 100).join('\n\n'), 'x')[0].paras.concat(parts.flatMap((p) => p.paras).slice(100)));
  assert.equal(parts.flatMap((p) => p.paras).length, 400);
});

test('a text with one line for each paragraph keeps its paragraphs', () => {
  const lines = Array.from({ length: 12 }, (_, i) => `Line ${i} ${sentence(30)}`);
  assert.deepEqual(textToChapters(['Chapter 1', ...lines].join('\r\n'), 'x')[0].paras.length, 12);
  assert.equal(textToChapters(['Chapter 1', '', ...lines, '', ''].join('\n'), 'x')[0].paras.length, 12, 'an empty line around the heading changes nothing');
  const talk = Array.from({ length: 12 }, (_, i) => `“Is it ${i}?” he said.`);
  assert.deepEqual(textToChapters(talk.join('\n'), 'x')[0].paras, talk, 'short lines of talk');
  const wrapped = Array.from({ length: 12 }, (_, i) => `${run(25)}${i % 4 ? '' : '.'}`);
  assert.equal(textToChapters(wrapped.join('\n'), 'x')[0].paras.length, 2, 'long wrapped lines are not paragraphs');
});

test('textToChapters does not take the word "I" or prose for a heading', () => {
  const same = (text) => {
    const chapters = textToChapters(text, 'My book');
    assert.deepEqual(chapters.map((c) => c.title), ['My book'], text);
    return chapters[0].paras;
  };
  assert.deepEqual(same('Who did it?\n\nI\n\nThat was all he said.'), ['Who did it?', 'I', 'That was all he said.']);
  same('I\n\nt was the best of times.\n\nII was not a word he knew.');
  same('He asked, and\nI\nsaid nothing. Then\nII\nwas on the door.');
  same('As I said in\nChapter 4 Holmes went out\nand never came back.');
  same('Chapter 4 explains the plan.\n\nThe plan was good.');
  const between = `III\n\n${body('Third')}\n\nWho was it?\n\nI\n\nNobody spoke.\n\nIV\n\n${body('Fourth')}`;
  assert.deepEqual(textToChapters(between, 'x').map((c) => c.title), ['III', 'IV']);
});

test('textToChapters restarts numerals in a second part', () => {
  const text = ['I', 'II', 'III', 'I', 'II'].map((n, i) => `${n}\n\n${body(`Part${i}`)}`).join('\n\n');
  assert.deepEqual(textToChapters(text, 'x').map((c) => c.title), ['I', 'II', 'III', 'I', 'II']);
});

test('textToChapters with one chapter, no heading, and nothing at all', () => {
  assert.deepEqual(textToChapters('Chapter 1\n\nOnly this one.\n\nAnd its end.', 'x'), [{ title: 'Chapter 1', paras: ['Only this one.', 'And its end.'] }]);
  assert.deepEqual(textToChapters('Just some text.', 'My book'), [{ title: 'My book', paras: ['Just some text.'] }]);
  assert.deepEqual(textToChapters('Chapter 1\n\nHello there', 'x')[0].paras, ['Chapter 1', 'Hello there'], 'no words are lost');
  assert.deepEqual(textToChapters(' \n ', 'x'), []);
});

test('nextBit lands near the target and stops at the chapter', () => {
  const book = bookOf([150, 150, 150, 150, 150, 150], [100]);
  const bit = nextBit(book, { chapter: 0, para: 0 }, 450);
  assert.deepEqual({ ...bit, paras: bit.paras.length }, {
    from: { chapter: 0, para: 0 }, to: { chapter: 0, para: 3 }, chapter: 0, chapterTitle: 'C1', paras: 3, words: 450, endsChapter: false, endsBook: false,
  });
  const second = nextBit(book, bit.to, 450);
  assert.deepEqual([second.words, second.to, second.endsChapter, second.endsBook], [450, { chapter: 1, para: 0 }, true, false]);
  assert.equal(nextBit(book, { chapter: 0, para: 0 }, 100).paras.length, 1, 'always at least one paragraph');
});

test('nextBit absorbs a leftover under 35% of the target', () => {
  assert.equal(nextBit(bookOf([150, 150, 150, 157]), { chapter: 0, para: 0 }, 450).words, 607);
  assert.equal(nextBit(bookOf([150, 150, 150, 158]), { chapter: 0, para: 0 }, 450).words, 450);
  assert.equal(nextBit(bookOf([150, 150, 150, 50, 50, 50]), { chapter: 0, para: 0 }, 450).words, 600, 'several short ones');
});

test('nextBit at the end of the book', () => {
  const book = bookOf([100], [100, 50]);
  const last = nextBit(book, { chapter: 1, para: 0 }, 450);
  assert.deepEqual([last.words, last.endsChapter, last.endsBook, last.to], [150, true, true, { chapter: 1, para: 2 }]);
  assert.equal(nextBit(book, last.to, 450), null);
  assert.equal(nextBit(book, { chapter: 2, para: 0 }, 450), null);
  assert.equal(nextBit({ chapters: [] }, { chapter: 0, para: 0 }, 450), null);
  assert.deepEqual(nextBit(book, { chapter: 0, para: 1 }, 450).from, { chapter: 1, para: 0 }, 'a place at the end of a chapter means the next one');
  const gap = bookOf([100], [], [100], []);
  assert.deepEqual(nextBit(gap, { chapter: 0, para: 0 }, 450).to, { chapter: 2, para: 0 });
  assert.equal(nextBit(gap, { chapter: 2, para: 0 }, 450).endsBook, true);
});

test('reading bit by bit covers every paragraph once', () => {
  const book = bookOf([170, 20, 90, 180, 60, 5, 130, 44], [12], [180, 180, 180]);
  for (const target of [BIT_WORDS.min, 300, BIT_WORDS.start, BIT_WORDS.max]) {
    const seen = [];
    let words = 0;
    for (let at = { chapter: 0, para: 0 }, bit; (bit = nextBit(book, at, target)); at = bit.to) {
      seen.push(...bit.paras);
      words += bit.words;
      assert.equal(progress(book, bit.to).wordsLeft, countWords(book.chapters.flatMap((c) => c.paras).join(' ')) - words);
    }
    assert.deepEqual(seen, book.chapters.flatMap((c) => c.paras), `target ${target}`);
  }
});

test('progress', () => {
  const book = bookOf([150, 150], [300]);
  assert.deepEqual(progress(book, { chapter: 0, para: 0 }), { percent: 0, wordsLeft: 600, minutesLeft: 4 });
  assert.deepEqual(progress(book, { chapter: 0, para: 1 }), { percent: 25, wordsLeft: 450, minutesLeft: 3 });
  assert.deepEqual(progress(book, { chapter: 1, para: 1 }), { percent: 100, wordsLeft: 0, minutesLeft: 0 });
  assert.equal(progress(bookOf([999], [1]), { chapter: 1, para: 0 }).percent, 99, '100 only when it is really finished');
});

test('the words of a book are counted once, and only its end is looked at for the last pages', () => {
  let looked = 0;
  const para = { match: () => { looked++; return Array(10); }, toString: () => run(10) };
  const book = { title: 'B', chapters: Array.from({ length: 100 }, () => ({ title: 'C', image: null, paras: Array(10).fill(para) })) };
  const place = { chapter: 50, para: 5 };
  const first = progress(book, place);
  assert.deepEqual([first.wordsLeft, looked], [4950, 1000]);
  nextBit(book, place, 450);
  assert.deepEqual(progress(coverOf(book), place), first);
  assert.deepEqual(coverOf(book), { title: 'B', chapters: Array(100).fill({ title: 'C', image: null }) });
  assert.equal(looked, 1000);
  assert.equal(countWords(lastRead(book, place, 50)), 50);
  assert.ok(looked < 1010, String(looked));
});

test('adaptBitWords grows after 3 in a row, shrinks on a miss, stays in range', () => {
  let state = { bitWords: 450, finishedStreak: 0 };
  const sizes = [1, 2, 3, 4, 5, 6].map(() => (state = adaptBitWords(state, 'finished')).bitWords);
  assert.deepEqual(sizes, [450, 450, 540, 540, 540, 648]);
  assert.deepEqual(adaptBitWords({ bitWords: 450, finishedStreak: 2 }, 'missed'), { bitWords: 315, finishedStreak: 0 });
  assert.equal(adaptBitWords({ bitWords: 160, finishedStreak: 0 }, 'missed').bitWords, BIT_WORDS.min);
  assert.equal(adaptBitWords({ bitWords: 880, finishedStreak: 2 }, 'finished').bitWords, BIT_WORDS.max);
});

test('lastRead', () => {
  const book = { chapters: [{ paras: ['One two three.', 'Four five six.'] }, { paras: ['Seven eight nine.', 'Not read yet.'] }] };
  assert.equal(lastRead(book, { chapter: 0, para: 0 }, 50), '');
  assert.equal(lastRead(book, { chapter: 0, para: 1 }, 50), 'One two three.');
  assert.equal(lastRead(book, { chapter: 1, para: 1 }, 6), 'Four five six. Seven eight nine.', 'reaches into the previous chapter');
  assert.equal(lastRead(book, { chapter: 1, para: 0 }, 50), 'One two three. Four five six.');
  assert.equal(lastRead(book, { chapter: 1, para: 1 }, 7), 'Four five six. Seven eight nine.', 'starts on a whole sentence');
  assert.equal(countWords(lastRead(bookOf([170, 170]), { chapter: 0, para: 2 }, 100)), 100, 'never more than asked, even inside one long sentence');
});

test('chunkForSpeech keeps whole paragraphs under the limit', () => {
  const paras = ['a'.repeat(600), 'b'.repeat(600), 'c'.repeat(300), 'd'.repeat(1500), 'e'];
  const chunks = chunkForSpeech(paras);
  assert.deepEqual(chunks.map((c) => [c.text.length, c.paraCount]), [[1202, 2], [300, 1], [1500, 1], [1, 1]]);
  assert.equal(chunks.map((c) => c.text).join('\n\n'), paras.join('\n\n'));
  assert.equal(chunkForSpeech(['x'.repeat(699), 'y'.repeat(699)]).length, 1, 'exactly 1400');
  assert.deepEqual(chunkForSpeech([]), []);
});

test('ensureChapters splits long single-chapter uploads on structured headings without losing paragraphs', () => {
  const paras = [
    'Intro overview paragraph. '.repeat(8).trim(),
    ...Array.from({ length: 12 }, () => 'General intro sentence here. '.repeat(12).trim()),
    'MODULE 1: Combustion basics',
    ...Array.from({ length: 12 }, () => 'Combustion explanation sentence. '.repeat(12).trim()),
    'MODULE 2: Fuels and properties',
    ...Array.from({ length: 12 }, () => 'Fuel properties sentence. '.repeat(12).trim()),
  ];
  const split = ensureChapters([{ title: 'Uploaded File', paras }], 'Uploaded File');
  assert.ok(split.length >= 3);
  assert.equal(split.flatMap((c) => c.paras).length, paras.length);
  assert.ok(split.some((c) => /MODULE 1/i.test(c.title)));
  assert.ok(split.some((c) => /MODULE 2/i.test(c.title)));
});
