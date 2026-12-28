# Adhoori

**The book you stopped reading calls you back.**

*Adhoori* means "unfinished". Pick a book you gave up on, say why you started it, and read it in
3-minute bits of the book's own words. If you stop, it rings you. A friendly voice reminds you where you were,
asks one question, and reads the next 3 minutes to you on the call.

Built for the Sarvam Year-End Hackathon, track: Read More Books.

![Four screens: pick a book, read the next bit, choose when it may call, and the call itself at night](docs/screens.png)

## Why

Most people do not need another book. They need to get back to the one they left. Notifications are easy to ignore.
A call isn't.

A short weekly call has made a self-help book work better before: in a 2012 trial with 133 people, 24% recovered from
insomnia with the book alone, and 61% with the same book plus a 15-minute call each week
([PubMed 22264332](https://pubmed.ncbi.nlm.nih.gov/22264332/)). Those callers were people and the subject was sleep, so
this shows the idea is worth trying, not that this app works as well.

## What it does

- **Bits, not summaries.** You read the author's words, about 3 minutes at a time. Bits grow after you finish three in a row and shrink when you miss.
- **A call that reads to you.** It recaps where you stopped, asks if you tried the last chapter's idea or what stayed with you, then reads on. Interrupt it any time.
- **"When should I call?"** It rings at the time you say. If your plan has no calls left today, it tells you and offers tomorrow.
- **Three plans.** You choose how hard it pushes.

| Plan | Calls it may start | When you make an excuse |
|---|---|---|
| Read | None | It never pushes |
| ReadSure | 2 a day | Offers once more, then asks for a time |
| ReadSure+ | 3 a day | Up to 3 friendly pushes, then asks for a time |

- **Your own book.** Upload a PDF or text file, or photograph the pages.
- **12 ways to talk.** Hinglish, Hindi, English and 9 more Indian languages. The book stays in its own language.
- **"What I remember about you."** The next call opens with your own words from last time. Books lists every note it keeps, with a delete button on each.
- **Three places, one next tap.** Read, Calls and Books. Starting takes a few taps, and each screen has one coloured button: the next thing to do.

Limits built into code, not left to a model: no calls before 7 am or after 10 pm, clear words for "stop" end the call,
three ignored calls drop your plan by one level (a ring you had no way to hear does not count), and the caller is only given the pages before your place in the book, the bit it
is reading, and a one-line teaser of the chapter you are on.
If someone sounds in danger, it drops the book, gives the Tele-MANAS helpline (14416) with a button to call it, and stops calling.
Words that may only be an accident, a medicine or a joke are judged by Sarvam Prism, and count as danger if it does not answer.

## How it uses Sarvam

| Product | Job |
|---|---|
| Saaras v4 | Hears you, including mixed Hindi and English |
| Sarvam Prism | Decides what you meant: free, busy, an excuse, a question, or in distress. Also tells when the answer to your question is still to come in the book, so she never spoils it or makes one up |
| Sarvam 105B (conversations) | Words the recap and short replies, using only the pages before your place and that teaser |
| Sarvam 105B | Writes chapter hooks for uploaded books, checked against the book's own words |
| Bulbul v4 Flash | Speaks and reads the book, streamed |
| Document AI | Reads uploaded pages and scans |
| Translate | Carries the caller's own lines into other languages |
| Transliterate | Turns a reason typed as "subah jaldi uthna hai" into Hindi letters, so the Hindi voice can read it |

## How it looks, and why

One painted world, from [isocodelabs.com](https://isocodelabs.com), sits behind every screen: a sky, a strip of flowers and an open book.
Words sit on quiet glass panels, and the book's text on a plain sheet.

Only the next tap has colour. It is marigold: a deep one by day, a bright one at night.

| Choice | Reason | Evidence |
|---|---|---|
| One coloured thing per screen | The one thing that differs gets noticed and remembered | The von Restorff effect, a long-known memory finding |
| Yellow to orange for that thing | Across 64 countries people link yellow and orange with lively, good feelings | [132 studies, 42,266 people](https://pmc.ncbi.nlm.nih.gov/articles/PMC12325498/) |
| Blue and green around it | The same review links them with calm | As above |
| Dark ink on warm paper for the book | Dark text on light is read more accurately | [Piepenbrock 2013](https://pubmed.ncbi.nlm.nih.gov/23654206/) |

We found no study that shows a colour makes people read more, so we do not claim it, and a
[2015 review](https://pmc.ncbi.nlm.nih.gov/articles/PMC4383146/) warns that firm rules from colour psychology are premature.
Every text and button colour was checked for contrast (4.5 to 1 or better), and the marigold stays apart from the error colour in
simulations of colour blindness. Motion stops when the device asks for less of it.

## Run it

Needs Node 24.2 or later.

```bash
npm install
```

Try everything without a key. Speech is a placeholder tone and replies are stand-ins:

```bash
npm run dev:fake
```

For the real thing, copy `.env.example` to `.env`, add your key from the
[Sarvam dashboard](https://indus.sarvam.ai/key-management), then:

```bash
npm start
```

Open http://localhost:3000. If another program uses that port, set `PORT` in `.env`. `npm test` runs the tests. `npm run check:live`
makes tiny real calls to each Sarvam product, about ₹1 in all.

A call with one 3-minute reading costs about ₹6 to ₹9 before GST by Sarvam's price list, almost all of it speech. `DAILY_SPEND_CAP_INR`
in `.env` stops new voice work once the day's estimate reaches it, one reader can use at most a quarter of it, and one
network address at most half. Raise it before several people on one Wi-Fi try the app.

To host it: one always-on Node 24 process with 1 GB of memory and a disk that survives restarts (set `DATA_DIR` to it), `TRUST_PROXY=1` behind the host's
proxy (without it all visitors count as one address and share its limits), and HTTPS, because browsers only allow the microphone on secure pages.

Calls ring while the app is open. With notifications allowed, a notification tells you when it is closed (on an iPhone, add the app to
your Home Screen first). It does not call a phone number.

## What is kept

Your place in the book, your plan and settings, why you started, the text of books you add, when you read and were called, the address
your browser gives for notifications if you allow them, and short notes. Notes can hold your own words from a call, and you can delete each one. Audio is never stored by this app. The rest of a call's
words are erased when it ends, the last goodbye about 10 minutes later.
"Delete everything" removes all of it from this app. Uploaded PDFs and photos are read by Sarvam, which keeps them on its own schedule (up to 45 days).

## Credits

*How to Live on 24 Hours a Day* by Arnold Bennett and *The Hound of the Baskervilles* by Arthur Conan Doyle, from texts prepared by
Project Gutenberg volunteers. Both are out of copyright in India. A short exchange with racist wording in chapter 4 of the
*Hound* is left out, because the app reads aloud. The preface of *How to Live* and the dedication of the *Hound* are left out too. The chapter pictures were drawn for this project.
The sky, flowers and open book come from isocodelabs.com, our own site.

Fonts: Anton, Khand, Literata, Noto Sans and Serif Devanagari and Space Mono from Google Fonts, and General Sans from Fontshare.
