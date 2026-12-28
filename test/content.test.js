import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const booksDir = new URL('../content/books/', import.meta.url);
const publicDir = new URL('../public/', import.meta.url);
const files = readdirSync(booksDir).filter((f) => f.endsWith('.json'));

const words = (s) => s.split(/[\s—]+/).filter(Boolean).length;
const plain = (s) => s.toLowerCase().replace(/[“”„«»"'‘’`]/g, '').replace(/\s+/g, ' ').trim();
const assertText = (value, where) => assert.ok(typeof value === 'string' && value.trim(), `${where} must be text`);
const assertKeys = (object, keys, where) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort(), where);

const hooks = new Map();

// A browser reads a picture file as strict XML: with one tag left open or one bare "&", nothing shows at all.
function svgProblem(svg) {
  const open = [];
  let problem = null;
  const text = svg.replace(/^<\?xml[^>]*\?>|<!--(?:(?!--)[^])*-->/g, '').replace(/<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g, (tag, end, name, attrs, alone) => {
    if (end ? open.pop() !== name : !open.length && !/^<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(tag)) problem ??= `${tag} is out of place`;
    if (!end && !alone) open.push(name);
    const names = attrs.replace(/"[^"]*"|'[^']*'/g, '').match(/[\w:-]+/g) ?? [];
    if (new Set(names).size < names.length) problem ??= `${tag} has the same attribute twice`;
    return '';
  });
  if (open.length) problem ??= `<${open.at(-1)}> is never closed`;
  if (text.includes('<')) problem ??= `not a proper tag: ${text.slice(text.indexOf('<')).slice(0, 60)}`;
  return problem ?? svg.match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);).{0,20}/)?.[0] ?? null;
}

test('every picture is well formed enough to show', () => {
  const svg = (inside) => `<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`;
  assert.equal(svgProblem(svg('<!-- a --><g id="a"><path d="M0 0"/></g><text>a &amp; b</text>')), null);
  for (const bad of ['<g>', '</g>', '<g><path></g></path>', '<g id="a" id="b"/>', '<g id=a/>', '<text>a & b</text>', '<text>a < b</text>', '<g', '<!-- a -- b -->']) {
    assert.ok(svgProblem(svg(bad)), bad);
  }
  assert.ok(svgProblem('<svg><g/></svg>'));
  const pictures = readdirSync(publicDir, { recursive: true }).filter((f) => f.endsWith('.svg')).map((f) => f.replaceAll('\\', '/'));
  assert.ok(pictures.length > 27, `${pictures.length} pictures`);
  for (const file of pictures) assert.equal(svgProblem(readFileSync(new URL(file, publicDir), 'utf8')), null, file);
});

test('both demo books are there', () => {
  for (const file of ['how-to-live.json', 'hound.json']) assert.ok(files.includes(file), `${file} is missing`);
});

for (const file of files) {
  test(file, () => {
    const book = JSON.parse(readFileSync(new URL(file, booksDir), 'utf8'));
    assertKeys(book, ['id', 'title', 'author', 'kind', 'language', 'credit', 'chapters'], 'book fields');
    assert.equal(`${book.id}.json`, file);
    for (const field of ['title', 'author', 'credit']) assertText(book[field], field);
    assert.ok(['fiction', 'nonfiction'].includes(book.kind), 'kind');
    assert.equal(book.language, 'en-IN');
    assert.ok([12, 15].includes(book.chapters.length), `${book.chapters.length} chapters`);

    for (const [i, chapter] of book.chapters.entries()) {
      const where = `chapter ${i + 1}`;
      assertKeys(chapter, ['title', 'image', 'hook', 'hookEvidence', 'summary', 'tryThis', 'askThis', 'paras'], `${where} fields`);
      const [used, unused] = book.kind === 'fiction' ? ['askThis', 'tryThis'] : ['tryThis', 'askThis'];
      for (const field of ['title', 'hook', 'hookEvidence', 'summary', used]) assertText(chapter[field], `${where} ${field}`);
      assert.equal(chapter[unused], null, `${where} ${unused}`);

      assert.ok(words(chapter.hook) < 30, `${where} hook has ${words(chapter.hook)} words`);
      assert.ok(!hooks.has(plain(chapter.hook)), `${where} has the same hook as ${hooks.get(plain(chapter.hook))}`);
      hooks.set(plain(chapter.hook), `${file} ${where}`);

      assert.ok(Array.isArray(chapter.paras) && chapter.paras.length, `${where} has no paragraphs`);
      for (const [j, para] of chapter.paras.entries()) {
        assertText(para, `${where} paragraph ${j + 1}`);
        assert.ok(words(para) <= 180, `${where} paragraph ${j + 1} has ${words(para)} words`);
        assert.doesNotMatch(para, /gutenberg|\be-?(book|text)s?\b|\*\*\*/i, `${where} paragraph ${j + 1}`);
      }
      // One or two common words would "appear" in any chapter, so they prove nothing.
      assert.ok(words(chapter.hookEvidence) >= 3, `${where} hookEvidence is too short`);
      assert.ok(plain(chapter.paras.join(' ')).includes(plain(chapter.hookEvidence)), `${where} hookEvidence is not in the chapter`);

      assertKeys(chapter.image ?? {}, ['src', 'alt', 'credit'], `${where} image fields`);
      for (const field of ['src', 'alt', 'credit']) assertText(chapter.image[field], `${where} image ${field}`);
      assert.ok(chapter.image.src.startsWith(`/img/books/${book.id}/`), `${where} image src`);
      assert.ok(existsSync(new URL(`.${chapter.image.src}`, publicDir)), `${chapter.image.src} is missing`);
    }
  });
}
