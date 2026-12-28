import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export class SarvamError extends Error {
  constructor(message, { status = 0, code = 'unknown' } = {}) {
    super(message);
    this.name = 'SarvamError';
    this.status = status;
    this.code = code;
  }
}

// Every "friend" is a woman's voice except Punjabi, where the only conversational voice is a man's.
// Bengali, Gujarati and Malayalam have no narration voice yet, so their second conversational voice reads the book.
export const LANGS = [
  { id: 'hinglish', label: 'Hinglish', tts: 'hi-IN', friend: 'simran_enhi_companion', book: 'roopa_hi_narration' },
  { id: 'hi-IN', label: 'हिन्दी', tts: 'hi-IN', friend: 'shalini_hi_companion', book: 'roopa_hi_narration' },
  { id: 'en-IN', label: 'English', tts: 'en-IN', friend: 'aparna_en_companion', book: 'shubh_en_audiobook' },
  { id: 'bn-IN', label: 'বাংলা', tts: 'bn-IN', friend: 'roopa_bn_conversational', book: 'arnab_bn_conversation' },
  { id: 'gu-IN', label: 'ગુજરાતી', tts: 'gu-IN', friend: 'pooja_gu_conversational', book: 'bhavik_gu_conversation' },
  { id: 'kn-IN', label: 'ಕನ್ನಡ', tts: 'kn-IN', friend: 'chaitra_kn_conversation', book: 'prajwal_kn_narration' },
  { id: 'ml-IN', label: 'മലയാളം', tts: 'ml-IN', friend: 'anagha_ml_companion', book: 'midhun_ml_companion' },
  { id: 'mr-IN', label: 'मराठी', tts: 'mr-IN', friend: 'ishita_mr_conversational', book: 'soham_mr_narration' },
  { id: 'od-IN', label: 'ଓଡ଼ିଆ', tts: 'od-IN', friend: 'rashmita_or_companion', book: 'debasish_or_narration' },
  { id: 'pa-IN', label: 'ਪੰਜਾਬੀ', tts: 'pa-IN', friend: 'anand_pa_conversation', book: 'harpreet_pa_narration' },
  { id: 'ta-IN', label: 'தமிழ்', tts: 'ta-IN', friend: 'nila_ta_customer', book: 'gokul_ta_narration' },
  { id: 'te-IN', label: 'తెలుగు', tts: 'te-IN', friend: 'sravani_te_companion', book: 'raviteja_te_narration' },
];

let spend = () => {};
export function onSpend(fn) {
  spend = fn;
}

export function hasKey() {
  return Boolean(process.env.SARVAM_API_KEY?.trim());
}

// Pay-as-you-go list prices in rupees, before GST.
// shortcut: the two chat prices are introductory until 31 December 2026, check the price list after that.
const PRICE = { chatIn: 10 / 1e6, chatOut: 25 / 1e6, prismIn: 4 / 1e6, sttSecond: 0.49 / 60, ttsChar: 2 / 1000, translateChar: 2 / 1000, page: 0.5 };
const RETRY = new Set([429, 502, 503]);
const REFUSED = new Set([401, 402, 403]); // a wrong key or no credits, and Document AI answers 401 where the others answer 403

let refusedAt = -Infinity;
export function isRefused() {
  return Date.now() - refusedAt < 60_000;
}
let works = null;
// False from a refusal until speech works again, null when nobody knows: nothing was spoken since the start, or the last try failed.
export function keyWorks() {
  return works;
}

async function request(path, { method = 'POST', json, form, headers, timeoutMs = 10_000, signal = AbortSignal.timeout(timeoutMs), raw = false }) {
  if (!hasKey()) throw new SarvamError('Sarvam: no API key is set', { status: 403, code: 'no_key' });
  const key = process.env.SARVAM_API_KEY.trim();
  const fail = (status, code) => new SarvamError(`Sarvam ${method} ${path} failed: ${status || ''} ${code}`, { status, code });
  const refused = () => {
    refusedAt = Date.now();
    works = false;
  };
  // A shortened key copied with its "…" cannot even be sent.
  if (/[^!-~]/.test(key)) {
    refused();
    throw fail(403, 'bad_key_format');
  }
  const url = (process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai').replace(/\/+$/, '') + path;
  const init = {
    method,
    signal,
    headers: { 'api-subscription-key': key, ...(json && { 'content-type': 'application/json' }), ...headers },
    body: json ? JSON.stringify(json) : form,
  };
  const startedAt = Date.now();
  try {
    let res = await fetch(url, init);
    if (RETRY.has(res.status)) {
      await res.body?.cancel();
      await sleep(400, undefined, { signal });
      res = await fetch(url, init);
    }
    if (res.ok) {
      // Only speech proves that a call would be heard, and an answer to something sent before the refusal is old news.
      if (path.startsWith('/text-to-speech') && startedAt >= refusedAt) works = true;
      return raw ? res : await res.json();
    }
    if (REFUSED.has(res.status)) refused();
    // Only the code is kept: the server's message can quote the text we sent.
    const body = await res.json().catch(() => null);
    const code = body?.error?.code ?? body?.code; // Document AI has it at the top
    throw fail(res.status, /^[\w-]{1,60}$/.test(code ?? '') ? code : 'http_error');
  } catch (err) {
    if (works && path.startsWith('/text-to-speech')) works = null;
    if (err instanceof SarvamError) throw err;
    if (signal.aborted) throw fail(0, 'timeout');
    throw fail(0, err instanceof SyntaxError ? 'bad_response' : 'network_error');
  }
}

async function complete(body, timeoutMs) {
  const res = await request('/v2/chat/completions', { json: body, timeoutMs });
  spend((res.usage?.prompt_tokens ?? 0) * PRICE.chatIn + (res.usage?.completion_tokens ?? 0) * PRICE.chatOut);
  const { message, finish_reason } = res.choices?.[0] ?? {};
  return { content: message?.content?.trim() ?? '', cutShort: finish_reason === 'length' };
}

export async function chat({ system, messages, maxTokens = 160, temperature = 0.4, timeoutMs = 6000 }) {
  const { content, cutShort } = await complete(
    { model: 'sarvam-105b-conversations', messages: [{ role: 'system', content: system }, ...messages], max_tokens: maxTokens, temperature },
    timeoutMs,
  );
  // This is spoken aloud, so a reply that hit the token limit ends at its last full sentence.
  const text = cutShort ? content.slice(0, content.search(/[.?!।][^.?!।]*$/) + 1) : content;
  if (!text) throw new SarvamError('Sarvam chat returned no usable text', { code: 'empty' });
  return text;
}

export async function chatJson({ system, user, name, schema, maxTokens = 700, timeoutMs = 20_000 }) {
  const { content } = await complete(
    {
      model: 'sarvam-105b',
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      reasoning_effort: null,
      // The model page says null turns reasoning off; if v2 ever reads it as "default", reasoning eats this budget first.
      max_tokens: maxTokens + 2000,
      temperature: 0.2,
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
    },
    timeoutMs,
  );
  try {
    return JSON.parse(content);
  } catch {
    throw new SarvamError('Sarvam chat returned invalid JSON', { code: 'bad_json' });
  }
}

export async function decide({ state, questions, timeoutMs = 4000 }) {
  const res = await request('/v2/systemone', { json: { model: 'sarvam-prism', state, questions }, timeoutMs });
  spend((res.usage?.input_tokens ?? 0) * PRICE.prismIn);
  return res.answers;
}

export async function transcribe(bytes, { mime = 'audio/wav', lang = 'en-IN', keyterms = [], timeoutMs = 8000 } = {}) {
  const form = new FormData();
  form.set('file', new Blob([bytes], { type: mime }), 'clip');
  form.set('model', 'saaras:v4');
  form.set('mode', 'codemix');
  // Left to guess, Saaras writes some Hindi in Punjabi or Gujarati letters. English speakers here mix languages, so theirs stays open.
  form.set('language_code', lang === 'en-IN' ? 'unknown' : LANGS.find((l) => l.id === lang).tts);
  const terms = keyterms.map((t) => t.slice(0, 64)).slice(0, 50);
  if (terms.length) form.set('keyterms', JSON.stringify(terms));
  const res = await request('/speech-to-text', { form, timeoutMs });
  // Bytes 28-31 of a WAV file hold its bytes per second; other formats are priced as 32 kbit/s.
  // The header comes from the visitor, so it is kept within what a real clip can be. Sarvam takes at most 30 seconds.
  const buf = Buffer.from(bytes);
  const perSecond = buf.toString('latin1', 0, 4) === 'RIFF' && buf.length >= 32 ? Math.min(32_000, Math.max(4000, buf.readUInt32LE(28))) : 4000;
  spend(Math.min(30, buf.length / perSecond) * PRICE.sttSecond);
  return { text: res.transcript?.trim() ?? '', languageCode: res.language_code ?? null };
}

export async function speakStream({ text, lang, voice }) {
  const { tts, [voice]: speaker } = LANGS.find((l) => l.id === lang);
  // Only each wait for Sarvam is short: the audio itself may be read as slowly as it is played.
  const silent = new AbortController();
  const inTime = async (work) => {
    const timer = setTimeout(() => silent.abort(), 10_000);
    try {
      return await work;
    } finally {
      clearTimeout(timer);
    }
  };
  const res = await inTime(request('/text-to-speech/stream', {
    // Without preprocessing Bulbul is not told how to read years, money and times. Edge keeps an MP3 stream silent until about 1 MB has arrived.
    json: { text, language_code: tts, speaker, model: 'bulbul:v4-flash', output_audio_codec: 'aac', enable_preprocessing: true },
    signal: AbortSignal.any([silent.signal, AbortSignal.timeout(300_000)]),
    raw: true,
  }));
  spend(text.length * PRICE.ttsChar);
  const reader = res.body.getReader();
  const body = new ReadableStream({
    async pull(stream) {
      const { done, value } = await inTime(reader.read()).catch(() => {
        if (works) works = null;
        throw new SarvamError('Sarvam POST /text-to-speech/stream stopped halfway', { code: 'cut_off' });
      });
      if (done) stream.close();
      else stream.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 });
  return new Response(body, res);
}

export async function transliterate({ text, timeoutMs = 5000 }) {
  const res = await request('/transliterate', { json: { input: text, source_language_code: 'en-IN', target_language_code: 'hi-IN' }, timeoutMs });
  spend(text.length * PRICE.translateChar);
  return res.transliterated_text;
}

export async function translate({ text, to, from = 'en-IN', timeoutMs = 5000 }) {
  const res = await request('/translate', {
    json: {
      input: text,
      source_language_code: from,
      target_language_code: to,
      model: 'mayura:v1',
      mode: 'modern-colloquial',
      speaker_gender: to === 'pa-IN' ? 'Male' : 'Female',
    },
    timeoutMs,
  });
  spend(text.length * PRICE.translateChar);
  return res.translated_text;
}

export async function parseDocument(files, { language }) {
  const form = new FormData();
  // Numbered names, so the results can be put back in the reader's order whatever the files were called.
  files.forEach((f, i) => form.append('file', new Blob([f.bytes], { type: f.mime }), `${String(i + 1).padStart(3, '0')}.${f.mime.split('/')[1]}`));
  form.set('language', language);
  const job = await request('/doc-ai/v1/job/parse', { form, headers: { 'idempotency-key': randomUUID() }, timeoutMs: 60_000 });
  const path = `/doc-ai/v1/job/${encodeURIComponent(job.job_id)}`;

  const deadline = Date.now() + 180_000;
  // The pages are already being paid for, so one bad answer about them must not throw them away.
  const ask = async (url, timeoutMs) => {
    for (;;) {
      try {
        return await request(url, { method: 'GET', timeoutMs });
      } catch (err) {
        if ((err.status >= 400 && err.status < 500 && err.status !== 429) || Date.now() > deadline) throw err;
        await sleep(1000);
      }
    }
  };
  let status;
  do {
    if (Date.now() > deadline) throw new SarvamError('Sarvam document reading took too long', { code: 'timeout' });
    await sleep(1000);
    status = await ask(`${path}/status`);
  } while (!['completed', 'partially_completed', 'failed', 'rejected'].includes(status.status));
  if (status.status === 'failed' || status.status === 'rejected') {
    const code = status.error?.code ?? status.documents?.find((d) => d.error)?.error.code ?? status.status;
    throw new SarvamError(`Sarvam document reading failed: ${code}`, { code });
  }
  spend((status.usage?.pages_processed ?? 0) * PRICE.page);

  const documents = [];
  let cursor = '';
  let more = 0;
  do {
    const res = await ask(`${path}/results${cursor && `?cursor=${encodeURIComponent(cursor)}`}`, 30_000);
    documents.push(...res.documents);
    cursor = res.pagination?.has_more ? res.pagination.next_cursor : '';
    // We sent 20 pages at most, so a list that goes on and on is broken.
    if (cursor && (++more > 100 || Date.now() > deadline)) throw new SarvamError('Sarvam document results never end', { code: 'bad_response' });
  } while (cursor);

  let offset = 0;
  return documents
    .sort((a, b) => parseInt(a.filename, 10) - parseInt(b.filename, 10))
    .flatMap((doc) => {
      const all = doc.pages ?? [];
      const pages = all
        // Pages that could not be read are left out, so the caller sees a gap in the numbers.
        .filter((p) => p.status !== 'failed' && !(doc.partial && !p.blocks?.length))
        .toSorted((a, b) => a.page_num - b.page_num)
        .map((p) => ({
          page: offset + p.page_num,
          blocks: (p.blocks ?? []).toSorted((a, b) => a.reading_order - b.reading_order).map((b) => ({ text: b.text ?? '', tag: b.layout_tag ?? '' })),
        }));
      offset += doc.page_count || all.length || 1;
      return pages;
    });
}
