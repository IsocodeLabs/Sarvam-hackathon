# Product Requirements Document (PRD) — Adhoori

| Field | Value |
|---|---|
| **Product Name** | **Adhoori** *(Hindi for "unfinished" — working name, pending final user confirmation)* |
| **Pitch** | *"The book you stopped reading calls you back."* |
| **Event & Track** | Sarvam Year-End Hackathon — **Read More Books** |
| **Submission Deadline** | **30 December 2026, 12:00 AM IST** (midnight at the end of 29 Dec 2026) |
| **Repository** | `https://github.com/IsocodeLabs/Sarvam-hackathon` (`main`, commit `f150cf7`) |
| **Document Status** | Baseline reflecting shipped implementation as of `f150cf7` (28 Dec 2026) |
| **Primary Design Source** | [CONTRACT.md](./CONTRACT.md), [DEMO.md](./DEMO.md), [README.md](../README.md) |

---

## 1. Problem Statement & Opportunity

Most readers do not need another book recommendation or summary app—they already have unfinished books sitting on their shelf or phone. Ordinary push notifications are easy to swipe away; a friendly phone-style voice call is much harder to ignore.

### Supporting Evidence (with Honest Caveats)
- **Accountability call precedent:** In a 2012 randomized trial with 133 participants ([PubMed 22264332](https://pubmed.ncbi.nlm.nih.gov/22264332/)), 2% recovered on a waiting list, 24% with a self-help book alone, and 61% with the same book plus a weekly 15-minute phone call. *Caveat:* those callers were humans and the book covered sleep, so this validates the concept as worth testing—not that an AI reading caller achieves the same effect size.
- **Why people quit books (internal research synthesis from session logs):** Surveys and reader discussions highlight boring/slow pacing, wrong timing or mood, phone distraction/shrinking attention, difficulty/lost thread, and lack of time—not just book quality.

### Competitive Differentiation
Another entry in the *Read More Books* track (*ReelToRead*) uses a character calling readers with 3-minute fiction scenes. **Adhoori** differentiates on three pillars:
1. **The reader's own unfinished book** (fiction *or* non-fiction, including PDF/photo/`.txt` uploads).
2. **Reader-specific accountability**—capturing *why* they started, recalling their own words verbatim on the next call, and keeping promised callback times.
3. **Configurable excuse handling** (`Read`, `ReadSure`, `ReadSure+`) grounded in general sales objection-handling principles, strictly bounded by safety and consent guardrails.

---

## 2. Goals, Non-Goals & Locked Product Decisions

### Goals
- Help readers finish books they already abandoned—in the **book's own words**, ~3 minutes at a time.
- Lower the activation energy to resume via an in-app voice call that recaps prior text, asks one question, handles common excuses, and reads the next bit aloud.
- Support both **fiction** (spoiler-free) and **non-fiction** (actionable `tryThis` prompts and reason-based chapter recommendations).
- Provide effortless onboarding (**Start**) and calm, 3-place navigation (**Read**, **Calls**, **Books**).
- Support **12 Indian conversation languages** while keeping each book in its original language.
- Enforce ethical, safety, privacy, and cost limits in **deterministic code**, not solely via prompts.

### Non-Goals (Current Scope)
- **No PSTN / real phone-network dialing:** Calls ring inside the web app (requiring HTTPS on mobile for mic/push). Telephony/KYC is out of scope unless approved later.
- **No book summaries replacing the book:** Readers hear and read the author's actual text, not condensed abstracts.
- **No EPUB, Kindle (`.mobi`/`.azw`), DRM-locked e-books, or Apple HEIC imports** at this stage.
- **No user accounts / passwords / multi-device cloud sync:** Identity is a private browser cookie (`rid`).
- **No ClearQuote branding, code, links, or claims** (explicit user rule).
- **No unverified colour-psychology claims:** Research found no proof that any colour increases reading volume.

### Locked Product Decisions (from Claude Memory & Project Context)
| Decision | Rule |
|---|---|
| Audience & genre | All readers; **both fiction and non-fiction** |
| Plan naming | `Read`, `ReadSure`, and `ReadSure+` are **tiers inside the app**, not the app's name |
| Excuse replies | May apply general objection-handling ideas in original words (never quote or copy sales authors) |
| Brand hygiene | Never mention or reuse ClearQuote |
| Visual system | Inspired by `isocodelabs.com`: painted world background, glass panels, plain warm paper for book text, 3 nav places, one marigold CTA |
| Default consent | New readers start on **`read`** (0 app-initiated calls) until they explicitly opt into calls |
| Hosting & PSTN | Not yet approved by user — ask before provisioning or adding telephony |
| Repo & keys | Public GitHub `IsocodeLabs/Sarvam-hackathon` under `dex-mishra` (no-reply commit email); `.env` kept local only |

---

## 3. Target Users & Personas

1. **The Abandoned Non-Fiction Reader:** Started a productivity, finance, or self-help book (e.g., *How to Live on 24 Hours a Day*) for a concrete life goal ("money and career"), quit around chapter 2, and wastes evenings scrolling. Needs small daily pulls tied to *why* they started and one tiny action to try.
2. **The Lapsed Fiction Reader:** Started a mystery/novel (e.g., *The Hound of the Baskervilles*) for the story, forgot who the characters were, and stopped. Needs a spoiler-free recap and an immersive read-aloud hook to pull them back.
3. **The Bring-Your-Own-Book Reader:** Has a PDF, `.txt`, or photos of physical book pages sitting half-read. Wants to photograph or upload 20 pages at a time without creating an account.
4. **The Hackathon Judge (Evaluator):** Opens the app on mobile or desktop, expects zero login friction, wants to feel the product value (ring → excuse → live read-aloud → interrupt → promise callback → memory → safety) within 90 seconds.

---

## 4. Functional Requirements

### F1. Onboarding (`#/start`)
One question per screen; one tap per answer; draft survives page reload via `sessionStorage`.

| Step | Route | Behavior |
|---|---|---|
| 1. Pick a book | `#/start` | Choose a demo book or tap **Your own book** (`#/start/own`). |
| 2. Upload (optional) | `#/start/own` | Add `.txt`, one PDF (cut to max 20 pages from `startPage`), or up to 20 JPG/PNG page photos. Select title, author, `fiction`/`nonfiction`, and book language. Shows clear errors for unsupported/locked/damaged/short (<150 words) files and lists unreadable pages. |
| 3. Where you stopped | `#/start/where` | Select starting chapter (resumes existing place if already opened). |
| 4. Why you started | `#/start/why` | Shown for non-fiction (skipped/set to `story` for fiction). Pick `money`, `health`, `relationships`, or `other` plus optional free-text reason (max 500 chars; screened for self-harm). |
| 5. Chapter suggestion | `#/start/offer` | For non-fiction with a reason text and >=2 chapters, Sarvam Prism may suggest a better-matching chapter; reader can accept or keep their selection. |
| 6. When to call | `#/start/when` | Choose daily session time (`HH:MM`, 07:00–22:00) and call plan (`Read`, `ReadSure`, or `ReadSure+` with confirmation). |

### F2. Demo Library & Bookshelf
Two public-domain demo books (Project Gutenberg, out of copyright in India), each with cover art and one custom-drawn illustration per chapter:
- ***How to Live on 24 Hours a Day*** — Arnold Bennett (`how-to-live`, non-fiction, 12 chapters, 11,159 words, PG #2274). Preface removed.
- ***The Hound of the Baskervilles*** — Arthur Conan Doyle (`hound`, fiction, 15 chapters, 58,929 words, PG #2852). Dedication and a short exchange with racist wording in chapter 4 removed.

Uploaded books are private to the reader's `rid` cookie. Uploads exceeding 20 PDF pages or originating from photos are marked `partial` (`{ nextPage: number | null }`) so the app prompts the reader to add subsequent pages once finished.

### F3. Adaptive 3-Minute Reading ("Bits") & Listen Mode (`#/read`)
- Displays the reader's next **bit** verbatim in the book's own language on a plain warm-paper sheet with chapter illustration and progress indicator (`percent`, `wordsLeft`, `minutesLeft`).
- **Bit sizing rules:**
  - Starts at **450 words** (~3 minutes at 150 wpm).
  - Bounds: **150 min – 900 max words**.
  - Never crosses a chapter boundary; absorbs a trailing chapter remainder under **35%** of target words into the current bit.
  - Snaps cleanly to paragraph boundaries (each paragraph capped at **180 words**).
- **Adaptive growth/shrink:**
  - **+20%** after **3 consecutive finished bits** (`finishedStreak` resets to 0 mod 3).
  - **-30%** on a missed call day (at most once per local calendar day per book; *not* applied if the reader had no way to hear the ring).
- **Listen in-app:** Streams AAC audio of the current bit (or a specific passage) directly on the Read screen with chunked playback.
- **Post-bit completion:** Records completion (`bits` row), advances position, shows chapter `tryThis` (non-fiction) or `askThis` (fiction) if chapter ended, and lets the reader save an optional note (screened for self-harm).

### F4. Push Plans & Guardrails (`#/calls`)
Three user-selectable plans (new readers **always** default to `read`):

| Plan | ID | App-Initiated Calls / Day | Excuse Pushes / Call | UI Label |
|---|---|---|---|---|
| **Read** | `read` | `0` (manual "Call me now" still allowed) | `0` | No calls |
| **ReadSure** | `sure` | `2` (session + 1 reminder if missed) | `1` | Yes, call me |
| **ReadSure+** | `plus` | `3` (session + reminder + promised callbacks) | `3` | Yes, and push me |

**Code-enforced guardrails (never delegated to an LLM):**
1. **Waking-hours window:** App-initiated calls occur strictly between **07:00 and 22:00** in the reader's own IANA time zone. Manual "Call me now" works at any hour and does not count against daily limits.
2. **Skip if already read:** If the reader finished a bit today (or ended/declined a call near session time), no session call rings.
3. **Daily cap on promises:** A promised callback that would exceed the plan's daily limit is never booked; the caller states today's calls are used up and offers the same time tomorrow.
4. **3-ignored-rings auto-downgrade:** Three consecutive ignored rings drop the plan one level (`plus → sure → read`) and display a persistent `dropNotice` banner. A ring the reader had *no way to hear* (page never polled `/api/ring` AND no Web Push subscription) does **not** count as ignored and does not shrink the bit.
5. **Consent override:** Saying "stop" hangs up immediately; saying "never call me" sets `plan = 'read'`, cancels scheduled promises/rings, confirms, and ends.
6. **Voice availability gate:** Calls never ring when `SARVAM_API_KEY` is missing, refused, spend-capped, or speech synthesis hasn't succeeded on a recent probe. `Calls` displays a plain-language `voiceOff` reason while keeping reading functional.

### F5. Live Voice Caller & Conversation Flow (`#call-root`)
In-app phone-style call overlay (`call-ui.js`) using a warm AI reading-friend persona (**Adhoori**, female companion voice except Punjabi where Sarvam's conversational voice is male). Lines are kept <= 45 words, one question at a time, never teasing the *person* (only lightly teasing the *excuse*).

**Canonical Call Flow:**
1. **Ring & Answer / Decline:** Full-screen incoming ring ("Your book is calling") with book cover, title, and line. Reader may **Answer**, **Not now**, or **Call me in 30 minutes**. Rings time out after **45 seconds**.
2. **Greet:** Identifies Adhoori and book title, asks if free for 3 minutes (`session`, `reminder`, `promise`, or `now` variants).
3. **Open the Book:**
   - *At start of book:* States why they started (if provided), then offers the chapter hook.
   - *Mid-book:* Gives a 2–3 sentence **recap** strictly from text before current position, optionally quotes the reader's **last note word-for-word** (never passed through an LLM, preventing hallucinations), and asks **one question**: non-fiction chapter start → *"did you try `tryThis`?"*; otherwise → *"what stayed with you?"*.
4. **Hook & Offer:** Speaks the current chapter's spoiler-free `hook` (rephrased lightly by LLM with strict guard against blaming the listener), then asks *"shall I read the next 3 minutes?"*.
5. **Read Aloud (`voice: 'book'`):** Streams the next bit chunk-by-chunk in the book's own language and narration voice. Advances saved position **only** per chunk actually heard (`heard`). Any interruption pauses playback and resumes from the same chunk afterward. Supports tapping/speaking ahead, mute, and typing fallback (max 500 chars) + quick reply chips.
6. **After Bit & Reflection:**
   - *Non-fiction:* Offers one concrete action to try today (`tryThis` at chapter end, or drawn from the bit mid-chapter).
   - *Fiction:* Asks `askThis` at chapter end, else *"what do you think so far?"*.
   - Asks *"When should I call next?"* (skipped on `read` plan or when book/uploaded pages are finished).
7. **Promise & Summary:** Repeats understood callback time back, books the promise, says goodbye, and displays an end-of-call summary (minutes/words read, next call time, or helpline card if distress occurred).

**Special Mid-Call Intents:**
- **Barge-in / Interruption:** Speaking over the caller stops playback. Her own echoed words are stripped before processing; leftover reader words (e.g., *"stop"*, a question) still execute.
- **Late speech (`late=1`):** Speech started before her previous reply finished appends as the second half of the last answer unless it expresses stop, never call, pause, question, call wish, or distress.
- **Question about the book:** Answered strictly from already-read text (`lastRead` + active chunk). For fiction, a Prism spoiler check blocks answers about unsolved plot secrets; a groundedness check returns *"we haven't reached that yet"* if prior text lacks the answer.
- **Reading on their own (`own`):** Congratulates reader, asks which chapter they reached, and skips ahead.
- **Boring:** Never pushes; offers to skip to next chapter, switch/drop the book, or keep reading.
- **Hard / confusing:** Asks which specific idea got stuck, explains from already-read text (or logs a `stuck` note), then returns to the book.
- **Silence:** Prompts once (*"Hello, are you still there?"*); ends politely on repeated silence. Call ends automatically after 10 minutes idle or 40 turns.

### F6. Excuse Handling & Objection Principles
Used only on `sure` (max 1 push) and `plus` (max 3 pushes), rotating unused angles per call:

| Excuse | Angle | Principle (in our own words) |
|---|---|---|
| `no_time` | `small` | Shrink the ask until it fits (*"I'll read, you just listen — 3 minutes"*). |
| `tired` | `passive` | Agree first, then remove all effort (*"I'll do all the work, just rest and listen"*). |
| `useless` | `reason` | Return to the *reader's own reason* for starting, never ours. |
| `no` | `hook` | Show the concrete teaser waiting next, then leave the choice with them. |
| `forgot` | `recap` | Deliver the recap free on *every* plan (removes restart friction); only the follow-up offer counts as a push. |
| `hard` | `explain` | Narrow *"too hard"* down to one confusing word or sentence, then re-offer. |

### F7. Time Understanding & Scheduling
- Deterministic parser (`parseWhen`) handles English, Roman Hinglish, and Devanagari, digits and word numerals (e.g., *"kal 9 baje"*, *"कल सुबह 8 बजे"*, *"in half an hour"*, *"आधे घंटे बाद"*, *"shaam ko 7"*, *"paune 8"*, *"saadhe 6"*, *"9:30 pm"*, *"thodi der baad"*, *"10 minute mein"*, *"parso"*, weekdays, *"raat ko 9 baje"*).
- Never returns a past time or >8 days ahead; bare hours pick the next sensible waking-hour slot; uncertain or negated phrases return `null`.
- For non-Hindi/English scripts or unparsed replies, `sarvam-105b` translates *only the time phrase into English*, then deterministic `parseWhen` reads it; such times (and out-of-window or conditional times) are always **confirmed back** before booking.
- Missed session calls schedule a single **reminder** **45 minutes** after the miss (if still inside 07:00–22:00 and within plan limits).

### F8. 12-Language Support
Conversation languages: `hinglish` (default), `hi-IN` (Hindi), `en-IN` (English), `bn-IN` (Bengali), `gu-IN` (Gujarati), `kn-IN` (Kannada), `ml-IN` (Malayalam), `mr-IN` (Marathi), `od-IN` (Odia), `pa-IN` (Punjabi), `ta-IN` (Tamil), `te-IN` (Telugu).
- Hand-written lines exist for `hinglish`, `hi-IN`, and `en-IN` (Hindi words in Devanagari + English in Latin for optimal Bulbul pronunciation).
- Other 9 languages translate English lines via `mayura:v1` with in-memory caching (excluding lines containing the reader's reason or uploaded-book text).
- Roman Hindi reasons typed in Latin letters are transliterated to Devanagari (`reasonSpoken`) so voices pronounce them naturally.
- The **book text** is always read in its own language (`book.language`).

### F9. Memory, Stats & Data Control (`#/books`)
- **My Books:** Active book, paused/finished/dropped books, switch active book, change chapter, resume/drop, add another book.
- **"What I remember about you":** Lists every saved note (`reason`, `stuck`, `tried`, `life`, `promise`) with its book title and a **Delete** button per note.
- **Stats:** `bitsRead`, `wordsRead`, `callsAnswered`, `callsThatLedToReading` (bit finished during call or within 10 minutes after), and `usualTime`.
- **Delete everything:** Permanently wipes all user rows, uploaded books, notes, calls, bits, push subscriptions, and clears the cookie (`PRAGMA secure_delete = ON` + WAL checkpoint).

### F10. Notifications & PWA
- `manifest.webmanifest` (`standalone` display) and `sw.js` push-only service worker (no offline fetch caching).
- Allows incoming ring notifications when the app tab is closed (iOS Safari requires **Add to Home Screen** first).
- Clicking a notification focuses an existing app tab or opens `/`.

### F11. Safety & Distress Handling
- **Scope:** Active on every call turn (even when paired with "stop" or "never call me", even if the user hangs up before her reply finishes) **and** on typed reason/note submissions (`POST /api/books/start`, `POST /api/userbooks/:id/note`).
- **Two-layer detection:**
  1. Code patterns across English, Roman Hindi, Devanagari, and 9 regional scripts (`harm` / `suicide` / `hint`).
  2. Sarvam Prism evaluates ambiguous cases (accidents, daily medicine, fiction/stories, jokes, idioms) with dual `distress` + `medicine` checks. **Fail-safe:** if Prism is unreachable, ambiguous danger words default to distress.
- **Response:** Drops the book, switches plan to `read`, cancels pending calls/promises, saves **no note**, speaks a calm supportive line with **Tele-MANAS `14416`** (digit-by-digit), and displays an end-screen card with a **"Call 14416"** button (`tel:14416`).

### F12. Visual Design, Navigation & Accessibility
- **World & Surfaces:** Painted sky, flora strip, and open book from `isocodelabs.com` behind every screen (dimmed in dark mode); frosted glass panels for UI chrome; plain opaque warm paper sheet (`--sheet`) for book reading text.
- **Single-accent hierarchy:** One marigold button per screen (`#c2410c` day / `#f4b23e` night) marks the next action; crimson (`#8e1a45` / `#f58aac`) reserved for errors so accent and error remain distinct under colour-blindness simulations.
- **Typography:** Anton + Khand (display headlines, Latin/Devanagari), General Sans + Noto Sans Devanagari (UI), Space Mono (metadata), Literata + Noto Serif Devanagari (book text only).
- **Honest design rationale:**
  - *von Restorff effect:* single coloured CTA draws focus.
  - *Cross-cultural review (132 studies, 42,266 people):* yellow/orange linked to lively/positive, blue/green to calm.
  - *Piepenbrock 2013:* dark ink on light background improves reading accuracy.
  - *Caveat:* a 2015 review warns against rigid colour-psychology rules; **no claim is made that colour increases reading volume.**
- **Accessibility & Responsiveness:** Mobile-first (320px–390px) through desktop (1366px+), WCAG >= 4.5:1 contrast target, keyboard focus management on route changes, `aria-current="page"`, `role="status"` announcements, and `prefers-reduced-motion` support.

---

## 5. Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Performance** | Call audio playback starts quickly in Chromium/Edge via AAC streaming (<1s vs. 4–7s with MP3). Turn-level model calls share a strict 5s–6.5s time budget; hand-written fallbacks keep calls unbroken on timeout. |
| **Cost Control** | Estimated ~₹6–9 per 3-min voice call (before GST). Configurable `DAILY_SPEND_CAP_INR` (default `100`). Max 1/4 cap per reader, max 1/2 cap per IP. In-flight holds prevent concurrent overspend. |
| **Privacy & Data Minimization** | No raw audio stored. Transcripts live only in active call state and are wiped at call end (last goodbye kept 10 min for retry/audio fetch, then cleared). Notes and transcripts are never logged. `SARVAM_API_KEY` is never exposed to clients or logs. |
| **Security** | Strict CSP, `nosniff`, `frame-ancestors 'none'`, `Permissions-Policy: microphone=(self)`, `HttpOnly; SameSite=Lax` cookie, `x-adhoori: 1` CSRF header, sandboxed PDF cutter subprocess, push host allowlist, rate limits, `no innerHTML` with untrusted data (`textContent` only). |
| **Reliability** | Scheduler survives server restarts (`resumeRings`); `emptyLog()` truncates WAL so deleted text doesn't linger; graceful offline/error UI; `dev:fake` mode runs entirely without network or API key. |
| **Browser & Platform** | Modern mobile/desktop Chrome, Edge, Safari. Microphone and Web Push require **HTTPS** (except `localhost`). |
| **Code Simplicity** | Node >= 24.2 plain ESM, zero build step, single dependency (`pdf-lib`). |

---

## 6. Demo Plan & Remaining Launch Checklist

### 90-Second Demo Flow (per [DEMO.md](./DEMO.md), real voice over phone-sized window or HTTPS mobile)
1. **0:00–0:06:** Ring for *How to Live on 24 Hours a Day* (ch. 2, started for money/career).
2. **0:06–0:20:** Answer *"Yaar, time nahi hai."* → ReadSure+ push offer → *"Theek hai, padho."*
3. **0:20–0:48:** Listen 8s → Interrupt with a question → Answers & resumes passage → Jump to end.
4. **0:48–1:00:** *"Kal subah 8 baje."* → Repeats time back → Summary shows tomorrow 8:00 am.
5. **1:00–1:30:** Show PDF upload form (`Start`), 3 plans (`Calls`), delete 1 memory note (`Books`), separate private-window ring for *The Hound of the Baskervilles* (*"Fiction too. No spoilers."*).

### Open Items Remaining Before Submission (30 Dec 2026, 12:00 AM IST)
- [ ] **Confirm final app name** (*Adhoori* is still a working name).
- [ ] **Real device & human voice test:** Test on a physical phone (Android + iPhone/Safari), with a live human microphone, and native speakers in the 9 Indian languages beyond Hindi/Hinglish/English.
- [ ] **Public HTTPS hosting:** Deploy single always-on Node 24 instance (1 GB RAM, persistent disk at `DATA_DIR`, `TRUST_PROXY=1`, HTTPS).
- [ ] **Sarvam credit & cap:** Verify remaining balance (~₹51 of ₹100 estimated spent during testing), top up if needed, and tune `DAILY_SPEND_CAP_INR` for judges.
- [ ] **Rerun full `npm run check:live`** (last full run was 9/10 before relaxing the `sarvam-105b` JSON schema check in `test/check-live.js`).
- [ ] **Replace placeholder VAPID email** (`mailto:hello@example.com` in `server/push.js`).
- [ ] **Record 90-second demo video**, verify teammate Luma registration, and **submit Discord entry form**.

---

## 7. Known Product Gaps & Future Roadmap

| Area | Current Known Gap | Future Improvement |
|---|---|---|
| **Distress detection** | Final eval missed **9/133** danger phrases and falsely triggered helpline on **11/135** harmless phrases (~16/262 missed offline). | Native-speaker phrase audits + expanded Prism benchmark across all 12 languages; dynamic novel character extraction. |
| **9 regional languages** | Speaking a callback time together with `"bye"` drops the time in languages outside Hindi/Hinglish/English. | Run `modelTime` before short goodbye exit when `timed` flag is high. |
| **UI polish** | Low contrast (`1.04–1.98`) flagged on `"07-when, bad time"` error state; duplicate ternary in `public/app.js`. | Fix error state styling and remove duplicate branch. |
| **PSTN telephony** | In-app browser calls only. | Integrate Sarvam telephony / Exotel / Plivo once KYC and budget are approved. |
| **Additional formats** | EPUB and full-book PDFs (>20 pages/batch) unsupported. | Add EPUB parser and multi-batch PDF background ingestion. |
| **Horizontal scale** | Rate limits, IP spend tracking, and audio cache live in memory. | Move limits/counters/audio cache to SQLite or Redis + object storage. |
