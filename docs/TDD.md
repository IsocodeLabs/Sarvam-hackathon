# Technical Design Document (TDD) — Adhoori

| Field | Value |
|---|---|
| **System** | **Adhoori** (`adhoori@0.1.0`) |
| **Runtime** | Node.js `>= 24.2` (plain ES modules, zero build step, zero framework) |
| **External Dependencies** | `pdf-lib@1.17.1` only (built-ins: `node:http`, `node:sqlite`, `node:crypto`, `node:child_process`, `node:async_hooks`, `fetch`, `Intl`, `node:test`) |
| **Repository Baseline** | `main` @ `f150cf7` (28 Dec 2026) |
| **Companion Docs** | [PRD.md](./PRD.md), [CONTRACT.md](./CONTRACT.md), [DEMO.md](./DEMO.md) |

---

## 1. Architecture Overview

Adhoori runs as a single stateful Node.js 24 process serving static assets (`public/`), a cookie-authenticated JSON/binary HTTP API (`server/index.js`), an embedded SQLite database (`data/adhoori.db`, WAL mode), and an in-process 15-second call scheduler (`server/scheduler.js`). All AI capabilities—STT, TTS streaming, conversational LLM, structured JSON generation, Prism classification, translation, transliteration, and Document AI OCR—call Sarvam AI REST APIs directly via `fetch`.

```mermaid
flowchart TB
    subgraph Client["Browser / PWA (public/)"]
        Shell["app.js (Hash Router & Screens)"]
        CallUI["call-ui.js (#call-root Overlay)"]
        Rec["recorder.js + recorder-worklet.js (VAD 16kHz PCM -> WAV)"]
        SW["sw.js (Push-Only Service Worker)"]
    end

    subgraph Server["Node.js 24 Process (server/)"]
        HTTP["index.js (HTTP API, Auth, Rate/Spend Caps, Audio Cache)"]
        Sched["scheduler.js (15s Tick, Ring/Idle Timeouts, Reminders)"]
        Push["push.js (VAPID ES256 Web Push)"]
        Call["call.js + lines.js (Pure Call State Machine & Safety)"]
        Books["books.js + planner.js (Pure Bit Sizing & parseWhen)"]
        Upload["upload.js (Sniff + Sandboxed pdf-lib Fork) + enrich.js"]
        Sarvam["sarvam.js (REST Client, Pricing, Retry, Refusal Probe)"]
        DB[("SQLite WAL (db.js, secure_delete=ON)")]
    end

    subgraph External["External Services"]
        SarvamAPI["Sarvam AI APIs (saaras:v4, prism, 105b, bulbul:v4-flash, doc-ai, translate, transliterate)"]
        PushHosts["Browser Push Services (FCM, Apple, Mozilla, WNS)"]
    end

    Shell --> HTTP
    CallUI --> HTTP
    Rec --> CallUI
    SW --> HTTP
    HTTP --> DB
    HTTP --> Call
    HTTP --> Books
    HTTP --> Upload
    HTTP --> Sarvam
    Sched --> DB
    Sched --> Books
    Sched --> Push
    Call --> Books
    Call --> Sarvam
    Upload --> Sarvam
    Push --> PushHosts
    Sarvam --> SarvamAPI
```

### Module Ownership Map

| Part | Files | Role |
|---|---|---|
| **A. Reading & Planning** | `server/books.js` (241 L), `server/planner.js` (328 L) | Pure functions, zero I/O |
| **B. Sarvam & Uploads** | `server/sarvam.js` (279 L), `server/upload.js` (199 L), `server/enrich.js` (87 L) | External API client, ingestion, enrichment |
| **C. Caller Engine** | `server/call.js` (1414 L), `server/lines.js` (529 L) | Pure state machine, safety, dialogue lines |
| **D. Demo Content** | `content/books/{how-to-live,hound}.json`, `public/img/books/**` | Public-domain books & chapter SVGs |
| **E. Server & Storage** | `server/index.js` (1112 L), `server/db.js` (139 L), `server/scheduler.js` (148 L), `server/push.js` (51 L) | HTTP server, SQLite, scheduler, Web Push |
| **F. App Screens** | `public/index.html`, `public/app.js` (1133 L), `public/styles.css`, `public/tokens.css`, `public/img/world/*.webp` | SPA shell, Isocode world, design tokens |
| **G. Call UI & Audio** | `public/call-ui.js`, `public/recorder.js`, `public/recorder-worklet.js`, `public/call.css`, `public/sw.js`, `public/manifest.webmanifest`, `public/icon.svg` | Incoming ring, live voice UI, VAD, push worker |
| **Tests & Dev** | `test/*.test.js`, `test/fake-sarvam.js`, `test/dev-fake.js`, `test/check-live.js` | Unit/integration tests, offline stand-in, live probe |

---

## 2. Data Architecture (`server/db.js`)

### SQLite Configuration
Opened at `<DATA_DIR>/adhoori.db` with:
- `PRAGMA journal_mode = WAL;`
- `PRAGMA foreign_keys = ON;`
- `PRAGMA secure_delete = ON;` (ensures deleted notes/books/calls are overwritten in the DB file)
- `PRAGMA busy_timeout = 3000;`
- `db.emptyLog()` executes `PRAGMA wal_checkpoint(TRUNCATE)` with `busy_timeout = 0` so deleted data cannot linger in the WAL file without blocking the event loop.

### Schema (Exact DDL)

```sql
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spend (date TEXT PRIMARY KEY, rupees REAL NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, ridHash TEXT NOT NULL UNIQUE, tz TEXT NOT NULL,
  lang TEXT NOT NULL, plan TEXT NOT NULL, sessionTime TEXT NOT NULL,
  ignoredStreak INTEGER NOT NULL DEFAULT 0, activeUserBookId TEXT, dropNotice TEXT
  -- Migrated via ADDED: spentOn TEXT, spent REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, ownerId TEXT REFERENCES users ON DELETE CASCADE,
  data TEXT NOT NULL, todo TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS userBooks (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  bookId TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
  reasonKind TEXT NOT NULL, reasonText TEXT NOT NULL,
  chapter INTEGER NOT NULL, para INTEGER NOT NULL DEFAULT 0,
  bitWords INTEGER NOT NULL, finishedStreak INTEGER NOT NULL DEFAULT 0,
  lastReadAt INTEGER, status TEXT NOT NULL DEFAULT 'reading',
  missedOn TEXT, UNIQUE (userId, bookId)
  -- Migrated via ADDED: reasonSpoken TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  kind TEXT NOT NULL, status TEXT NOT NULL, dueAt INTEGER NOT NULL,
  rungAt INTEGER, answeredAt INTEGER, lastAt INTEGER, endedAt INTEGER,
  outcome TEXT, led INTEGER NOT NULL DEFAULT 0, state TEXT, says TEXT, turn TEXT
  -- Migrated via ADDED: shown INTEGER NOT NULL DEFAULT 0, turnNo INTEGER
);

CREATE TABLE IF NOT EXISTS bits (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  userBookId TEXT NOT NULL REFERENCES userBooks ON DELETE CASCADE,
  callId TEXT UNIQUE, at INTEGER NOT NULL, words INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pushSubs (
  endpoint TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS callsByUser ON calls (userId, status);
CREATE INDEX IF NOT EXISTS callsByStatus ON calls (status);
CREATE INDEX IF NOT EXISTS notesByUser ON notes (userId, at);
CREATE INDEX IF NOT EXISTS bitsByUser ON bits (userId, at);
CREATE INDEX IF NOT EXISTS booksList ON books (ownerId, createdAt, id, todo);
```

### In-Memory Caches & Serialization Projections
- **`shelf(limit)` LRU/FIFO caches in `db.js`:** `books` capped at `30e6` JSON chars; `covers` (text stripped via `coverOf`) capped at `50e6` estimated bytes. Invalidated on `saveBook`/`forgetBook`.
- **Safe projections:** `userOut` strips `{ ridHash, spentOn, spent }`; `userBookOut` strips `{ userId, missedOn }`.
- **Transactions:** `db.tx(work)` uses `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`.

### Core Domain Shapes
- `Position`: `{ chapter: number, para: number }` (zero-based)
- `Book`: `{ id, title, author, kind: 'fiction'|'nonfiction', language, credit, partial: null|{ nextPage: number|null }, chapters: [{ title, image: { src, alt, credit }|null, hook, hookEvidence, summary, tryThis: string|null, askThis: string|null, paras: string[] }] }`
- `Bit`: `{ from: Position, to: Position, chapter, chapterTitle, paras: string[], words, endsChapter, endsBook }`
- `Note.kind`: `'reason' | 'stuck' | 'tried' | 'life' | 'promise'`
- `CallTurn`: `{ heard: string|null, says: [{ n, text, voice: 'friend'|'book', chunk? }], expects: 'speech'|'listen'|'none', ended: boolean, helpline: boolean, next: number|null, resume: boolean }`

---

## 3. Core Domain Engines

### 3.1 Reading & Bit Engine (`server/books.js`)
- `BIT_WORDS`: `{ start: 450, min: 150, max: 900 }`; `PARA_WORDS = 180`; `WORDS_PER_MINUTE = 150`; `LEFTOVER = 0.35`; `FRONT_MATTER_WORDS = 50`.
- `sizesOf(book)`: `WeakMap` caching per-paragraph word counts to avoid recounting novels on every request; `coverOf(book)` shares the cached counts.
- `toParas(text)`: normalizes line breaks, rejoins hyphenated line wraps, splits paragraphs >180 words at sentence boundaries (`endsSentence`, protecting abbreviations like `Mr`, `Dr`, `डॉ` and `"…?" said he`).
- `textToChapters(text, fallbackTitle)`: strips Project Gutenberg header/footer (`withoutLicence`), converts Word single-newline paragraphs (`withGaps`), detects headings (`Chapter`, `अध्याय`, `भाग`, sequential Roman numerals `I..L`), ignores empty TOC lines, preserves front matter >=50 words, or partitions long unheaded text into equal ~3,000-word parts (max 40).
- `nextBit(book, position, targetWords)`: stops at paragraph boundary closest to `targetWords`; absorbs trailing remainder `< 0.35 * targetWords`; never crosses chapters; sets `to` to next non-empty chapter's para `0` (or keeps chapter index valid at book end).
- `adaptBitWords({ bitWords, finishedStreak }, event)`: `'finished'` increments streak, applying `×1.2` every 3rd consecutive finish (`streak % 3`); `'missed'` resets streak and applies `×0.7`. Clamped to `[150, 900]`.
- `lastRead(book, position, words)`: extracts trailing words prior to `position`, snapping forward to a sentence start if cost < half requested words.
- `chunkForSpeech(paras, maxChars = 1400)`: groups whole paragraphs for Bulbul TTS streaming.

### 3.2 Time, DST & Planning Engine (`server/planner.js`)
- `PLANS`: `{ read: { callsPerDay: 0, maxPushes: 0 }, sure: { callsPerDay: 2, maxPushes: 1 }, plus: { callsPerDay: 3, maxPushes: 3 } }`.
- `CALL_WINDOW`: `{ from: '07:00', to: '22:00' }`; `REMINDER_AFTER_MIN = 45`; `LATE_OK = 15 min`; `IGNORED_LIMIT = 3`.
- **TZ Conversion:** `localParts(ms, tz)` caches up to 500 `Intl.DateTimeFormat('en-GB', { hourCycle: 'h23', ... })` instances. `toUtc(date, time, tz)` runs two-pass iterative offset adjustment for DST correctness. `clampToWindow` pushes out-of-window timestamps to next `07:00`.
- `nextCall({ user, readToday, callsToday, pending, now })`: returns `{ kind: 'session'|'reminder', dueAt } | null`. Enforces skip-if-read, no overlapping pending calls, daily call cap, `session.status === 'missed'` before reminder, `now - dueAt <= 15 min`, and waking-hours window.
- `afterIgnored({ plan, ignoredStreak })`: drops `plus → sure → read` at streak 3.
- `parseWhen(text, now, tz)`: Latin + Devanagari only (other scripts return `null` so `modelTime` handles them):
  1. Unicode NFC normalization, strips nukta/ZWJ, maps Devanagari digits (`०-९`), normalizes `a m` → `am` and `d.dd` → `d:dd`.
  2. Tokenizes against `VOCAB` (days, weekdays, parts of day, fractions like `saadhe`, `sava`, `paune`, `dedh`, `dhai`, Hindi/English numbers `1..50`, busy/unsure words).
  3. Applies ordered `REWRITES` (e.g., `tonight → TODAY NIGHT`, `paune N → (N-1)h45`, waits `#minutes`, relative days `+N`).
  4. Rejects `UNSURE`, `WEEK`, `BUSY_THEN`, ambiguous multiple days/parts/clocks, and handles `afterRefusal` (*"not today, tomorrow at 9"*).
  5. Enforces `(ms > now && ms <= now + 8 days)` and smart waking-hour disambiguation for bare 12-hour numbers.
  6. `isOnlyTime(text)` checks whether every word belongs to time tokens, fillers, or digits.

### 3.3 Document Ingestion (`server/upload.js`) & Enrichment (`server/enrich.js`)
- **Magic-byte detection (`sniff`):** Identifies `pdf`, `image/jpeg`, `image/png`, `heic`, `kindle` (`BOOKMOBI`/`TEXtREAd`/`TPZ`/`CONT`/`DRMION`), `locked` (`rights.xml`/`encryption.xml`), `epub` (`application/epub+zip`), else `text`.
- **Plain text (`readText`):** Supports UTF-16LE/BE BOM, strict UTF-8, fallback Windows-1252; rejects binary control bytes, RTF, HTML, and XML.
- **Sandboxed PDF Slicer (`cutNow` / `cutPdf`):** Forks `upload.js` as a separate Node process with `--max-old-space-size=128 --max-semi-space-size=8`, empty `env: {}`, `timeout: 20_000`, `killSignal: 'SIGKILL'`, serialized one PDF at a time (`lastCut`). Guards against PDF bombs by:
  - Patching `pdf-lib`'s `DecodeStream.prototype.ensureBuffer` to exit if cumulative decompressed output exceeds **128 MB**.
  - Limiting `Pages().traverse` to **50,000** nodes.
  - Rejecting encrypted PDFs and slicing at most **`MAX_PAGES = 20`** from `startPage`.
- **OCR Assembly (`pagesToText`):** Strips layout furniture (`header`, `footer`, `number`, `footnote`, `folio`, `image`, `photograph`, `chart`, `diagram`, `advertisement`, `table`), merges sentences/hyphenated words split across consecutive pages (respecting missing-page gaps).
- **Script Detection (`languageOf`):** Samples 5,000 chars from midpoint; overrides book language if >50% letters belong to another Indic script (preserving `mr-IN` choice for Devanagari).
- **Minimum content:** Rejects `< 150` words (`MIN_WORDS`).
- **Chapter Enrichment (`enrichChapter`):** Caps input at `MAX_CHARS = 40_000`, wraps `<chapter_title>`/`<chapter_text>` with `<` `>` stripped against prompt injection, uses `sarvam-105b` strict JSON schema. Accepts model `hook` **only if** `hookEvidence` has >=3 words and appears verbatim (normalized) inside chapter text, and `hook` < 30 words; else falls back to `fallbackEnrichment`. Re-throws `timeout` errors so spend holds remain tracked.
- **Chapter Matching (`pickChapter`):** Non-fiction only (>=2 chapters, non-empty reason); calls Prism `choice` over up to 254 chapter summaries + `none`.

---

## 4. Sarvam AI Integration (`server/sarvam.js`)

Base URL: `process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai'`. Auth header: `api-subscription-key`. Environment read at call time.

### Retry, Refusal & Error Safety
- Retries **once** (after 400 ms) only on HTTP `429`, `502`, `503`.
- HTTP `401`, `402`, `403` (or non-printable ASCII key format) set `refusedAt = Date.now()` and `works = false` (`isRefused()` stays true for 60s).
- `works` flips `true` **only** when a `/text-to-speech` request started *after* `refusedAt` succeeds; flips `null` on TTS error/cut-off.
- `SarvamError` stores `{ status, code }` only—never echoes API keys, reader text, or raw server error messages.

### Endpoints, Models & Pricing Estimates (`PRICE`, pre-GST INR)

| Function | Endpoint | Model / Config | Timeout | Est. Cost |
|---|---|---|---|---|
| `chat` | `POST /v2/chat/completions` | `sarvam-105b-conversations`, `maxTokens=160` (`220` in `call.js`), `temp=0.4` | 6s | ₹10/M in, ₹25/M out *(intro till 31 Dec 2026)* |
| `chatJson` | `POST /v2/chat/completions` | `sarvam-105b`, `reasoning_effort: null`, `strict: true` JSON schema, `max_tokens = maxTokens+2000`, `temp=0.2` | 20s | ₹10/M in, ₹25/M out |
| `decide` | `POST /v2/systemone` | `sarvam-prism` | 4s (2.5s in call) | ₹4/M input tokens |
| `transcribe` | `POST /speech-to-text` | `saaras:v4`, `mode: 'codemix'`, `language_code: 'unknown'` for `en-IN` else `tts`, up to 50 keyterms | 8s | ₹0.49/min (WAV byte rate clamped `[4k,32k]`, cap 30s) |
| `speakStream` | `POST /text-to-speech/stream` | `bulbul:v4-flash`, `output_audio_codec: 'aac'`, `enable_preprocessing: true` | 10s idle / 300s total | ₹2 / 1,000 chars |
| `transliterate` | `POST /transliterate` | `en-IN → hi-IN` | 5s | ₹2 / 1,000 chars |
| `translate` | `POST /translate` | `mayura:v1`, `mode: 'modern-colloquial'`, `speaker_gender: Male` (`pa-IN`) else `Female` | 5s | ₹2 / 1,000 chars |
| `parseDocument` | `POST /doc-ai/v1/job/parse` + `GET .../status` + `.../results` | `idempotency-key` UUID, 1s poll, cursor pagination (max 100 pages) | 60s start / 180s poll | ₹0.50 / `pages_processed` |

*(AAC is used instead of MP3 because Edge buffers ~1 MB of MP3 stream before starting playback.)*

### Configured Languages & Voices (`LANGS`)

| ID | Label | TTS Code | `friend` Speaker | `book` Speaker |
|---|---|---|---|---|
| `hinglish` | Hinglish | `hi-IN` | `simran_enhi_companion` | `roopa_hi_narration` |
| `hi-IN` | हिन्दी | `hi-IN` | `shalini_hi_companion` | `roopa_hi_narration` |
| `en-IN` | English | `en-IN` | `aparna_en_companion` | `shubh_en_audiobook` |
| `bn-IN` | বাংলা | `bn-IN` | `roopa_bn_conversational` | `arnab_bn_conversation` |
| `gu-IN` | ગુજરાતી | `gu-IN` | `pooja_gu_conversational` | `bhavik_gu_conversation` |
| `kn-IN` | ಕನ್ನಡ | `kn-IN` | `chaitra_kn_conversation` | `prajwal_kn_narration` |
| `ml-IN` | മലയാളം | `ml-IN` | `anagha_ml_companion` | `midhun_ml_companion` |
| `mr-IN` | मराठी | `mr-IN` | `ishita_mr_conversational` | `soham_mr_narration` |
| `od-IN` | ଓଡ଼ିଆ | `od-IN` | `rashmita_or_companion` | `debasish_or_narration` |
| `pa-IN` | ਪੰਜਾਬੀ | `pa-IN` | `anand_pa_conversation` | `harpreet_pa_narration` |
| `ta-IN` | தமிழ் | `ta-IN` | `nila_ta_customer` | `gokul_ta_narration` |
| `te-IN` | తెలుగు | `te-IN` | `sravani_te_companion` | `raviteja_te_narration` |

---

## 5. Voice Caller State Machine & Safety (`server/call.js`, `server/lines.js`)

`call.js` is completely pure (no DB, injected `sarvam`). It returns `{ state, says, expects: 'speech'|'listen'|'none', ended, effects }`.

```mermaid
stateDiagram-v2
    [*] --> greet: startCall()
    greet --> question: yes (mid-book)
    greet --> offer: yes (book start)
    greet --> when: busy / excuse exhausted
    question --> offer: answer / reaction (+ verbatim last note)
    offer --> reading: yes / agreed
    offer --> offer: excuse (pushes < maxPushes)
    offer --> when: excuse exhausted / no
    reading --> reading: heard chunk (more chunks)
    reading --> reflect: last chunk (fiction)
    reading --> when: last chunk (nonfiction, plan!=read)
    reading --> [*]: last chunk (plan=read or book done)
    reflect --> when: answer (plan!=read)
    when --> confirm: out-of-window / cap / conditional / modelTime
    when --> [*]: valid time -> promise effect
    confirm --> [*]: yes -> promise effect
    confirm --> when: no / other time
    offer --> skip: boring
    skip --> reading: skip chapter / keep reading
    skip --> [*]: drop book
    greet --> [*]: stop / never / distress
    offer --> [*]: stop / never / distress
    reading --> [*]: stop / never / distress
    when --> [*]: stop / never / distress
```

*(Also: `hard` pauses reading to explain one concept and resumes; `own` jumps `skipTo` chapter; `MAX_TURNS = 40`, `MAX_LINE = 45` words, `QUIET_WHILE_PAUSED = 6`, `LONG_WAIT = 3 min`, turn model deadlines `LINES_BY = 5000 ms`, `TRANSLATED_BY = 6500 ms`.)*

### Safety & Intent Decision Pipeline
1. **Echo & Late Handling (in `index.js` / `call.js`):** Words spoken by the caller picked up by the mic are stripped before evaluation; empty leftovers during reading return `resume: true`. `late=1` treats delayed speech as continuing the prior answer unless `mustHear(text)` matches (harm, never, stop, pause, yes, bare no).
2. **Code-first Checks:**
   - `harmIn(text)`: matches English, Roman Hindi, Devanagari, and 9 regional scripts (`OTHERS`: `bn`, `gu`, `kn`, `ml`, `mr`, `od`, `pa`, `ta`, `te`). Evaluates `isAboutMe` (handling story/character names, quotes, everyday hyperbole like *"garmi mein mar jaunga"*, prescribed medicine, accidents, relatives). Returns `'sure' | 'maybe' | null`.
   - Exact filler-only shortcuts for `stop`, `never`, `ruko`, and `who` execute without waiting for Prism; otherwise Prism hears the entire utterance first so distress alongside `"stop"` / `"never call me"` is never swallowed.
3. **Single Bundled Prism Call (`timeoutMs: 2500`):**
   - `intent`: step-specific `choice` (`OPTIONS[step]`).
   - `DANGER`: `distress` (`noul`) + `medicine` (`choice`: `usual | overdose | hopeless | story | none`).
   - `ASIDE`: `off` (`noul`, never call again), `end` (`noul`, end this call), `time` (`noul`, mentions a time).
   - `BACK` (when `wasAway`): `back` (`noul`, only saying "I'm back").
   - `SECRET` (when `book.kind === 'fiction'`): `secret` (`noul`, asking for a mystery spoiler).
4. **Exact Thresholds:**
   - `soundsInDanger`: `overdose > 0.8 || (distress.noul > (off?.noul > 0.93 ? 0.7 : 0.35) && (usual + story <= 0.35 || hopeless > 0.2))`.
   - `OFF = 0.93` (never call); `end > 0.9 && !timed` (stop); `sure >= 0.45` (accept choice); `notNow` sum `> 0.6` (`tomorrow`); `timed = time > 0.6`; `secret > 0.6` (refuse spoiler without calling chat); `back > (answer ? 0.11 : 0.45)`.
   - While answering a book question, a parallel Prism groundedness check requires `known.noul >= 0.4`, else caller says `later`.
   - **Fail-safe on Prism error:** Any `harmIn(text) !== null` (`'sure'` or `'maybe'`) triggers distress.
5. **Output Safety & Hygiene (`call.js`, `lines.js`):**
   - `tidy()` strips sentences containing snake_case internal tags (`/[a-z]_[a-z]/i`), markdown, emojis, `"Adhoori:"` prefixes, and trailing questions from LLM outputs.
   - `HE_OR_SHE` regex rejects Hindi gendered listener verbs (e.g., *"तुम कर रही हो"*), falling back to gender-neutral hand-written lines.
   - `rememberThem()` quotes the reader's last `life`/`tried` note (>=4 words) **verbatim**—never passed to any LLM; skips Roman Hindi or incompatible scripts.
   - `translations` map caches `mayura:v1` lines (cleared at 500 entries), **never caching** lines containing `vars.reason` or `UPLOADED` (`'Your upload'`) books.
   - `isRomanHindi(text)` detects Latin-script Hindi to trigger Devanagari transliteration (`reasonSpoken`) on book start.

---

## 6. Scheduler & Web Push (`server/scheduler.js`, `server/push.js`)

### Scheduler Constants & Tick Logic
- Tick interval: **15 seconds** (in `index.js`).
- `RING_MS = 45_000` (unanswered ring timeout); `IDLE_MS = 10 min` (auto-end active call & erase stored goodbye `says`/`turn`); `LATE_OK_MS = 15 min` (stale promise/push suppression); `JUST_CALLED_MS = 30 min` (suppresses immediate re-ring after hangup/decline).
- **`tick(db, at, hasVoice)`:**
  1. Transitions expired `ringing` calls: `kind === 'now'` or `call.lastAt` (voice busy at pick-up) → `cancelled`; else `missed()` (checks `call.shown || has pushSubs` before incrementing `ignoredStreak` and applying `adaptBitWords('missed')` once per local date via `missedOn`). Suppresses push if `at - rungAt > 15 min` (server sleep protection).
  2. Ends `active` calls idle >=10 min; nulls `says`/`turn` on `ended` calls >=10 min old.
  3. Queries eligible users (`plan != 'read'`, active open book or scheduled promise, no ringing/active call); checks `inWindow`, `nextDue`, `hasVoice` (which also triggers `tryVoice()` unheard probe at most once/min when `keyWorks()` is not `true`).
  4. Moves `scheduled` promises to `ringing` or inserts new `session`/`reminder` calls. Each user runs inside an isolated `db.tx` `safely` wrapper.
- **`resumeRings()`:** On server startup, re-rings interrupted non-`now` calls if still in window, same local day, and `hasVoice`, else cancels.
- **`callsFrom()` / `pendingPromise()`:** Ensures promises cannot exceed `PLANS[plan].callsPerDay` (shifts overflow promises to same time tomorrow).
- **`stopCalling()`:** Sets `plan = 'read'`, `ignoredStreak = 0`, deletes scheduled promises, cancels ringing non-`now` calls.

### Web Push (`server/push.js`)
- Zero-payload Web Push with ES256 VAPID JWT signed via `node:crypto`. EC P-256 keypair generated once and persisted in `meta` (`key = 'vapid'`).
- Endpoint validation (`isPushEndpoint`): `https:` only, no port/userinfo, <=2000 chars, hostname strictly matched to `fcm.googleapis.com`, `web.push.apple.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`. `redirect: 'error'`, 10s timeout.
- Deletes subscriptions automatically on HTTP `404`/`410`.
- *Note:* `CONTACT` is currently `mailto:hello@example.com` (placeholder to replace before public launch).

---

## 7. HTTP API & Server Controls (`server/index.js`)

### Authentication, CSRF & Headers
- Cookie `rid`: 32 random bytes base64url (43 chars), `HttpOnly; SameSite=Lax; Max-Age=34560000` (`400 days`), `Secure` when `TRUST_PROXY=1` and `x-forwarded-proto: https`. Stored only as SHA-256 `ridHash`.
- Every non-GET `/api/*` request requires header `x-adhoori: 1` and `content-type: application/json` (except `POST /api/books/upload` multipart and `POST /api/calls/:id/turn` raw `audio/wav`).
- All resource IDs are scoped to the authenticated `user.id`. Errors return `{ error: "<plain words>" }`.
- Security headers on responses:
  - `Content-Security-Policy`: `default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com https://api.fontshare.com; font-src 'self' https://fonts.gstatic.com https://cdn.fontshare.com; img-src 'self'; media-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  - `X-Content-Type-Options: nosniff`, `Permissions-Policy: microphone=(self)`, `Referrer-Policy: same-origin`.

### Endpoint Reference

| Method & Path | Body / Query | Response | Notes |
|---|---|---|---|
| `GET /healthz` | — | `text/plain` `ok` | Liveness check |
| `GET /api/config` | — | `{ live, languages, plans, window, pushKey }` | No reader cookie required |
| `GET /api/me` | — | `{ user, books, nextCallAt, dropNotice, voiceOff }` | Creates cookie if absent |
| `PATCH /api/me` | `{ tz?, lang?, plan?, sessionTime?, dropNotice?: null }` | Same as `GET /api/me` | Validates IANA TZ, lang, plan, `HH:MM` |
| `DELETE /api/me` | — | `{ ok }` | Cascades deletion + clears cookie + `emptyLog()` |
| `GET /api/library` | — | `[{ id, title, author, kind, credit, image, chapters:[{title}] }]` | Demo + caller's uploads |
| `POST /api/books/start` | `{ bookId, chapter, reasonKind, reasonText }` | `{ userBook, suggestion \| null }` | `harmIn` check; triggers `transliterate` & `pickChapter` |
| `POST /api/books/upload` | `multipart/form-data`: `file[]`, `title`, `author`, `kind`, `startPage`, `language` | `{ bookId, title, chapters, missing }` | 25 MB/file, <=59 parts, async chapter enrich |
| `POST /api/userbooks/:id/activate` | — | `{ ok }` | Sets active book |
| `PATCH /api/userbooks/:id` | `{ chapter, para? }` or `{ status: 'dropped'\|'reading' }` | `{ userBook }` | Rewinding removes last bit from counts |
| `GET /api/userbooks/:id/bit` | — | `{ bit, image, hook, progress, tryThis, askThis }` or `{ finished: true, partial }` | Current bit to read |
| `POST /api/userbooks/:id/finish` | `{ to: Position, seconds }` | `{ progress, tryThis, askThis, endsChapter, endsBook, bitWords, partial }` | Updates `bits`, streak, marks call `led` |
| `POST /api/userbooks/:id/note` | `{ kind, text }` | `{ note }` | `harmIn` check; max 200 notes/day |
| `GET /api/userbooks/:id/listen` | `?at=c.a.b&chunk=n` | AAC stream (`x-chunks` header) | Cached 1 min (<=50 MB), HTTP `206` range support |
| `GET /api/memory` | — | `{ notes, stats }` | `bitsRead`, `wordsRead`, `callsAnswered`, `callsThatLedToReading`, `usualTime` |
| `DELETE /api/memory/:id` | — | `{ ok }` | Owner-checked delete |
| `POST /api/calls/now` | `{ userBookId }` | `{ call }` | Any hour; bypasses plan daily cap |
| `GET /api/ring` | — | `{ call: null \| { id, kind, title, author, image, line, lang } }` | Sets `calls.shown = 1` |
| `POST /api/calls/:id/answer` | — | `CallTurn` | Starts call state machine |
| `POST /api/calls/:id/decline` | `{ again: minutes \| null }` | `{ ok, nextCallAt }` | Optionally reschedules |
| `POST /api/calls/:id/turn` | `?n=<rand>&late=1`, JSON `{ text }`/`{ event, chunk }` or raw `audio/wav` <=1.5 MB | `CallTurn` | `n` idempotent (cached 10 min incl. goodbye) |
| `POST /api/calls/:id/hangup` | — | `{ ok }` | Ends call; clears state (keeps goodbye 10 min) |
| `GET /api/calls/:id/audio/:n` | `Range` optional | AAC stream | Cached 1 min, `206` for non-`bytes=0-` (iPhone Safari) |
| `POST /api/push` | Browser `PushSubscription` | `{ ok }` | Endpoint allowlisted |

### Rate Limits, Concurrency & Spend Protection
- **Body & slow-loris guards (`readBody`):** JSON max `16 KB`; WAV max `1.5 MB`; upload max `25 MB`/file, `<=59` multipart parts. Every 20s requires `>= max(32 KB, contentLength / 45)` bytes received (15-min ceiling) else destroys socket.
- **Concurrency gates (`door`):** `adding` allows max **5** concurrent uploads (<=30 MB combined, 1 per user); `listening` allows max **100** concurrent WAV turns (1 per user).
- **Rate limits (in memory):** 200 new readers/hour/IP, 300 req/min/reader (all), 60 req/min/reader (paid), 12 calls/day/reader, 5 uploads/day/reader, 30 uploads/day/IP, 200 notes/day/reader.
- **Spend tracking (`AsyncLocalStorage` `payer` + `holds`):** Every paid call reserves an upper-bound INR hold before calling Sarvam (`0.02 + len * PER_CHAR` or `pages * ₹0.50`). Enforces: global `spendCap`, reader `spendCap / 4`, IP `spendCap / 2`. Timeouts retain the hold for **10 minutes**. Reaching the cap returns HTTP `503` (active calls fall back to hand-written lines).
- **Proxy IP resolution:** When `TRUST_PROXY=1`, reads platform header (`fly-client-ip`, `cf-connecting-ip`, or `x-real-ip` depending on `FLY_APP_NAME`/`RENDER`/`RAILWAY_ENVIRONMENT_NAME`), else last entry of `x-forwarded-for`.

---

## 8. Frontend Architecture (`public/`)

### SPA Shell & Routing (`public/app.js`, `public/index.html`, `public/tokens.css`)
- Hash router: `#/start`, `#/start/own`, `#/start/where`, `#/start/why`, `#/start/offer`, `#/start/when`, `#/read`, `#/calls`, `#/books`.
- DOM helper `h()` uses `createElement` + `textContent`/text nodes exclusively—never `innerHTML` with data.
- `tokens.css` defines CSS variables for day/night (`@media (prefers-color-scheme: dark)`), reduced motion (`--t: 0ms`), fonts (`Anton`, `Khand`, `General Sans`, `Space Mono`, `Literata`, `Noto Sans/Serif Devanagari`), glass blur (`blur(22px) saturate(1.05)`), and marigold accent (`#c2410c` day / `#f4b23e` night) separated from crimson errors (`#8e1a45` / `#f58aac`).
- Integrates with call module strictly via:
  ```js
  import { initCalls, startCallNow } from './call-ui.js';
  initCalls({ onChange: () => refresh() });
  startCallNow(userBookId);
  ```

### Call Overlay & Audio Capture (`public/call-ui.js`, `public/recorder.js`, `public/recorder-worklet.js`)
- Isolated inside `<div id="call-root"></div>`; every CSS class prefixed `call-`.
- **Dual `<audio>` deck** (`decks[0..1]`) for seamless back-to-back clip playback and barge-in cancellation.
- **Voice Activity Detector (`VoiceDetector`, pure JS in `recorder.js`):**
  - 16 kHz Int16 PCM via `AudioWorkletNode('pcm16k')` behind a 7.2 kHz low-pass `BiquadFilterNode`.
  - `FRAME_MS = 20`, `KEEP_BEFORE_MS = 200` (pre-roll), `MIN_SPEECH_MS = 120` (catches 200ms `"stop"`), `NOT_SPEECH_GAP_MS = 400`, `END_SILENCE_MS = 900`, `MAX_CLIP_MS = 28000`, `MIN_LEVEL = 0.008`.
  - Adaptive noise floor (`×3.5`, and `×2.5` higher threshold while `ownAudio` is playing to resist echo); encodes 44-byte RIFF/WAVE header in browser (`toWav`).
- **Turn reliability:** `TURN_MS = 30000`, random starting turn number `n` per page so reloads/duplicate tabs cannot collide, automatic `late=1` tagging for speech captured before previous reply finished.
- **Quick replies & typing fallback** when mic is denied, muted, or unavailable; Screen Wake Lock API during calls.

### Service Worker (`public/sw.js`)
- Push-only (intentionally no `fetch` handler, zero offline caching).
- Fetches `/api/ring` (`cache: 'no-store'`) on push event to populate notification body/icon; shows fallback text if offline or replaces ring notification with `"Your book called"` when `call === null`.

---

## 9. Testing & Verification

### Automated Suite (`npm test` — `node --test "test/*.test.js"`)
Latest verified run (28 Dec 2026, clean tree @ `f150cf7`): **465/465 pass, 0 fail, 0 skipped (~51.4s)**. No network or API key required.

| Test File | Coverage Area |
|---|---|
| `test/books.test.js` | Paragraph splitting, Gutenberg stripping, chapter detection, `nextBit`, `adaptBitWords`, `lastRead`, chunking |
| `test/planner.test.js` | DST-safe TZ conversion, call windows, `nextCall`, `afterIgnored`, extensive `parseWhen` Hinglish/Devanagari/English suite |
| `test/sarvam.test.js` | All 8 Sarvam routes, retry/refusal/timeout, spend tracking, error redaction, `parseDocument` cursor pagination |
| `test/upload.test.js` | File sniffing, Kindle/DRM/HEIC/EPUB rejection, PDF bomb protection (sandboxed fork), OCR assembly, script detection |
| `test/call.test.js` | Full state machine, 12-language danger/"never call"/stop, echo stripping, `late=1`, spoiler/groundedness guards, memory recall, excuse push caps |
| `test/content.test.js` | Demo book schema validation, evidence checks, word limits, SVG asset presence |
| `test/recorder.test.js` | `VoiceDetector` barge-in (incl. 1-word `"stop"`), adaptive noise floor, WAV header encoding |
| `test/server.test.js` | Auth/CSRF, every HTTP endpoint, idempotent `n`, `206` byte ranges, rate/spend/hold limits, scheduler, sleep protection, Web Push, erasure |

### Offline Stand-In & Live Probe
- **`test/fake-sarvam.js` + `test/dev-fake.js` (`npm run dev:fake`):** Mirrors every Sarvam endpoint with matching error codes, keyword-based Prism, and playable short WAV speech on port 3000 with a temporary DB.
- **`test/check-live.js` (`npm run check:live`):** Sends tiny live requests to every Sarvam product (~₹1.12 total) and prints pass/fail + cost estimate.

---

## 10. Deployment & Operations

### Environment Variables (`.env.example`)
| Variable | Default | Description |
|---|---|---|
| `SARVAM_API_KEY` | *(required for voice/OCR)* | Sarvam dashboard key; never commit |
| `SARVAM_BASE_URL` | `https://api.sarvam.ai` | Optional override (used by tests) |
| `PORT` | `3000` | HTTP listen port |
| `DAILY_SPEND_CAP_INR` | `100` | Daily estimated INR cap across all readers |
| `TRUST_PROXY` | `0` | Set to `1` behind Render / Railway / Fly HTTPS proxy |
| `DATA_DIR` | `./data` | Persistent disk directory for `adhoori.db` |

### Hosting Requirements
- Single always-on **Node >= 24.2** process (scheduler ticks in-process), **1 GB RAM** (fits 5 concurrent uploads + 128 MB PDF fork comfortably), persistent volume mounted at `DATA_DIR`, **HTTPS** (required for mobile mic & Web Push), and `TRUST_PROXY=1`.

---

## 11. Known Technical Debt, `// shortcut:` Items & Open Gaps

### Documented Codebase Shortcuts
| Location | Shortcut | Upgrade Trigger |
|---|---|---|
| `server/push.js:5-6` | `CONTACT = 'mailto:hello@example.com'` | Replace before public launch |
| `server/call.js:192` | Hardcoded *Hound* character names in `NAMES` | Extract names dynamically per book if uploaded novels trigger false helplines |
| `server/call.js:635` | In-memory `translations` map cleared at 500 entries | Use persistent/LRU cache if translation spend grows |
| `server/enrich.js:4` | `MAX_CHARS = 40_000` per chapter | Chunk long chapters if summaries miss endings |
| `server/index.js:119` | Rate limits (`hits`) in memory (reset on restart) | Move to DB/Redis for multi-instance scale |
| `server/index.js:150` | IP spend map (`spentFrom`) in memory | Move to DB/Redis for multi-instance scale |
| `server/index.js:501` | Audio cache evicts past 50 MB / 1 min TTL | Persist clips on disk when replay volume justifies it |
| `server/index.js:578` | Single enrichment attempt per chapter | Add retry counter if failures become common |
| `server/sarvam.js:40` | Introductory chat pricing valid till **31 Dec 2026** | Update `PRICE.chatIn`/`chatOut` after 31 Dec 2026 |
| `server/scheduler.js:121` | Scans all callable users on each 15s tick | Index a `nextDueAt` column past thousands of users |

### Verification & Minor Bug Gaps
1. **`npm run check:live`:** Last full run passed **9/10** (`chatJson` returned `age: 0` instead of `null` 2/20 times); check in `test/check-live.js` was relaxed and verified standalone, not rerun end-to-end.
2. **Real device & human voice:** Not yet tested on physical Android/iPhone Safari, real human mic audio, or by native speakers of the 9 languages beyond Hindi/Hinglish/English.
3. **Minor UI bug:** `public/app.js:202-203` has a duplicate identical ternary condition (`me.nextCallAt && me.nextCallAt <= Date.now()`).
4. **Contrast finding:** Final screenshot audit flagged low contrast (`1.04–1.98`) on the `"07-when, bad time"` error state.
5. **Known caller accuracy limits:** Final danger eval missed 9/133 danger phrases and false-triggered on 11/135 harmless ones; callback time spoken with `"bye"` is dropped in the 9 languages other than Hindi/Hinglish/English.
