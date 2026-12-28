import { openMic, toWav } from './recorder.js';

const QUICK_REPLIES = ['Haan, padho', 'Abhi busy hoon', 'Kal 9 baje', 'Stop'];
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

export function startCallNow(userBookId) {
  if (mode === 'idle') talk(null, userBookId);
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
        heading(call.title),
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
function talk(call, userBookId) {
  mode = 'call';
  pollNo++; // a ring check still on its way is about this call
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
  let nextCallAt = null;
  let wordsRead = 0;
  let noises = 0; // clips in a row with no words in them
  let silenceTimer;
  let duckTimer;
  let wakeLock;

  // Two players taking turns, so the next clip can load while this one plays.
  const decks = [new Audio(), new Audio()];
  for (const deck of decks) {
    deck.preload = 'auto';
    deck.load(); // inside the tap: lets iPhones play it later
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
  const form = el('form', { className: 'call-type', hidden: true },
    el('div', { className: 'call-quick' }, ...QUICK_REPLIES.map((text) => button('chip', () => reply(text), text))),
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
    author.textContent = call?.author ?? '';
  }

  function paint() {
    const playing = current && !current.held;
    const reading = playing && current.say.voice === 'book';
    state.textContent = !connectedAt ? 'Connecting'
      : playing && current.left !== undefined ? 'No sound right now. Read along here.'
      : reading ? 'Reading to you' : playing ? 'Speaking' : 'Listening';
    hint.textContent = ended ? ''
      : !mic && !typing ? 'Allow the microphone if your browser asks.'
      : busy || !connectedAt ? 'One moment.'
      : typing ? (refused ? 'The microphone is off. Type, or tap a reply.' : 'Type, or tap a reply.')
      : muted ? 'You are muted.'
      : playing ? 'Talk any time to cut in.'
      : 'Your turn. Boliye.';
    muteButton.replaceChildren(icon(muted ? 'micOff' : 'mic'), muted ? 'Unmute' : 'Mute');
    muteButton.disabled = !mic;
    typeButton.replaceChildren(icon(typing ? 'mic' : 'keyboard'), typing ? 'Talk instead' : 'Type instead');
    typeButton.disabled = ended;
    form.hidden = !typing || ended || !connectedAt;
  }

  function caption(kind, text, ...extra) {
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
      if (ended) return finish();
      paint();
      return waitForThem();
    }
    decks.reverse();
    const [deck, spare] = decks;
    if (deck.n !== say.n || deck.error) load(deck, say);
    if (queue[0]) load(spare, queue[0]);
    current = { say, deck };
    if (say.voice === 'book') {
      page.replaceChildren(...say.text.split(/\n+/).map((text) => el('p', { textContent: text })));
      page.hidden = false;
      scroller.scrollTop = page.offsetTop;
    } else {
      caption('caller', say.text);
    }
    play();
  }

  function play() {
    const mine = current;
    clearTimeout(duckTimer);
    mine.held = mine.ducked = false;
    page.hidden = mine.say.voice !== 'book'; // a caption may have covered it while it was paused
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
    current.deck.pause();
    current.left = Math.max(2500, countWords(current.say.text) * 300);
    announce.textContent = current.say.text;
    if (!current.held) play();
  }

  function finished() {
    const { say } = current;
    current = null;
    if (say.chunk == null) return carryOn();
    wordsRead += countWords(say.text);
    send({ event: 'heard', chunk: say.chunk });
  }

  // -- hearing and sending --

  function waitForThem() {
    if (over || busy || current || ended || !connectedAt) return;
    clearTimeout(silenceTimer);
    // Someone typing or on mute is not silent, only slow.
    silenceTimer = setTimeout(() => send({ event: 'silence' }), mic && !muted ? 8000 : 45000);
  }

  function hearing(speechMs) {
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

  function reply(text) {
    if (ended) return;
    caption('you', text);
    send({ text });
  }

  /** late: it was said before the last answer arrived, so that answer still has to be heard. */
  async function send(input, late) {
    if (over || ended || !connectedAt) return;
    if (busy) return void inbox.push(input);
    busy = true;
    clearTimeout(silenceTimer);
    hold();
    captions.querySelector('button')?.remove();
    if (input.event !== 'heard') paint(); // between two pieces of the book it is still reading
    try {
      const turn = await api(`/api/calls/${call.id}/turn`, input);
      busy = false;
      if (!over) take(turn, input, late);
    } catch (err) {
      busy = false;
      if (!over) broken(err, input, late);
    }
  }

  function take(turn, input, late) {
    if (turn.heard && input instanceof Blob) caption('you', turn.heard); // typed words are on screen already
    nextCallAt = turn.next ?? nextCallAt;
    ended = turn.ended;
    helpline ||= Boolean(turn.helpline);
    if (turn.says.length || ended) { // no says means: carry on with what was playing
      hold();
      current = null;
      queue = [...(late && !ended ? queue.filter((say) => say.chunk == null) : []), ...turn.says];
    }
    noises = input instanceof Blob && !turn.heard && !current && !queue.length ? noises + 1 : 0;
    if (ended) {
      inbox = [];
      closeMic();
    }
    if (inbox.length) send(inbox.shift(), late || turn.says.length > 0);
    else if (noises >= 3 && !ended) send({ event: 'silence' }); // a noisy room must not keep a forgotten call open
    else carryOn();
  }

  function broken(err, input, late) {
    if ([404, 409, 410].includes(err.status)) return finish(err.message);
    paint();
    if (inbox.length) { // something was said after it, maybe "stop"
      caption('note', err.message);
      return send(inbox.shift(), late);
    }
    caption('note', err.message, button('secondary', () => send(input, late), 'Try again'));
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
        onClip: (pcm) => send(toWav(pcm)),
        onLost: () => { refused = true; setTyping(true); },
      });
      if (mine !== micTry) return opened.stop();
      mic = opened;
      refused = false;
      paint();
      waitForThem();
    } catch {
      if (mine !== micTry) return;
      refused = true;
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
    if (on) closeMic();
    else startMic();
    carryOn();
  }

  // -- start and end --

  async function connect() {
    const micSettled = startMic();
    let turn;
    try {
      if (!call) {
        call = (await api('/api/calls/now', { userBookId })).call;
        if (over) return hangup();
        introduce();
      }
      turn = await api(`/api/calls/${call.id}/answer`, {});
    } catch (err) {
      return finish(err.message);
    }
    // Do not talk over the permission question, but do not wait for it for ever.
    await Promise.race([micSettled, new Promise((done) => setTimeout(done, 10000))]);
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

  async function finish(problem) {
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
    const goodbye = ended || !call ? null : hangup();

    const name = call?.title ?? 'your book';
    const minutes = Math.max(1, Math.round(wordsRead / 150));
    const [head, body] = helpline ? ['You matter more than any book', 'Tele-MANAS is free, day and night. Please call them now, and ask someone close to stay with you.']
      : problem ? [connectedAt ? 'The call ended early' : 'The call did not start', problem]
      : wordsRead ? [`About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} read`, `${name} is a little less adhoori now.`]
      : ['No reading this time', `Koi baat nahi. Your place in ${name} is saved.`];
    const nextLine = el('p', { className: 'call-next-time', textContent: 'Checking' });
    const goOn = () => { hide(); onChange(); poll(); };
    show('done', goOn,
      el('div', { className: 'call-side' },
        el('div', { className: 'call-who' },
          heading(head),
          el('p', { className: 'call-invite', textContent: body }),
          ...(helpline ? [] : [el('p', { className: 'call-next' }, 'Next call'), nextLine])),
        el('div', { className: 'call-actions' },
          ...(helpline ? [el('a', { className: 'call-btn call-btn-primary', href: 'tel:14416', textContent: 'Call 14416' })] : []),
          button(helpline ? 'secondary' : 'primary', goOn, helpline ? 'Back to the app' : 'Go on'))));
    mode = 'done'; // the next call may ring over this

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
