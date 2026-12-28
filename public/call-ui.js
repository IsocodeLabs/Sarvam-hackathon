import { openMic, toWav } from './recorder.js';

// Yes, busy, tomorrow at 9 and stop, in the language of the call.
const QUICK_REPLIES = {
  hinglish: ['Haan, padho', 'Abhi busy hoon', 'Kal 9 baje', 'Stop'],
  'hi-IN': ['हाँ, पढ़ो', 'अभी व्यस्त हूँ', 'कल 9 बजे', 'बंद करो'],
  'en-IN': ['Yes, read', 'I am busy now', 'Tomorrow at 9 am', 'Stop'],
  'bn-IN': ['হ্যাঁ, পড়ো', 'এখন ব্যস্ত আছি', 'কাল 9টায়', 'বন্ধ করো'],
  'gu-IN': ['હા, વાંચો', 'અત્યારે વ્યસ્ત છું', 'કાલે 9 વાગ્યે', 'બંધ કરો'],
  'kn-IN': ['ಹೌದು, ಓದಿ', 'ಈಗ ಬ್ಯುಸಿ ಇದ್ದೇನೆ', 'ನಾಳೆ 9 ಗಂಟೆಗೆ', 'ನಿಲ್ಲಿಸಿ'],
  'ml-IN': ['ശരി, വായിക്കൂ', 'ഇപ്പോൾ തിരക്കിലാണ്', 'നാളെ 9 മണിക്ക്', 'നിർത്തൂ'],
  'mr-IN': ['हो, वाचा', 'आत्ता व्यस्त आहे', 'उद्या 9 वाजता', 'बंद करा'],
  'od-IN': ['ହଁ, ପଢ଼ନ୍ତୁ', 'ଏବେ ବ୍ୟସ୍ତ ଅଛି', 'କାଲି 9ଟାରେ', 'ବନ୍ଦ କରନ୍ତୁ'],
  'pa-IN': ['ਹਾਂ, ਪੜ੍ਹੋ', 'ਹੁਣ ਬਿਜ਼ੀ ਹਾਂ', 'ਕੱਲ੍ਹ 9 ਵਜੇ', 'ਬੰਦ ਕਰੋ'],
  'ta-IN': ['சரி, படிங்க', 'இப்போ பிஸி', 'நாளைக்கு 9 மணிக்கு', 'நிறுத்துங்க'],
  'te-IN': ['అవును, చదవండి', 'ఇప్పుడు బిజీగా ఉన్నాను', 'రేపు 9 గంటలకు', 'ఆపండి'],
};
const TURN_MS = 30000;
const ICONS = {
  phone: 'M6.5 3.5h3L11 8 8.8 9.6a12 12 0 0 0 5.6 5.6L16 13l4.5 1.5v3a2.5 2.5 0 0 1-2.7 2.5A16.5 16.5 0 0 1 4 6.2a2.5 2.5 0 0 1 2.5-2.7z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  micOff: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M4 4l16 16',
  keyboard: 'M3 6.5h18v11H3zM7 10.5h.01M11 10.5h.01M15 10.5h.01M8 14h8',
  book: 'M12 6.5C10 5 7 4.5 3.5 4.5v14c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-14C17 4.5 14 5 12 6.5zM12 6.5v14',
};

let onChange = () => {};
let mode = 'idle'; // 'idle' | 'ring' | 'call' | 'done'
let dialog;
let escape; // what Esc does on the screen that is showing

document.head.append(el('link', { rel: 'stylesheet', href: new URL('./call.css', import.meta.url).href }));

export function initCalls(options) {
  onChange = options.onChange;
  root().append(toastBox);
  for (const type of GESTURES) addEventListener(type, unlockSound, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  poll();
}

export function startCallNow(userBookId, opts = {}) {
  if (mode === 'idle') talk(null, userBookId, opts);
}

// ---- small helpers ----

const root = () => document.getElementById('call-root');

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'role' || key.startsWith('aria-')) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'call-icon');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const button = (kind, onclick, ...children) => el('button', { type: 'button', className: `call-btn call-btn-${kind}`, onclick }, ...children);

function picture(image) {
  const src = image?.src ?? image;
  if (!src) return icon('book');
  const img = el('img', { alt: image.alt ?? '', src });
  img.onerror = () => img.replaceWith(icon('book'));
  return img;
}

async function api(path, body, options) {
  const sound = body instanceof Blob;
  let res;
  try {
    res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-adhoori': '1', ...(body && { 'content-type': sound ? 'audio/wav' : 'application/json' }) },
      body: body && (sound ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(TURN_MS),
      ...options,
    });
  } catch {
    throw new Error('We could not reach your book. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong on our side. Try again in a minute.'), { status: res.status });
  return data;
}

function when(ms, timeZone) {
  const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(t);
  const now = Date.now();
  const name = day(ms) === day(now) ? 'Today'
    : day(ms) === day(now + 86400000) ? 'Tomorrow'
    : new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'long' }).format(ms);
  return `${name}, ${new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(ms)}`;
}

const toastBox = el('p', { className: 'call-toast', role: 'status' });
let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBox.textContent = ''; }, 5000);
}

/** Fills the one full-screen dialog. The native modal dialog keeps focus inside and the page behind it inert. */
function show(screen, onEscape, ...children) {
  if (!dialog) {
    dialog = el('dialog', { 'aria-labelledby': 'call-title' });
    dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      escape();
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); escape(); }); // the Android back gesture
    dialog.addEventListener('close', () => { if (mode !== 'idle' && !dialog.open) dialog.showModal(); });
    root().append(dialog);
  }
  escape = onEscape;
  dialog.className = `call-screen call-screen-${screen}`;
  dialog.replaceChildren(...children);
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('#call-title').focus(); // not a button, so a key meant for the page cannot answer or hang up
}

function hide() {
  mode = 'idle';
  dialog.close();
  dialog.replaceChildren();
}

const heading = (text) => el('h2', { id: 'call-title', className: 'call-title', tabIndex: -1, textContent: text });

// ---- ringing ----

const GESTURES = ['pointerdown', 'pointerup', 'click', 'keydown'];
let sound; // stays open between rings, because a ring has no tap to unlock a new one
let tone;
let ringing;
let pollTimer;
let pollNo = 0;

function unlockSound() {
  try {
    sound ??= new AudioContext();
    sound.resume().then(() => { for (const type of GESTURES) removeEventListener(type, unlockSound, true); }, () => {});
  } catch { /* no Web Audio: the ring is silent */ }
}

async function poll() {
  clearTimeout(pollTimer);
  const mine = ++pollNo; // a newer poll or a choice makes this answer stale
  if (mode !== 'call') {
    const answer = await api('/api/ring').catch(() => null);
    if (mine !== pollNo) return;
    if (answer && mode !== 'call') {
      if (ringing && ringing.id !== answer.call?.id) { // missed, or answered on another device
        stopRinging();
        hide();
        onChange();
      }
      if (answer.call && !ringing) ring(answer.call);
    }
  }
  pollTimer = setTimeout(poll, document.hidden ? 15000 : 5000);
}

function ring(call) {
  mode = 'ring';
  ringing = call;
  const notNow = button('quiet', () => decline(null), 'Not now');
  show('ring', () => notNow.focus(),
    el('div', { className: 'call-picture' }, picture(call.image)),
    el('div', { className: 'call-side' },
      el('div', { className: 'call-who' },
        el('p', { className: 'call-eyebrow' }, icon('phone'), 'Your book is calling'),
        Object.assign(heading(call.title), { lang: call.bookLang }),
        el('p', { className: 'call-author', textContent: call.author ?? '' }),
        el('p', { className: 'call-invite', textContent: call.line ?? '' })),
      el('div', { className: 'call-actions' },
        button('primary', () => { stopRinging(); talk(call); }, icon('phone'), 'Answer'),
        button('secondary', () => decline(30), 'Call me in 30 minutes'),
        notNow)));
  startTone();
  navigator.vibrate?.(Array(15).fill([400, 200, 400, 2000]).flat()); // 45 seconds
}

function startTone() {
  try {
    sound ??= new AudioContext();
    sound.resume().catch(() => {});
    const rate = sound.sampleRate;
    const buffer = sound.createBuffer(1, rate * 3, rate);
    const out = buffer.getChannelData(0);
    for (const [at, hz] of [[0, 659.25], [0.3, 880]]) {
      for (let i = 0; i < rate * 2; i++) {
        const t = i / rate;
        out[Math.round(at * rate) + i] += 0.2 * Math.min(1, t / 0.02) * Math.exp(-3.5 * t) * Math.sin(2 * Math.PI * hz * t);
      }
    }
    // One looping buffer, because timers are slowed down in a hidden tab.
    tone = new AudioBufferSourceNode(sound, { buffer, loop: true });
    tone.connect(sound.destination);
    tone.start();
    tone.stop(sound.currentTime + 45);
  } catch { /* the screen still shows the ring */ }
}

function stopRinging() {
  ringing = null;
  tone?.stop();
  tone = null;
  navigator.vibrate?.(0);
  navigator.serviceWorker?.getRegistration()
    .then((reg) => reg?.getNotifications({ tag: 'ring' }))
    .then((list) => list?.forEach((n) => n.close()))
    .catch(() => {});
}

async function decline(again) {
  const { id } = ringing;
  clearTimeout(pollTimer);
  pollNo++;
  stopRinging();
  hide();
  try {
    const { nextCallAt } = await api(`/api/calls/${id}/decline`, { again });
    toast(nextCallAt ? `Next call: ${when(nextCallAt)}` : 'Okay. No call is planned.');
  } catch (err) {
    toast(err.message);
  }
  onChange();
  poll();
}

// ---- the call ----

/** One whole call, from "Connecting" to the summary. `call` is null when the reader starts it themselves. */
function talk(call, userBookId, callOpts = {}) {
  const opts = typeof callOpts === 'string' ? { reason: callOpts } : (callOpts || {});
  const callReason = opts.reason || '';
  const callSpace = opts.space || 'home';
  const callBitText = opts.bitText || '';
  const callIntent = opts.intent || '';
  mode = 'call';
  pollNo++; // a ring check still on its way is about this call
  let turnNo = Math.floor(Math.random() * 9000); // two pages in one call must not count alike
  let heardAt = 0; // when her last answer began to sound
  let over = false; // hung up: every late answer is ignored
  let ended = false; // the server said goodbye, only its last lines are left to play
  let helpline = false; // they sounded in danger, so the number has to stay on the screen
  let busy = false; // a turn request is out
  let inbox = []; // what was said meanwhile
  let queue = []; // says not started yet
  let current = null; // the say being played: { say, deck, held, ducked, left }
  let mic = null;
  let micTry = 0;
  let typing = false;
  let muted = false;
  let refused = false;
  let connectedAt = 0;
  let stopAsking; // ends the wait for the microphone question
  let nextCallAt = null;
  let wordsRead = 0;
  let heardSome = false;
  let noises = 0; // clips in a row with no words in them
  let silenceTimer;
  let duckTimer;
  let wakeLock;

  // Two players taking turns, so the next clip can load while this one plays.
  let silenceStep = 0; // 0 -> wait 5s & ask #1, 1 -> wait 5s & ask #2, 2 -> wait 10s & announce end
  let firstLineLock = true; // protect Riya's opening line from premature barge-in / silence cutoff
  const decks = [new Audio(), new Audio()];
  for (const deck of decks) {
    deck.preload = 'auto';
    deck.load(); // inside the tap: lets iPhones play it later
    deck.onplaying = () => { if (deck === current?.deck) heardAt ||= performance.now(); };
    deck.onended = () => { if (deck === current?.deck) finished(); };
    deck.onerror = () => { if (deck === current?.deck) showInstead(); };
  }

  // -- screen --

  const pictureBox = el('div', { className: 'call-picture' });
  const title = heading('');
  const author = el('p', { className: 'call-author' });
  const timer = el('p', { className: 'call-timer', role: 'timer', textContent: '0:00' });
  const state = el('p', { className: 'call-state' });
  const hint = el('p', { className: 'call-hint' });
  // Captions and book text are not live regions: a screen reader would talk over the same words, into the open microphone.
  const captions = el('div', { className: 'call-captions' });
  const page = el('div', { className: 'call-page', hidden: true });
  const announce = el('p', { className: 'sr', role: 'status' }); // only for what is not heard
  const scroller = el('div', { className: 'call-main', tabIndex: 0, role: 'region', 'aria-label': 'Captions and book text' }, captions, page);
  const field = el('input', { className: 'call-field', type: 'text', maxLength: 500, autocomplete: 'off', enterKeyHint: 'send', placeholder: 'Type in any language', 'aria-label': 'Your reply', oninput: waitForThem });
  const quick = el('div', { className: 'call-quick' });
  const form = el('form', { className: 'call-type', hidden: true },
    quick,
    el('div', { className: 'call-row' }, field, el('button', { type: 'submit', className: 'call-btn call-btn-primary', textContent: 'Send' })));
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text || ended) return;
    field.value = '';
    reply(text);
  };
  const muteButton = button('control', () => { muted = !muted; mic.mute(muted); carryOn(); });
  const typeButton = button('control', () => { setTyping(!typing); if (typing) field.focus(); });
  const endButton = button('end', () => finish(), icon('phone'), 'End call');
  show('live', () => endButton.focus(),
    pictureBox,
    el('div', { className: 'call-side' },
      el('header', { className: 'call-head' }, el('div', { className: 'call-book' }, title, author), timer),
      el('div', { className: 'call-now' }, state, hint),
      scroller, announce, form,
      el('div', { className: 'call-controls' }, muteButton, typeButton, endButton)));

  function introduce() {
    pictureBox.replaceChildren(picture(call?.image));
    title.textContent = call?.title ?? 'Calling your book';
    title.lang = page.lang = call?.bookLang ?? 'en';
    author.textContent = call?.author ?? '';
    // Sent in English: the server knows those four by heart, and has no such list for nine of the languages.
    quick.replaceChildren(...(QUICK_REPLIES[call?.lang] ?? []).map((text, i) => button('chip', () => reply(text, QUICK_REPLIES['en-IN'][i]), text)));
  }

  function paint() {
    const playing = current && !current.held;
    const reading = playing && current.say.voice === 'book';
    const silent = playing && current.left !== undefined;
    if (connectedAt) pictureBox.dataset.voice = playing ? 'book' : 'you';
    state.textContent = !connectedAt ? 'Connecting'
      : silent ? 'No sound right now'
      : reading ? 'Reading to you' : playing ? 'Speaking' : 'Listening';
    hint.textContent = ended ? ''
      : !mic && !typing ? 'Allow the microphone if your browser asks.'
      : busy || !connectedAt ? 'One moment.'
      : silent ? 'Read along here.'
      : typing ? (refused === 'blocked' ? 'The microphone is blocked. Allow it in your browser’s site settings, or type here.' : refused ? 'No microphone. Type, or tap a reply.' : 'Type, or tap a reply.')
      : muted ? 'You are muted.'
      : playing ? 'Talk any time to cut in.'
      : 'Your turn. Just talk.';
    muteButton.replaceChildren(icon(muted ? 'micOff' : 'mic'), muted ? 'Unmute' : 'Mute');
    muteButton.disabled = !mic;
    typeButton.replaceChildren(icon(typing ? 'mic' : 'keyboard'), typing ? 'Talk' : 'Type');
    typeButton.disabled = ended;
    form.hidden = !typing || ended || !connectedAt;
    const at = document.activeElement; // what had the focus may be gone now, and no key does anything on the title
    if (!dialog.contains(at) || at.disabled || at.closest('[hidden]')) title.focus({ preventScroll: true });
  }

  function caption(kind, text, ...extra) {
    if (current && !page.hidden) current.readTo = scroller.scrollTop - page.offsetTop;
    page.hidden = true;
    captions.append(el('p', { className: `call-line call-line-${kind}` }, ...(kind === 'you' ? [el('span', { className: 'call-you', textContent: 'You ' })] : []), text, ...extra));
    scroller.scrollTop = scroller.scrollHeight;
  }

  // -- playing what the caller says --

  function load(deck, say) {
    deck.n = say.n;
    deck.src = `/api/calls/${call.id}/audio/${say.n}`;
  }

  function carryOn() { // go on from where it was paused, else the next line, else it is their turn
    if (busy) return paint();
    if (current) return current.held ? play() : paint();
    const say = queue.shift();
    if (!say) {
      if (ended) {
        // Leave a short breath so the closing announcement finishes cleanly before switching to the summary screen.
        return setTimeout(() => { if (!over) finish(); }, 450);
      }
      paint();
      return waitForThem();
    }
    decks.reverse();
    const [deck, spare] = decks;
    if (deck.n !== say.n || deck.error) load(deck, say);
    if (queue[0]) load(spare, queue[0]);
    current = { say, deck };
    if (say.voice === 'book') {
      heardSome = true;
      page.replaceChildren(...say.text.split(/\n+/).map((text) => el('p', { textContent: text })));
      page.hidden = true; // play() opens it at the top
    } else {
      caption('caller', say.text);
    }
    play();
  }

  function play() {
    const mine = current;
    clearTimeout(duckTimer);
    mine.held = mine.ducked = false;
    if (page.hidden && mine.say.voice === 'book') { // new, or a caption covered it while it was paused
      page.hidden = false;
      scroller.scrollTop = page.offsetTop + (mine.readTo ?? -12);
    }
    paint();
    if (mine.left !== undefined) {
      mine.since = Date.now();
      mine.timer = setTimeout(finished, mine.left);
      return;
    }
    mine.deck.volume = 1;
    mine.deck.play().catch((err) => { if (mine === current && err.name === 'NotAllowedError') showInstead(); });
  }

  function hold() {
    clearTimeout(duckTimer);
    if (!current || current.held) return;
    current.held = true;
    if (current.left === undefined) return current.deck.pause();
    clearTimeout(current.timer);
    current.left -= Date.now() - current.since;
  }

  function showInstead() { // the clip failed: its text is on screen, so leave time to read it
    if (current.left !== undefined) return;
    heardAt ||= performance.now(); // they read it now
    current.deck.pause();
    current.left = Math.max(2500, countWords(current.say.text) * 300);
    announce.textContent = current.say.text;
    if (!current.held) play();
  }

  function finished() {
    const { say } = current;
    current = null;
    firstLineLock = false;
    if (say.chunk == null) return carryOn();
    wordsRead += countWords(say.text);
    send({ event: 'heard', chunk: say.chunk });
  }

  // -- hearing and sending --

  function waitForThem() {
    if (over || busy || current || ended || !connectedAt || firstLineLock) return;
    clearTimeout(silenceTimer);
    // Exact cadence: ask after 5s (#1), ask again after 5s (#2), then wait 10s before announcing & cutting the call.
    // Muted/typing users still get a generous 45s window.
    const delay = mic && !muted && !typing ? (silenceStep >= 2 ? 10_000 : 5_000) : 45_000;
    silenceTimer = setTimeout(() => {
      silenceStep++;
      send({ event: 'silence' });
    }, delay);
  }

  function hearing(speechMs) {
    if (firstLineLock) return; // never clip Riya's opening greeting with speaker bleed or mic settle noise
    if (current && !current.held) {
      if (speechMs <= 350 || current.ducked) return;
      current.ducked = true;
      current.deck.volume = 0.15;
      duckTimer = setTimeout(() => { hold(); paint(); }, 150);
    } else if (!busy) {
      if (speechMs >= 120) waitForThem(); // a click is not someone talking
      if (speechMs >= 300) hint.textContent = 'Go on, I can hear you.';
    }
  }

  function reply(text, meaning = text) {
    if (ended) return;
    caption('you', text);
    send({ text: meaning });
  }

  /** late: it was said before the last answer was heard, so that answer still has to be heard. */
  async function send(input, late, n = ++turnNo) {
    if (over || ended || !connectedAt) return;
    if (busy) return void inbox.push(input);
    if (input?.event !== 'silence' && input?.event !== 'heard') silenceStep = 0;
    busy = true;
    clearTimeout(silenceTimer);
    hold();
    captions.querySelector('button')?.parentNode.remove(); // the last problem
    if (input.event !== 'heard') paint(); // between two pieces of the book it is still reading
    try {
      const turn = await api(`/api/calls/${call.id}/turn?n=${n}${late && input instanceof Blob ? '&late=1' : ''}`, input); // typed or tapped words are always an answer
      busy = false;
      if (!over) take(turn, input, late);
      else if (turn.helpline && mode !== 'call') { // they hung up before this answer came
        helpline = true;
        summary();
      }
    } catch (err) {
      busy = false;
      if (!over) broken(err, input, late, n);
    }
  }

  function take(turn, input, late) {
    if (turn.heard && input instanceof Blob) caption('you', turn.heard); // typed words are on screen already
    nextCallAt = turn.next ?? nextCallAt;
    ended = turn.ended;
    helpline ||= Boolean(turn.helpline);
    if (ended && !turn.says.length) return finish('This call is already over. It may be open somewhere else.'); // she always says goodbye herself
    if (turn.says.length || ended) { // no says means: carry on with what was playing
      hold();
      if (input?.event !== 'heard') heardAt = 0;
      current = null;
      queue = turn.says;
    } else if (late && current?.left === undefined && current) current.deck.currentTime = 0; // they talked over its first words
    noises = input instanceof Blob && !turn.heard && !current && !queue.length ? noises + 1 : 0;
    if (ended) {
      inbox = [];
      closeMic();
    }
    if (inbox.length) send(inbox.shift(), late || turn.says.length > 0);
    else if (noises >= 3 && !ended) send({ event: 'silence' }); // a noisy room must not keep a forgotten call open
    else carryOn();
  }

  function broken(err, input, late, n) {
    if ([404, 409, 410].includes(err.status)) return finish(err.message);
    paint();
    if (inbox.length) { // something was said after it, maybe "stop"
      caption('note', err.message);
      return send(inbox.shift(), late);
    }
    caption('note', err.message, button('secondary', () => send(input, late, n), 'Try again'));
    announce.textContent = err.message;
    hint.textContent = '';
    silenceTimer = setTimeout(finish, 120000, err.message); // nobody is here: let the phone sleep
  }

  async function startMic() {
    const mine = ++micTry;
    try {
      const opened = await openMic({
        ownAudio: () => Boolean(current && !current.held && current.left === undefined),
        onSpeech: hearing,
        onClip: (pcm) => {
          if (firstLineLock) return;
          silenceStep = 0;
          send(toWav(pcm), Boolean(current) && (!heardAt || performance.now() - pcm.length / 16 < heardAt + 1000)); // nobody answers a question in its first second
        },
        onLost: () => { refused = 'missing'; setTyping(true); },
      });
      if (mine !== micTry) return opened.stop();
      mic = opened;
      refused = false;
      paint();
      if (!firstLineLock) waitForThem();
    } catch (err) {
      if (mine !== micTry) return;
      refused = err.name === 'NotAllowedError' ? 'blocked' : 'missing';
      setTyping(true);
    }
  }

  function closeMic() {
    micTry++;
    mic?.stop();
    mic = null;
    muted = false;
  }

  function setTyping(on) {
    if (over || ended) return;
    typing = on;
    if (on) {
      closeMic();
      stopAsking?.();
    } else startMic();
    carryOn();
  }

  // -- start and end --

  async function connect() {
    const micSettled = startMic();
    let turn;
    try {
      if (!call) {
        call = (await api('/api/calls/now', {
          userBookId, reason: callReason, space: callSpace, bitText: callBitText, intent: callIntent,
        })).call;
        if (over) return hangup();
        introduce();
      }
      turn = await api(`/api/calls/${call.id}/answer`, {});
    } catch (err) {
      return finish(err.message);
    }
    // Do not talk over the permission question, and give the audio output/Bluetooth route ~900ms to settle so Riya's first line is clearly audible.
    if (!typing) await Promise.race([micSettled, new Promise((done) => { stopAsking = done; setTimeout(done, 10000); })]);
    if (over) return;
    if (turn.says?.[0]) load(decks[0], turn.says[0]);
    hint.textContent = 'Connecting Riya…';
    await new Promise((done) => setTimeout(done, 900));
    if (over) return;
    connectedAt = Date.now();
    take(turn);
  }

  const hangup = () => api(`/api/calls/${call.id}/hangup`, {}, { keepalive: true }).catch(() => {});

  const ticker = setInterval(() => {
    if (connectedAt) {
      const s = Math.floor((Date.now() - connectedAt) / 1000);
      timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
    if (!current || current.held || current.left !== undefined) return;
    const at = current.deck.currentTime;
    current.stuck = at === current.at ? current.stuck + 1 : 0;
    current.at = at;
    if (current.stuck >= 12) showInstead();
  }, 1000);

  const keepAwake = async () => {
    if (document.hidden) return; // the browser takes the lock back when hidden, so ask again on return
    try {
      wakeLock = await navigator.wakeLock?.request('screen');
      if (over) wakeLock?.release();
    } catch { /* low battery: the screen may sleep */ }
  };
  const leave = () => finish();

  function finish(problem) {
    if (over) return;
    over = true;
    hold();
    current = null;
    clearTimeout(silenceTimer);
    clearInterval(ticker);
    closeMic();
    for (const deck of decks) { deck.removeAttribute('src'); deck.load(); }
    wakeLock?.release();
    removeEventListener('pagehide', leave);
    document.removeEventListener('visibilitychange', keepAwake);
    summary(problem, ended || !call ? null : hangup());
  }

  async function summary(problem, goodbye) {
    const name = call?.title ?? 'your book';
    const minutes = Math.max(1, Math.round(wordsRead / 150));
    const [head, body] = helpline ? ['You matter more than any book', 'Tele-MANAS is free, day and night. Please call them now, and ask someone close to stay with you.']
      : problem ? [connectedAt ? 'The call ended early' : 'The call did not start', problem]
      : wordsRead ? [`About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} read`, `${name} is a little less adhoori now.`]
      : heardSome ? ['You read a little', `The next call starts again from that passage of ${name}.`]
      : ['No reading this time', `That is fine. Your place in ${name} is saved.`];
    const nextLine = el('p', { className: 'call-next-time', textContent: 'Checking' });
    const goOn = async () => {
      hide();
      onChange();
      poll();
      if (!helpline && connectedAt && call?.id) {
        const res = await api(`/api/calls/${call.id}/journal`, { notes: wordsRead ? `Read about ${minutes} minute(s) of ${name} on the call with Riya.` : '' }).catch(() => null);
        if (res?.journal) dispatchEvent(new CustomEvent('adhoori:journal', { detail: res.journal }));
      }
    };
    show('done', goOn,
      el('div', { className: 'call-side' },
        el('div', { className: 'call-who' },
          heading(head),
          el('p', { className: 'call-invite', textContent: body }),
          ...(helpline ? [] : [el('p', { className: 'call-next' }, 'Next call'), nextLine])),
        el('div', { className: 'call-actions' },
          ...(helpline ? [el('a', { className: 'call-btn call-btn-primary', href: 'tel:14416', textContent: 'Call 14416' })] : []),
          button(helpline ? 'secondary' : 'primary', goOn, helpline ? 'Back to the app' : 'Back to my book'))));
    mode = 'done'; // the next call may ring over this
    poll();

    await goodbye; // hanging up can change the next call
    const me = await api('/api/me').catch(() => null);
    const at = me ? me.nextCallAt : nextCallAt;
    nextLine.textContent = at ? when(at, me?.user?.tz) : me ? 'Nothing planned' : 'I could not check just now.';
  }

  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();
  introduce();
  paint();
  connect();
}

const countWords = (text) => text.trim().split(/\s+/).length;
