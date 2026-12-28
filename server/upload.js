import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import DecodeStream from 'pdf-lib/cjs/core/streams/DecodeStream.js';
import { countWords, textToChapters } from './books.js';
import { hasKey, LANGS, parseDocument } from './sarvam.js';

export class UploadError extends Error {}

const MAX_PAGES = 20;
const MIN_WORDS = 150;
const TYPES = 'Use a PDF, a .txt file, or JPG or PNG photos of the pages.';
export const SWITCHED_OFF = 'Reading PDFs and photos is switched off right now. Add the book as a .txt file instead.';

export function sniff(bytes) {
  const head = bytes.toString('latin1', 0, 1024);
  if (head.includes('%PDF-')) return 'pdf';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (/^ftyp(he[iv]|mif1|msf1)/.test(head.slice(4))) return 'heic';
  // MOBI, older Palm, Topaz and KFX books, and the wrapper Amazon puts around locked ones.
  if (/^(BOOKMOBI|TEXtREAd)$/.test(head.slice(60, 68)) || /^(TPZ|CONT|\xeaDRMION\xee)/.test(head)) return 'kindle';
  if (head.startsWith('PK')) {
    if (bytes.includes('META-INF/rights.xml') || bytes.includes('META-INF/encryption.xml')) return 'locked';
    if (head.includes('application/epub+zip')) return 'epub';
  }
  return 'text';
}

function readText(bytes) {
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
  }
  // Control characters mean a program's file; the tags mean RTF, a web page or XML.
  if (/[\x00-\x08\x0e-\x1a]/.test(text) || /^\s*(\{\\rtf|<!doctype|<html|<\?xml)/i.test(text)) throw new UploadError(`We cannot read this type of file. ${TYPES}`);
  return text;
}

async function cut({ pdf, startPage }) {
  const source = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false, parseSpeed: Infinity });
  if (source.isEncrypted) return { refused: 'This PDF is locked with a password or copy protection, so we cannot read it. Use an unlocked copy, or add photos of the pages.' };
  // pdf-lib makes a list of all pages, and a page list that names itself twice on every level has billions of them.
  let pagesSeen = 0;
  source.catalog.Pages().traverse(() => {
    if (++pagesSeen > 50_000) throw new Error('too many pages');
  });
  const count = source.getPageCount();
  const first = Number(startPage) || 1;
  if (!Number.isInteger(first) || first < 1 || first > count) return { refused: `This PDF has ${count} page${count === 1 ? '' : 's'}. Choose a start page from 1 to ${count}.` };
  const length = Math.min(MAX_PAGES, count - first + 1);
  const part = await PDFDocument.create();
  const pages = await part.copyPages(source, Array.from({ length }, (_, i) => first - 1 + i));
  pages.forEach((p) => part.addPage(p));
  return { bytes: await part.save({ objectsPerTick: Infinity }), first, length, nextPage: first + length <= count ? first + length : null };
}

// A PDF of 2 KB can list billions of pages or unpack to gigabytes, and pdf-lib believes it. So one PDF is cut in a process
// of its own, with a limit on time and memory. A worker thread is not enough: running out of memory there can end the server.
const SELF = fileURLToPath(import.meta.url);
if (process.argv[1] === SELF) {
  const { ensureBuffer } = DecodeStream.default.prototype;
  let unpacked = 0;
  DecodeStream.default.prototype.ensureBuffer = function (size) {
    if (size > this.buffer.length && (unpacked += size) > 128e6) process.exit(1);
    return ensureBuffer.call(this, size);
  };
  process.once('message', async (job) => process.send(await cut(job), () => process.disconnect()));
}

async function cutNow(pdf, startPage) {
  const { promise, resolve, reject } = Promise.withResolvers();
  // Measured: 128 MB cuts a book of 1,000 pages with 50 links on each. Without the second limit the same file takes 80 MB more.
  const child = fork(SELF, { env: {}, execArgv: ['--max-old-space-size=128', '--max-semi-space-size=8'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], timeout: 20_000, killSignal: 'SIGKILL' });
  child.on('message', resolve).on('error', reject).on('disconnect', () => reject(new Error('the PDF is broken, or took too much time or memory')));
  child.send({ pdf, startPage }, (err) => err && reject(err));
  let made;
  try {
    made = await promise;
  } catch (err) {
    throw new UploadError('This PDF looks damaged. Open it, save a new copy, and add that one.', { cause: err });
  }
  if (made.refused) throw new UploadError(made.refused);
  return made;
}

// One PDF at a time, so that the memory of these processes never adds up.
let lastCut = Promise.resolve();
function cutPdf(pdf, startPage) {
  const made = lastCut.then(() => cutNow(pdf, startPage));
  lastCut = made.then(() => {}, () => {});
  return made;
}

// Page furniture is not part of the book. Text for pictures is a model's description, and tables come back as HTML.
const SKIP = /^((page.?)?(header|footer|number)|footnote|folio|image|photograph|chart|diagram|advertisement|table)/i;
const TITLE = /title|headline/i;
const SENTENCE_END = /[.?!।॥…:]["'”’»)\]]*$/;

function pagesToText(pages) {
  const parts = [];
  let last = null;
  for (const { page, blocks } of pages) {
    for (const { text, tag } of blocks) {
      if (SKIP.test(tag) || !text.trim()) continue;
      const block = { text: text.trim(), page, title: TITLE.test(tag) };
      // A missing page in between means the two halves do not belong together.
      if (last && page === last.page + 1 && !block.title && !last.title && !SENTENCE_END.test(last.text)) {
        const hyphenated = /\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(block.text);
        last.text = hyphenated ? last.text.slice(0, -1) + block.text : `${last.text} ${block.text}`;
        last.page = page;
      } else {
        parts.push(block);
        last = block;
      }
    }
    // A page that holds only a picture was still read, so a sentence may run past it.
    if (last && blocks.length) last.page = page;
  }
  return parts.map((p) => p.text).join('\n\n');
}

async function scan(files, language) {
  if (!hasKey()) throw new UploadError(SWITCHED_OFF);
  try {
    return await parseDocument(files, { language });
  } catch (err) {
    console.error(err.message); // safe to log: it never holds the pages
    let message = 'We could not read these pages just now. Try again in a minute.';
    if ([401, 402, 403].includes(err.status)) message = SWITCHED_OFF;
    else if (err.status === 413 || err.code === 'DOCUMENT_TOO_LARGE') message = 'These pages are too large to read. Try smaller photos or fewer pages.';
    else if (['DOCUMENT_UNREADABLE', 'OCR_FAILED', 'INPUT_INVALID', 'INPUT_TYPE_UNSUPPORTED'].includes(err.code)) message = 'We could not make out the words on these pages. Try a clearer copy, or photos in better light.';
    throw new UploadError(message, { cause: err });
  }
}

// The form opens on English, and an English voice cannot say Hindi letters. Latin letters prove nothing: they can be Hindi typed in Roman.
const SCRIPTS = { Devanagari: 'hi-IN', Bengali: 'bn-IN', Gujarati: 'gu-IN', Kannada: 'kn-IN', Malayalam: 'ml-IN', Oriya: 'od-IN', Gurmukhi: 'pa-IN', Tamil: 'ta-IN', Telugu: 'te-IN' };
function languageOf(text, chosen) {
  const middle = Math.floor(text.length / 2);
  const letters = text.slice(middle, middle + 5000).match(/\p{L}/gu) ?? [];
  const script = Object.keys(SCRIPTS).find((name) => letters.filter((l) => new RegExp(`\\p{Script=${name}}`, 'u').test(l)).length > letters.length / 2);
  return !script || (script === 'Devanagari' && chosen === 'mr-IN') ? chosen : SCRIPTS[script];
}

// onPages(count) is called just before pages are sent to be read, which is what costs money.
export async function importUpload({ files, title, author, kind, startPage = 1, language = 'en-IN', onPages }) {
  if (!files?.length) throw new UploadError(`Choose a file first. ${TYPES}`);
  if (kind !== 'fiction' && kind !== 'nonfiction') throw new UploadError('Tell us if this book is fiction or nonfiction.');
  if (!LANGS.some((l) => l.id === language && l.id === l.tts)) throw new UploadError('Choose the language the book is written in.');

  const read = files.map(({ bytes }) => ({ bytes, type: sniff(bytes) }));
  const types = new Set(read.map((f) => f.type));
  if (types.has('kindle')) throw new UploadError('This is a Kindle file, and we cannot open those. Use a PDF or .txt copy, or add photos of the pages.');
  if (types.has('locked')) throw new UploadError('This e-book is locked by its seller, so we cannot open it. Use a PDF or .txt copy, or add photos of the pages.');
  if (types.has('heic')) throw new UploadError('This photo is in Apple\'s HEIC format, which we cannot read. On your iPhone, share it as a JPEG or take a screenshot of it. To avoid this next time, set Camera > Formats to Most Compatible.');
  if (types.has('epub')) throw new UploadError(`We cannot read EPUB files yet. ${TYPES}`);

  let text;
  let partial = null;
  let missing = [];
  // Pages Sarvam could not read are not in its answer. `first` turns their place in the cut into the page number the reader knows.
  const readPages = async (sent, count, first) => {
    onPages?.(count);
    const pages = await scan(sent, language);
    missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !pages.some((p) => p.page === n)).map((n) => first - 1 + n);
    return pagesToText(pages);
  };
  if (types.has('text')) {
    const texts = read.map((f) => (f.type === 'text' ? readText(f.bytes) : ''));
    if (read.length > 1) throw new UploadError('Add one .txt file at a time.');
    text = texts[0];
  } else if (types.has('pdf')) {
    if (read.length > 1) throw new UploadError('Add one PDF at a time, without photos.');
    const { bytes, first, length, nextPage } = await cutPdf(read[0].bytes, startPage);
    if (nextPage) partial = { nextPage };
    text = await readPages([{ mime: 'application/pdf', bytes }], length, first);
  } else {
    if (read.length > MAX_PAGES) throw new UploadError(`Add up to ${MAX_PAGES} photos at a time.`);
    partial = { nextPage: null };
    text = await readPages(read.map((f) => ({ mime: f.type, bytes: f.bytes })), read.length, 1);
  }

  const name = String(title ?? '').trim() || 'My book';
  const chapters = textToChapters(text, name);
  const body = chapters.flatMap((c) => c.paras).join(' ');
  const words = countWords(body);
  if (!words) throw new UploadError('We found no words in this file. If it is a scan, try clearer photos of the pages.');
  if (words < MIN_WORDS) throw new UploadError(`We found only ${words} words, which is too little for one sitting. Add at least ${MIN_WORDS} words.`);

  return { title: name, author: String(author ?? '').trim(), kind, language: languageOf(body, language), credit: 'Your upload', chapters, partial, missing };
}
