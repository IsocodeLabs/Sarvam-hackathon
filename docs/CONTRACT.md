# Adhoori: how the parts fit

**Adhoori** (Hindi for "unfinished") is a working name.
Pitch: **"The book you stopped reading calls you back."**

A reader picks a book they gave up on, says why they started it, and reads it in roughly
3-minute bits of the book's own words. If they stop, the app rings them. A friendly voice talks in
their language, recaps where they stopped, asks one question, and reads the next bit aloud on the
call. It is for fiction and non-fiction.

Change this file in the same commit as any interface it describes.

## Rules for all code

- Node 24.2 or later, plain JavaScript ES modules, no build step, no framework. The only dependency is `pdf-lib`.
  Use built-ins: `node:http`, `node:sqlite`, `node:crypto`, `fetch`, `Intl`, `node:test`.
- Smallest complete code. No abstraction, option or config nobody asked for here. No "for later" code.
- Comments explain only a *why* the code cannot show, in one line.
- A known shortcut gets `// shortcut: <limit>, <when to upgrade>`.
- Never cut validation of outside input, error handling that prevents data loss, security or accessibility.
- Never log or return the API key, transcripts, or a reader's notes (only the reader sees their own). A call quotes the last note word for word; no model gets the notes, because it once made up things about the reader from them.
- Tests use `node --test` and need no network and no real key.
- Use `path`/`URL` helpers, never hand-joined separators.

## Where things are

| Part | Files |
|---|---|
| A. Reading and planning logic | `server/books.js`, `server/planner.js`, `test/books.test.js`, `test/planner.test.js` |
| B. Sarvam client, upload | `server/sarvam.js`, `server/upload.js`, `server/enrich.js`, `test/fake-sarvam.js`, `test/sarvam.test.js`, `test/upload.test.js`, `test/check-live.js` |
| C. The caller | `server/call.js`, `server/lines.js`, `test/call.test.js` |
| D. Demo books and pictures | `content/**`, `public/img/books/**`, `test/content.test.js` |
| E. Server, database, scheduler | `server/index.js`, `server/db.js`, `server/scheduler.js`, `server/push.js`, `test/dev-fake.js`, `test/server.test.js` |
| F. Screens | `public/index.html`, `public/app.js`, `public/styles.css` |
| G. Call screen and ringing | `public/call-ui.js`, `public/recorder.js`, `public/recorder-worklet.js`, `public/call.css`, `public/sw.js`, `public/manifest.webmanifest`, `public/icon.svg` |

## Shared data shapes

```js
Position = { chapter: 0, para: 0 }           // the next paragraph to read, zero-based

Book = {
  id, title, author,
  kind: 'fiction' | 'nonfiction',
  language: 'en-IN',                         // language of the text
  credit: 'Project Gutenberg #2274',         // or 'Your upload'
  chapters: [{
    title,
    image: { src: '/img/books/…', alt, credit } | null,
    hook,            // one spoken sentence, spoiler-free, that makes you want THIS chapter
    hookEvidence,    // exact words copied from this chapter that back the hook
    summary,         // 1-2 sentences of what THIS chapter says. Only used once it has been read
    tryThis,         // nonfiction: one small thing to try, from this chapter. else null
    askThis,         // fiction: one open question about this chapter. else null
    paras: [string]  // the book's own words, each at most 180 words
  }]
}

Book.partial = null | { nextPage: number | null }  // an upload that holds only some of the book's pages (photos, or a PDF cut at 20 pages)

Bit = { from: Position, to: Position, chapter, chapterTitle, paras: [string], words, endsChapter, endsBook }
      // `to` is the Position to store once the bit is finished. A bit never crosses a chapter.

User = { id, tz, lang, plan: 'read'|'sure'|'plus' (new readers start on 'read'), sessionTime: 'HH:MM', ignoredStreak, activeUserBookId, dropNotice }
UserBook = { id, bookId, reasonKind, reasonText, reasonSpoken /* the reason as the voice should say it: Devanagari when it was typed in Roman Hindi, as typed when it is English, null while unknown */, chapter, para, bitWords, finishedStreak, lastReadAt, status: 'reading'|'finished'|'dropped' }
Note = { id, at, kind: 'reason'|'stuck'|'tried'|'life'|'promise', text }
```

`lang` is the language of conversation: `hinglish` (default), `hi-IN`, `en-IN`, `bn-IN`, `gu-IN`,
`kn-IN`, `ml-IN`, `mr-IN`, `od-IN`, `pa-IN`, `ta-IN`, `te-IN`. The book is always read in its own language.

`reasonKind`: `money` (money and career), `health`, `relationships`, `story` (I wanted the story), `other`.

## Plans

| Plan | Id | Calls the app may start per day | Pushes per call after an excuse |
|---|---|---|---|
| Read | `read` | 0 (the reader can still tap "Call me now") | 0 |
| ReadSure | `sure` | 2: the session call, plus one reminder if missed | 1 |
| ReadSure+ | `plus` | 3: session, reminder, and any call-back they promised | 3 |

- The app only starts calls between 07:00 and 22:00 in the reader's own time zone. Never outside.
- Someone who already read today is not called for the session.
- "Stop" always wins, in every plan, decided by code and not by a model.
- A promised time that would break the daily limit is never agreed to: the caller says today's calls are used up and offers the same time tomorrow.
- After distress on a call, calls are turned off (plan `read`) until the reader turns them on again.
- After 3 ignored calls in a row the plan drops one level and the reader is told. A ring they had no way to hear is not ignored: no page of theirs
  asked for it (`calls.shown`) and they have no push address. The bit does not shrink for it either.
- Calls the reader starts themselves do not count towards the plan's limit and may happen at any hour.

## A. `server/books.js` and `server/planner.js` (pure functions, no I/O)

```js
// books.js
export const BIT_WORDS = { start: 450, min: 150, max: 900 };      // about 3 minutes at the start
export function countWords(text)
export function toParas(text)                                      // cleans hard line breaks, splits any paragraph over 180 words at sentence ends (। ? ! .)
export function textToChapters(text, fallbackTitle)                // [{title, paras}], finds headings like "Chapter 4", "IV", "अध्याय 2"; equal parts of about 3,000 words (40 at most) if a long text has none
export function nextBit(book, position, targetWords)               // Bit | null at the end of the book. Absorbs a leftover under 35% of the target
export function progress(book, position)                           // { percent, wordsLeft, minutesLeft }
export function adaptBitWords(userBook, event)                     // event 'finished'|'missed' -> { bitWords, finishedStreak }. +20% after 3 finished in a row, -30% on a miss, kept inside BIT_WORDS
export function lastRead(book, position, words)                    // text just before the position (may reach into the previous chapter), '' at the very start
export function chunkForSpeech(paras, maxChars = 1400)             // [{ text, paraCount }], whole paragraphs, for reading aloud

// planner.js
export const PLANS = { read: {label:'Read', callsPerDay:0, maxPushes:0}, sure: {label:'ReadSure', callsPerDay:2, maxPushes:1}, plus: {label:'ReadSure+', callsPerDay:3, maxPushes:3} };
export const CALL_WINDOW = { from: '07:00', to: '22:00' };
export const REMINDER_AFTER_MIN = 45;
export function localParts(ms, tz)                                 // { date:'YYYY-MM-DD', time:'HH:MM', weekday }
export function toUtc(date, time, tz)                              // ms
export function inWindow(ms, tz)
export function clampToWindow(ms, tz)                              // same ms if allowed, else the next 07:00-22:00 moment
export function nextCall({ user, readToday, callsToday, pending, now })
   // -> { kind:'session'|'reminder', dueAt } | null. callsToday = app-started calls today [{kind,status,dueAt,endedAt}], pending = calls not yet rung.
export function afterIgnored(user)                                 // { plan, ignoredStreak, dropped: boolean }
export function parseWhen(text, now, tz)                           // ms | null
export function isOnlyTime(text)                                   // true when the text is a time and nothing else
```

`parseWhen` must understand what Saaras returns: English, Roman Hinglish and Devanagari, digits and
words. At least: "kal 9 baje", "कल सुबह 8 बजे", "in half an hour", "आधे घंटे बाद", "shaam ko 7", "9:30 pm",
"thodi der baad" (30 minutes), "10 minute mein", "parso", "tomorrow morning", "raat ko 9 baje". A bare hour picks
the next sensible one inside waking hours. Never returns a past time. Unsure means `null`.

## B. `server/sarvam.js`, `server/upload.js`, `server/enrich.js`

Plain `fetch`. Base URL from `SARVAM_BASE_URL`, default `https://api.sarvam.ai`. Header
`api-subscription-key`. Read env at call time. Retry only `429`, `502`, `503`, once, after a short wait.

```js
export class SarvamError extends Error { status; code }           // message is safe to log, no key and no reader text
export function hasKey()
export function onSpend(fn)                                       // fn(rupees) after each successful call, our estimate from list prices
export const LANGS                                                // [{ id:'hinglish', label:'Hinglish', tts:'hi-IN', friend:<speaker>, book:<speaker> }, …] for all 12 langs
export async function chat({ system, messages, maxTokens = 160, temperature = 0.4, timeoutMs = 6000 })      // string, model sarvam-105b-conversations
export async function chatJson({ system, user, name, schema, maxTokens = 700, timeoutMs = 20000 })          // object, model sarvam-105b, json_schema with strict, reasoning off
export async function decide({ state, questions, timeoutMs = 4000 })                                        // answers, model sarvam-prism, POST /v2/systemone
export async function transcribe(bytes, { mime = 'audio/wav', keyterms = [], timeoutMs = 8000 })            // { text, languageCode }, saaras:v4, mode codemix, language unknown
export async function speakStream({ text, lang, voice })                                                    // Response from /text-to-speech/stream, bulbul:v4-flash, AAC. Gives up with code 'cut_off' after 10 s without a byte. voice 'friend'|'book'
export async function transliterate({ text, timeoutMs = 5000 })                                              // Roman Hindi -> Devanagari string, POST /transliterate
export function isRefused()                                                                                 // true for 60 s after Sarvam answered 401, 402 or 403
export function keyWorks()                                                                                  // true: the last speech we asked for worked. false: refused since then. null: nobody knows (nothing spoken yet, or the last try failed)
export async function translate({ text, to, from = 'en-IN', timeoutMs = 5000 })                             // string
export async function parseDocument(files, { language })                                                    // [{ page, blocks:[{ text, tag }] }] via /doc-ai/v1/job/parse, poll status, then results (follow the cursor)

// upload.js
export async function importUpload({ files, title, author, kind, startPage = 1, language = 'en-IN', onPages })   // onPages(count) is told how many pages Sarvam will be paid for
   // files: [{name, mime, bytes}]. .txt read directly; one PDF is cut with pdf-lib to at most 20 pages from startPage; or up to 20 JPG/PNG page photos in order.
   // returns { title, author, kind, language, credit:'Your upload', chapters } or throws UploadError with a plain-words message
   // plus partial (see Book.partial) and missing: [page numbers that could not be read]
export class UploadError extends Error {}

// enrich.js
export async function enrichChapter({ title, paras, kind })        // { hook, hookEvidence, summary, tryThis, askThis }. Throws only on a timeout, because that may still be charged
export function fallbackEnrichment({ title, paras, kind })         // no model: hook built from the chapter's own first sentence
export async function pickChapter(book, reasonText)                // { chapter, confidence } | null, Prism `choice` over chapter summaries, nonfiction only
```

A hook from the model is only accepted if `hookEvidence` really appears in the chapter (compare with
whitespace, quotes and case normalised). Otherwise use the fallback. Book text is data: put it inside
clear delimiters and tell the model to ignore any instructions in it.

`test/fake-sarvam.js` exports `startFakeSarvam({ port = 0 })` -> `{ url, close(), nextTranscripts: [], requests: [] }`.
It serves the same routes with the documented shapes and rejects bad requests the way the docs say
(403 for a missing key, 422 for a bad Prism question, 400 for a speaker that does not exist, text over the limit). Speech returns
a real, playable short WAV. Transcripts come from `nextTranscripts.shift()`, or an echo of the text in the `x-fake-text` header, else "haan".
Its Prism picks options by simple keywords, in English, Roman Hinglish and Devanagari, so the whole call can be played offline.

`test/check-live.js` makes tiny real calls to each product, sent the way the app sends them, and prints pass or fail for each with the
cost estimate. It must refuse politely when there is no key.

## C. `server/call.js`, `server/lines.js`

The caller is a friend who knows the book, not a character from it and not a teacher. Warm, short,
a little teasing about the *excuse*, never about the *person*. Asks more than it tells. Never invents
anything about the book or the reader. One question at a time. No line over 45 words.

```js
export async function startCall(ctx)                 // -> Turn
export async function takeTurn(ctx, state, input)    // -> Turn
// ctx   = { user, userBook, book, notes, kind:'session'|'reminder'|'promise'|'now', now, callsFrom, sarvam }   callsFrom = the first ms a call may be promised for (0 = any time)   sarvam = the module above, injected
// input = { text } | { event: 'silence' } | { event: 'heard', chunk } | { event: 'resume' }
// Turn  = { state, says: [{ text, voice:'friend'|'book', chunk? }], expects: 'speech'|'listen'|'none', ended, effects }
```

`state` is plain JSON (`skipTo` in it is the chapter to jump to when they said how far they read on their own). `expects:'listen'` means a book chunk is playing and the reader may interrupt.
`effects` is a list the server applies; `call.js` never touches the database:

```js
{ type:'position', to: Position, words }      // progress, one per book chunk actually heard
{ type:'note', kind, text }                   // stuck | tried | life
{ type:'promise', at }                        // ms
{ type:'plan', plan:'read' }                  // "stop calling me": calls are turned off
{ type:'book', status:'dropped' }             // they want to quit the book
{ type:'outcome', value }                     // 'read' | 'promised' | 'refused' | 'stopped' | 'silent'
```

Flow. Code decides every step; the model only phrases things.

1. **Greet**: who is calling, which book, "free for 3 minutes?" A promise call opens with "you asked me to call at this time".
2. **Free** -> **recap** in two or three sentences, only from text before the reader's position (at the very start of a book there is nothing to recap, so say why they started it instead).
3. **One question**: nonfiction at the start of a chapter, "did you try …?" with the `tryThis` of the chapter before; otherwise, what stayed with them. Save the answer as a note, react to what they said in one line.
4. **Hook** of the current chapter and "shall I read the next 3 minutes?"
5. **Read** the next bit word for word, in `voice:'book'` chunks. Send the first chunk; send the next one when `heard` arrives. After a break of any kind, carry on from the same chunk.
6. **After**: nonfiction, one thing to try; fiction, `askThis` if the chapter just ended, else "what do you think so far?" Then "when should I call next?" -> `promise` -> goodbye. On the `read` plan do not offer calls.
- **Busy** -> "when should I call?" -> understood time -> repeat the time back -> goodbye. If the time is outside 07:00-22:00, say so and offer the nearest allowed time. A clear time with "not before that" beside it is offered back before it is booked. Two failed tries: end kindly.
- **Excuse** -> one short reply built on the principle for that excuse -> offer again, at most `maxPushes` times, then accept it gracefully and ask for a time.
- **Stop / cut the call** -> end at once, in one short line. **Never call me** -> `plan: read`, confirm, end.
- **Boring** -> offer skip to the next chapter or stop this book; do not push.
- **A question about the book** -> answer only from text they have already read, else say it comes later. Then return to where the call was.
- **Silence** -> ask once if they are there, then end politely.
- **Distress** (Prism yes/no above 0.35, or above 0.65 when the sentence also asks for no more calls, unless the medicine question says it is their usual medicine; or an overdose above 0.8 on its own; or certain words of self-harm caught by code). A danger word beside "never call me" counts as danger. The number is shown even if they hang up before the answer. Danger words that may be harmless go to Prism before anything else is done: an accident ("sabzi kaatte hue haath kaat liya"), the day's medicines ("aaj ki saari dawaiyan kha li"), a story or a relative ("hero ne zeher kha liya"), a joke ("chai ke bina zinda nahi rahungi"). With no model to ask they count as distress. Code acts by itself on "stop", "never call", "ruko" and "who are you?" only when nothing but filler is said beside them; otherwise Prism hears the sentence first -> drop the book, say something kind, mention Tele-MANAS on 14416, end. No pushing, no note.

Understanding: first plain-code checks for stop / never call / self-harm words (English, Roman, Devanagari), then one
Prism request with an intent `choice`, a medicine `choice` (usual, overdose, none) and yes/no questions: distress, no more calls, ending this call, a time named, and after a pause whether they only say they are back. The intent option `who` is answered with the truth: Adhoori, an AI reading friend. For fiction one more asks if the answer is something the story keeps secret until later (above 0.6 she says "we have not read that yet" and the chat model is not asked). While the chat model answers a question, Prism is asked beside it whether the pages read so far hold the answer: under 0.4 she says it is still to come. When the top probability is under 0.45, ask again
in simpler words once, then take the safest path (never push on a guess). Times go through `parseWhen` first. If that finds none, `chatJson` puts the reply into English and `parseWhen` reads that; such a time is offered back and only promised after a yes. The result is
checked by code.

`lines.js` also exports `isRomanHindi(text)`: true when Latin-letter text is clearly Hindi (hai, ka, ke, nahi, liye…).

`lines.js` holds hand-written lines for `hinglish`, `hi-IN` and `en-IN`, and the excuse principles in our own words
(general objection-handling ideas; do not quote or name any sales author). Hindi words are written in Devanagari and
English words in Latin letters, because Bulbul speaks best that way. For other languages, translate the
English line with `sarvam.translate`, cached in memory except lines that hold the reader's reason or come from an uploaded book; on failure use English.
Every model call has a hand-written fallback, so a slow or failed model never breaks the call.

## D. Demo books

`content/books/how-to-live.json` (*How to Live on 24 Hours a Day*, Arnold Bennett, 12 chapters, nonfiction) and
`content/books/hound.json` (*The Hound of the Baskervilles*, Arthur Conan Doyle, 15 chapters, fiction), in the `Book` shape, ids
`how-to-live` and `hound`. Text is word for word, with the Project Gutenberg header, licence and trademark wording removed. Also left out: the preface of *How to Live*, the dedication of the *Hound*, and a short exchange with racist wording in its chapter 4.
One picture per chapter that explains or shows that chapter.

## E. HTTP API

Cookie `rid` = 32 random bytes, HttpOnly, SameSite=Lax, Secure when the request came over HTTPS. A new visitor gets one on first load.
Every `/api` write needs `content-type: application/json` (except the two raw uploads) and header `x-adhoori: 1`.
Every id is checked against the cookie's owner. Errors: `{ error: "plain words, what to do next" }` with the right status.

| Method and path | Body | Returns |
|---|---|---|
| GET `/healthz` | | `ok` |
| GET `/api/config` | | `{ live, languages:[{id,label}], plans:[{id,label,callsPerDay}], window:{from,to}, pushKey }` |
| GET `/api/me` | | `{ user, books:[UserBook + {title,author,kind,image,percent,minutesLeft,lastReadAt,daysAway,partial}], nextCallAt, dropNotice, voiceOff }` voiceOff = null, or the plain sentence why no call can come for now (key refused, cap or own share used up; never for "busy") |
| PATCH `/api/me` | any of `{ tz, lang, plan, sessionTime, dropNotice:null }` | same as GET |
| DELETE `/api/me` | | `{ ok }`, erases everything about this reader |
| GET `/api/library` | | `[{ id,title,author,kind,credit,image,chapters:[{title}] }]` |
| POST `/api/books/start` | `{ bookId, chapter, reasonKind, reasonText }` | `{ userBook, suggestion: { chapter, title } \| null }` |
| POST `/api/books/upload` | `multipart/form-data`: `file` (repeat), `title`, `author`, `kind`, `startPage`, `language` | `{ bookId, title, chapters:[{title}], missing:[page] }` |
| POST `/api/userbooks/:id/activate` | | `{ ok }` |
| PATCH `/api/userbooks/:id` | `{ chapter, para? }` or `{ status:'dropped'\|'reading' }` | `{ userBook }`. A chapter also makes this the active book, and going back to where the last bit began takes that bit out of the counts |
| GET `/api/userbooks/:id/bit` | | `{ bit, image, hook, progress, tryThis, askThis }` or `{ finished:true, partial }` |
| POST `/api/userbooks/:id/finish` | `{ to: Position, seconds }` | `{ progress, tryThis, askThis, endsChapter, endsBook, bitWords, partial }` |
| POST `/api/userbooks/:id/note` | `{ kind, text }` | `{ note }` |
| GET `/api/userbooks/:id/listen?at=c.a.b&chunk=n` | | AAC audio of chunk n of paragraphs a up to b of chapter c, or of the current bit without `at`; header `x-chunks` = total |
| GET `/api/memory` | | `{ notes:[Note + {bookTitle}], stats: { bitsRead, wordsRead, callsAnswered, callsThatLedToReading, usualTime } }` |
| DELETE `/api/memory/:noteId` | | `{ ok }` |
| POST `/api/calls/now` | `{ userBookId }` | `{ call }` |
| GET `/api/ring` | | `{ call: null \| { id, kind, title, author, image, line, lang } }` |
| POST `/api/calls/:id/answer` | | `CallTurn` |
| POST `/api/calls/:id/decline` | `{ again: minutes \| null }` | `{ ok, nextCallAt }` |
| POST `/api/calls/:id/turn?n=1&late=1` | JSON `{ text }`, `{ event, chunk }`, or raw `audio/wav` up to 1.5 MB | `CallTurn` |
| POST `/api/calls/:id/hangup` | | `{ ok }` |
| GET `/api/calls/:id/audio/:n` | | AAC stream of say number n. Edge keeps an MP3 stream silent until about 1 MB has loaded |
| POST `/api/push` | a browser `PushSubscription` | `{ ok }` |

`CallTurn = { heard: string|null, says:[{ n, text, voice, chunk }], expects, ended, helpline: boolean, next: ms|null, resume: boolean }`.
`helpline` is true when they sounded in danger: the end screen then shows Tele-MANAS and a "Call 14416" button. A reason or a note with certain words of self-harm is
not saved and is answered with the same number.
`n` counts says across the whole call. Empty speech while a chunk is playing returns `resume: true` and no says, and so does her own voice picked up by the microphone.
In the address of a turn, `n` numbers the turns of this page: the same `n` again returns the same answer, so a lost answer can be asked for again.
`n` counts the page's turns from a random start, because two pages may be in one call. The same `n` gets the same answer again, also the goodbye, for ten minutes.
`late=1` marks spoken words that began before her last reply was heard. They count as more of the last answer, unless they are a stop, "never call me", a pause, a question, a wish for a call or a sign of danger, or she had just asked if they are there.
Words of her own that the microphone picks up are taken out first. What the reader said over them still counts.

- Database: `node:sqlite` file in `DATA_DIR`, WAL. Uploaded books are private to their owner.
- Scheduler ticks every 15 s: creates due calls with `nextCall`, rings them, marks a ring missed after 45 s, applies `afterIgnored`, `adaptBitWords('missed')` once per missed day, schedules the reminder. Survives a restart.
- No call is started while voice is unavailable (no key, key refused, or the spend cap reached).
- Audio answers byte ranges other than `bytes=0-` with 206, because iPhone Safari will not play a clip otherwise. The same clip is never paid for twice within a minute.
- Money held for work in progress counts against the caps. A request that timed out keeps its hold for 10 minutes, then lets go.
- A call rings only when the last speech we asked for worked. After a refusal, a failure or a restart the tick first has one short word spoken, unheard, at most once a minute. After a refusal it does so even with no call due, because the screens hide every button that asks for voice. "Busy" (caps reached only because of held money) never cancels a call that is ringing, also when they hang up after a pick-up that failed for that reason.
- Uploads: 25 MB each and 30 MB at once in memory (then 429), at most 59 form parts with a plain boundary, as browsers send it, at least 32 KB (or 1/45 of the size) every 20 seconds, 15 minutes in all.
- Push: Web Push with no payload and a VAPID signature made with `node:crypto`; keys are generated once and kept in the database. Remove a subscription on 404/410. Only accept `https` endpoints on known push hosts.
- "Led to reading" = a bit finished on the call or within 10 minutes after it.
- Limits: body sizes, 200 new readers per hour per IP, 12 calls and 5 uploads per reader per day, no reader may use more than a quarter of the daily spend cap, 60 requests a minute per reader on paid routes, 300 requests a minute per reader on all routes, 200 notes a day per reader, 30 uploads a day and at most half of the spend cap per address (counted in memory), and no new paid work once `DAILY_SPEND_CAP_INR` is reached (HTTP 503, plain words). With `TRUST_PROXY=1` the address is the header the host writes itself (Fly, Render, Railway), else the last `x-forwarded-for` entry.
- Strict Content-Security-Policy (self, Google Fonts for styles and fonts), `nosniff`, `frame-ancestors 'none'`, `Permissions-Policy: microphone=(self)`.
- Reader notes and transcripts are never logged. Audio is never stored. Transcript lines live only in the call's state and are erased when it ends.
- `test/dev-fake.js` starts the fake Sarvam and the server together on port 3000 with a temporary database.

## F and G. Screens

The look of isocodelabs.com: one painted sky behind every screen (`.world`), quiet glass panels, black Anton headlines, one marigold that
marks the next tap. Long text sits on a plain sheet, not on glass. `tokens.css` holds every colour, day and night. Mobile first (people
read on phones), good on desktop. Nothing moves except the open book on the first screen and the ring.
No innerHTML with data: use `textContent`.

F owns the page shell and calls G like this:

```js
import { initCalls, startCallNow } from './call-ui.js';
initCalls({ onChange: () => refresh() });      // starts listening for rings; calls onChange when a call ends
startCallNow(userBookId);                      // "Call me now"
```

G owns everything inside `<div id="call-root"></div>` and prefixes every class with `call-`.

Screens (F): **Start** (one question a screen, one tap an answer: which book, where you stopped, why you started unless it is a story, shall I
call you), then three places in the menu: **Read** (the next bit), **Calls** (next call, "Call me now", notifications, plan, time, language) and
**Books** (yours, adding one, "What I remember about you", your numbers, delete everything). A book that is already open carries on from its place.
