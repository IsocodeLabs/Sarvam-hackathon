import { initDictation } from './dictate.js';

const $ = (id) => document.getElementById(id);
const main = $('main');
const nav = $('nav');
const toastBox = $('toast');

const REASONS = [
  ['money', 'Money and career'],
  ['health', 'Health'],
  ['relationships', 'Relationships'],
  ['other', 'Something else'],
];
const STARTED_FOR = { money: 'money and career', health: 'your health', relationships: 'your relationships', story: 'the story' };
const PLANS = {
  sure: ['Yes, call me', (n) => `I call at your time and remind you once if you miss it, never more than ${n} calls a day.`],
  plus: ['Yes, and push me', (n) => `I call up to ${n} times a day and push back a little on excuses, but never after you say stop.`],
  read: ['No calls', () => 'You read here whenever you like, and I never call you.'],
};
const NOTE_LABELS = {
  reason: 'Why you started',
  stuck: 'What stayed with you',
  tried: 'What you tried',
  life: 'About your life',
  promise: 'When you asked me to call',
};
const ICONS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8.5 5v14M15.5 5v14',
  phone: 'M6.5 3.5h3L11 8 9 9.5a12 12 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z',
  trash: 'M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5',
};

let me = null;
let config = null;
let draft = JSON.parse(sessionStorage.getItem('draft') ?? '{}'); // so a reload in the middle of the start loses nothing
let renderId = 0;
let leaving = null; // saves what was typed on the screen being left

/* ---------- small helpers ---------- */

const keepDraft = () => sessionStorage.setItem('draft', JSON.stringify(draft));

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return el;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const heading = (text, lang) => h('h1', { tabindex: '-1', lang }, text);
const button = (text, props, ...before) => h('button', { type: 'button', class: 'btn', ...props }, ...before, text);
const link = (text, href, cls = 'btn', ...before) => h('a', { class: cls, href }, ...before, text);

async function api(path, { method = 'GET', body, keepalive } = {}) {
  const headers = {};
  if (method !== 'GET') {
    headers['x-adhoori'] = '1';
    if (!(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body ?? {});
    }
  }
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body, keepalive, cache: 'no-store' });
  } catch {
    throw new Error(navigator.onLine
      ? 'I could not reach the server. Wait a moment, then try again.'
      : 'You are offline. Connect to the internet, then try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error || 'Something went wrong on our side. Wait a moment, then try again.'), { status: res.status });
  return data;
}

let closeToast = () => {};
// One that `stays` holds what must not be missed: it goes only when it is pressed or a newer one comes.
function toast(text, label, action, { after, stays } = {}) {
  closeToast();
  const hide = (acted) => {
    clearTimeout(timer);
    closeToast = () => {};
    const hadFocus = toastBox.contains(document.activeElement);
    toastBox.replaceChildren();
    if (hadFocus) main.querySelector('h1')?.focus({ preventScroll: true });
    if (!acted) after?.();
  };
  const timer = !stays && setTimeout(hide, label ? 8000 : 4000); // longer when there is something to press
  closeToast = () => hide();
  toastBox.append(h('span', null, text));
  if (label) toastBox.append(button(label, { class: `btn quiet${stays ? ' stays' : ''}`, onclick: () => { hide(true); action(); } }));
}

// Ignores a second press while the first is still running.
async function act(btn, work, showError) {
  if (btn.getAttribute('aria-disabled') === 'true') return;
  btn.setAttribute('aria-disabled', 'true');
  try {
    await work();
  } catch (err) {
    if (showError) showError(err.message);
    else toast(err.message, 'Try again', () => act(btn, work));
  } finally {
    btn.removeAttribute('aria-disabled');
  }
}

function ask({ title, text, yes, no, danger }) {
  const dialog = h('dialog', { class: 'ask', 'aria-labelledby': 'ask-title', 'aria-describedby': 'ask-text' },
    h('form', { method: 'dialog' },
      h('h2', { id: 'ask-title' }, title),
      h('p', { id: 'ask-text' }, text),
      h('div', { class: 'ask-actions' },
        h('button', { class: 'btn', value: 'no', autofocus: true }, no),
        h('button', { class: danger ? 'btn danger-fill' : 'btn primary', value: 'yes' }, yes))));
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    });
  });
}

function choices(name, legend, items, { selected, cls = 'choices', onchange } = {}) {
  return h('fieldset', { class: cls, onchange },
    h('legend', { class: 'sr' }, legend),
    items.map(({ value, title, text }) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name, value, required: true, checked: String(value) === String(selected) }),
      h('span', null,
        h('span', { class: 'choice-title' }, title),
        text && h('span', { class: 'choice-text' }, text)))));
}

const field = (label, control, hint) =>
  h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint && h('span', { class: 'hint' }, hint));

const options = (list, selected) => list.map(({ id, label }) => h('option', { value: id, selected: id === selected }, label));

// The demo books come with a drawn cover next to their chapter pictures; the API only names the pictures.
const cover = (book) => (book.image
  ? h('img', {
    class: 'cover-art', src: `/img/books/${book.bookId ?? book.id}/cover.svg`, alt: '',
    onerror: ({ currentTarget: img }) => { if (img.getAttribute('src') !== book.image.src) img.src = book.image.src; },
  })
  : h('span', { class: 'cover-art blank', lang: book.language, 'aria-hidden': 'true' }, book.title));

/* ---------- words for numbers and dates ---------- */

const clock = (hhmm) => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
};
const day = (ms) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const windowText = () => `${clock(config.window.from)} and ${clock(config.window.to)}`;
const about = (minutes) => (minutes < 60
  ? `about ${Math.max(1, Math.round(minutes))} min`
  : `about ${Math.round(minutes / 60)} ${Math.round(minutes / 60) === 1 ? 'hour' : 'hours'}`);
const percentRead = (percent) => (percent < 1 ? 'just started' : `${Math.round(percent)}% read`);
// The first bit is 450 words and is meant to take 3 minutes.
const bitTime = (bit) => about(bit.words / 150);

// Uploaded books often name their headings "Chapter 4" already.
const isNumbered = (title) => /^(chapter|part|page|before)\b|^(अध्याय|भाग)|^[ivxlcdm\d]+([.:)]\s|\.?$)/i.test(title);
const chapterName = (index, title) => (isNumbered(title) ? title : `Chapter ${index + 1}, ${title}`);
// An added book without chapters has one, named after the book.
const chapterLabel = (book, { chapter, chapterTitle }) => (chapterTitle === book.title ? book.author
  : isNumbered(chapterTitle) ? book.title : `${book.title}, chapter ${chapter + 1}`);

function when(ms) {
  const timeZone = me.user.tz;
  const date = (at) => new Date(at).toLocaleDateString('en-CA', { timeZone });
  const time = new Date(ms).toLocaleTimeString('en-IN', { timeZone, hour: 'numeric', minute: '2-digit' });
  const days = Math.round((Date.parse(date(ms)) - Date.parse(date(Date.now()))) / 864e5);
  const name = ['today', 'tomorrow'][days]
    ?? new Date(ms).toLocaleDateString('en-IN', { timeZone, weekday: 'long', day: 'numeric', month: 'short' });
  return `${name} at ${time}`;
}

// Why there is no voice for now: no key on this server, or the reason the server gives.
const voiceOff = () => (config.live ? me.voiceOff : 'Voice is off on this server, so there are no calls or reading aloud. Reading still works.');

const nextCallText = () => (voiceOff() ? 'No calls for now.'
  : me.nextCallAt && me.nextCallAt <= Date.now() ? 'I am about to call you.'
  : me.nextCallAt ? `I will call ${when(me.nextCallAt)}.`
  : me.user.plan === 'read' ? 'I will not call you.' : 'No call is planned right now.');

/* ---------- routes ---------- */

const activeBook = () => me.books.find((book) => book.id === me.user.activeUserBookId && book.status !== 'dropped');

// Asked every time, because an open app may travel and calls must keep to the hours of the new place.
const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function load() {
  me = await api('/me');
  config ??= await api('/config');
  // Some browsers report a zone the server does not know. That must not keep anyone from reading.
  if (me.user.tz !== zoneHere()) me = await api('/me', { method: 'PATCH', body: { tz: zoneHere() } }).catch(() => me);
  startCalls();
}

function go(path) {
  if (location.hash === `#/${path}`) render();
  else location.hash = `#/${path}`;
}

function redirect(path) {
  location.replace(`#/${path}`);
  return null;
}

async function render(moveFocus = true) {
  const id = ++renderId;
  stopListening();
  keepSpot();
  const saved = leaving?.();
  leaving = null;
  if (moveFocus && toastBox.querySelector('button:not(.stays)')) closeToast(); // an Undo belongs to the screen it was made on
  let [rawName, step = ''] = location.hash.replace(/^#\/?/, '').split('/');
  let name = rawName.split('?')[0];
  if (!Object.hasOwn(SCREENS, name)) name = 'start';
  for (const a of nav.querySelectorAll('a')) {
    if (a.getAttribute('href') === `#/${name}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    if (a.getAttribute('href') === '#/calls') {
      a.querySelector('.nav-badge')?.remove();
      if (me?.unseenMissed > 0) a.append(h('span', { class: 'nav-badge', 'aria-label': `${me.unseenMissed} missed` }, String(me.unseenMissed)));
    }
    if (a.getAttribute('href') === '#/journal') {
      a.querySelector('.nav-badge')?.remove();
      if (me?.pendingJournalCount > 0) a.append(h('span', { class: 'nav-badge journal-badge', 'aria-label': `${me.pendingJournalCount} draft proposals` }, String(me.pendingJournalCount)));
    }
  }
  const slow = setTimeout(() => {
    // Redrawing the same screen keeps the old one until the new one is ready.
    if (id === renderId && (moveFocus || !main.querySelector('h1'))) show([h('p', { class: 'loading', role: 'status' }, 'One moment')], false);
  }, 300);
  let nodes;
  try {
    await saved; // so that Books shows what was typed a moment ago
    // The middle steps of the start screen already have all they need.
    if (!me || name !== 'start' || step === '' || step === 'when') await load();
    nodes = await SCREENS[name](step);
  } catch (err) {
    nodes = [h('section', { class: 'message panel glass' },
      heading('That did not load'),
      h('p', null, err.message),
      button('Try again', { class: 'btn primary', onclick: () => render() }))];
    addEventListener('online', () => { if (id === renderId) render(); }, { once: true });
  }
  clearTimeout(slow);
  if (id !== renderId || !nodes) return;
  nav.hidden = !me || (name === 'start' && !me.books?.length && !me.journalCount);
  keepDraft();
  document.body.dataset.screen = step ? `${name}-${step}` : name;
  show(nodes, moveFocus);
  if (name === 'read') backToSpot();
}

function show(nodes, moveFocus = true) {
  main.replaceChildren(...nodes.filter(Boolean));
  const title = main.querySelector('h1');
  if (title) document.title = `${title.textContent} · Adhoori`;
  if (!moveFocus) return;
  scrollTo(0, 0);
  title?.focus({ preventScroll: true });
}

/* ---------- start ---------- */

async function start(step) {
  if (step === 'own') return ownBook();
  if (step === 'where' && draft.book) return whereStopped();
  if (step === 'why' && draft.book) return whyStarted();
  if (step === 'offer' && draft.suggestion) return offerChapter();
  if (step === 'when' && me.books.length) return whenToCall();
  return step ? redirect('start') : pickBook();
}

const stepBack = (back) => back != null && h('p', { class: 'step-back' }, link('Back', `#/${back}`, 'btn quiet', icon('back')));

// One question, and a tap on an answer is all it takes. `onpick` returns the next screen.
function stepTaps({ title, lead, back, items, onpick }, ...more) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const list = h('ul', { class: 'choices' });
  // The whole list waits, so a second tap on another answer cannot overtake the first.
  const pick = (value) => act(list, async () => {
    const id = renderId;
    error.textContent = '';
    const path = await onpick(value);
    if (path && id === renderId) go(path);
  }, (message) => { error.textContent = message; });
  list.append(...items.map(({ value, title: name, text, current, lang }) => h('li', null,
    h('button', { type: 'button', class: 'choice', 'aria-current': current && 'true', onclick: () => pick(value) },
      h('span', null, h('span', { class: 'choice-title', lang }, name), text && h('span', { class: 'choice-text' }, text)),
      icon('next')))));
  return [h('section', { class: 'step panel glass' },
    stepBack(back),
    heading(title),
    h('p', { class: 'lead soft' }, lead),
    ...more.map((make) => make(pick)),
    list,
    error)];
}

// Picking a book they already have goes on from their place. Only a new book starts with the questions.
async function carryOn({ id, status }) {
  if (status !== 'reading') await api(`/userbooks/${id}`, { method: 'PATCH', body: { status: 'reading' } });
  await api(`/userbooks/${id}/activate`, { method: 'POST' });
  go('read');
}

const riyaAvatar = (mood = 'curious', cls = '') => h('img', {
  class: `riya-avatar ${cls}`.trim(),
  src: `/img/riya/${mood}.svg`,
  alt: `Riya (${mood})`,
  width: 56, height: 56,
});

function missedBanner() {
  const missed = me?.latestMissed;
  if (!missed) return null;
  const dismiss = async () => {
    await api('/calls/log/seen', { method: 'POST', body: {} });
    me.unseenMissed = 0;
    me.latestMissed = null;
    render(false);
  };
  return h('div', { class: 'notice glass missed-banner', role: 'status' },
    riyaAvatar('ringing', 'sm'),
    h('p', null,
      h('strong', null, `Missed call from Riya — ${missed.bookTitle}. `),
      `${missed.reason} (${when(missed.at)}).`),
    h('div', { class: 'row-actions' },
      !voiceOff() && button('Call Riya back', { class: 'btn primary', onclick: () => { dismiss(); callNow(missed.userBookId, { space: 'callback', reason: 'Calling Riya back after missed call' }); } }),
      button('Dismiss', { class: 'btn quiet', onclick: () => dismiss() })));
}

function journalHomeCard() {
  if (!me?.books?.length && !me?.journalCount) return null;
  const latest = me.latestJournal;
  const count = me.journalCount || 0;
  const pending = me.pendingJournalCount || 0;
  const snippet = latest ? (latest.text.length > 130 ? `${latest.text.slice(0, 130).trim()}…` : latest.text) : '';
  return h('div', { class: 'journal-home-card glass' },
    riyaAvatar('reading', 'sm'),
    h('div', { class: 'journal-home-body' },
      h('p', { class: 'label' }, `Book journal · ${count} ${count === 1 ? 'entry' : 'entries'}${pending ? ` · ${pending} draft${pending === 1 ? '' : 's'} to review` : ''}`),
      latest
        ? h('p', { class: 'journal-home-snippet' }, h('strong', null, `${latest.bookTitle}: `), snippet)
        : h('p', { class: 'soft' }, 'Your reflections from reading bits and calls with Riya live here.')),
    h('div', { class: 'row-actions' },
      link(pending ? `Review drafts (${pending})` : 'Open journal', pending ? '#/journal?status=proposed' : '#/journal', pending ? 'btn primary' : 'btn')));
}

async function pickBook() {
  draft = {};
  const library = await api('/library');
  const active = activeBook();
  return [h('section', { class: 'hero' },
    missedBanner(),
    me.books.length > 0 && stepBack('books'),
    h('div', { class: 'riya-hero glass' },
      riyaAvatar('curious', 'lg'),
      h('div', null,
        h('p', { class: 'label' }, 'Meet Riya · Your AI reading friend'),
        h('p', { class: 'riya-line' }, active
          ? `Riya saved your spot in ${active.title}. Ready for 3 minutes?`
          : 'Pick a book you paused — or start a brand-new one. Riya calls, recaps, and reads with you.')),
      active && !voiceOff() && button('Call Riya now', { class: 'btn primary', onclick: () => callNow(active.id, { space: 'home', reason: 'Quick call from Home' }) }, icon('phone'))),
    journalHomeCard(),
    h('h1', { tabindex: '-1' }, 'Books you start, ', h('u', null, 'actually finished.')),
    h('p', { class: 'lead' }, 'Start fresh or pick up where you stopped. Read or listen 3 minutes at a time with Riya.'),
    h('div', { class: 'shelf' },
      library.map((book) => {
        const mine = me.books.find(({ bookId, status }) => bookId === book.id && status !== 'finished');
        const pick = () => act(btn, async () => {
          if (mine) return carryOn(mine);
          const id = renderId;
          draft = { book };
          const path = await firstStep();
          if (id === renderId) go(path);
        });
        const btn = h('button', { type: 'button', class: 'book', onclick: pick },
          cover(book),
          h('span', { class: 'book-name' }, book.title),
          h('span', { class: 'choice-text' }, mine ? `${percentRead(mine.percent)}, carry on` : book.author));
        return btn;
      }),
      h('a', { class: 'book own', href: '#/start/own' }, h('span', { class: 'cover-art' }, icon('plus')), h('span', { class: 'book-name' }, 'Your own book'), h('span', { class: 'choice-text' }, 'PDF, text or photos'))))];
}

// Phone photos are 3 to 5 MB each and the server takes 25 MB in all. 2000 px is plenty to read a page.
async function smaller(file) {
  // An iPhone photo that is still HEIC must become a JPEG at any size. Safari can open it.
  if (!file.type.startsWith('image/') || (file.size < 1e6 && /jpeg|png/.test(file.type))) return file;
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise((done) => { canvas.toBlob(done, 'image/jpeg', 0.85); });
  return blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
}

function ownBook() {
  const { title: bookTitle, author, kind = 'nonfiction', language, partial } = draft.more ?? {};
  const nextPage = partial?.nextPage;
  let named = ''; // the title taken from the file, so that picking another file may change it
  const files = h('input', {
    type: 'file', name: 'file', required: true, multiple: true,
    // Naming only these two picture types makes iPhones hand over their HEIC photos as JPEG.
    accept: 'image/jpeg,image/png,application/pdf,text/plain,.pdf,.txt',
    onchange: () => {
      const list = [...files.files];
      const mixed = list.length > 1 && !list.every((file) => file.type.startsWith('image/'));
      files.setCustomValidity(mixed ? 'Choose one PDF, one text file, or only page photos.'
        : list.length > 20 ? 'Choose 20 photos or fewer.'
        : list.some((file) => !file.type.startsWith('image/') && file.size > 25 * 1024 * 1024) ? 'That is over 25 MB. We read only 20 pages at a time, so save those pages as a smaller PDF, or add photos of them.'
        : list.some((file) => file.type === 'text/plain' && file.size > 5 * 1024 * 1024) ? 'That text file is over 5 MB. Use a smaller one.' : '');
      files.reportValidity();
      const [first] = list;
      if (name.value === named) name.value = named = !first || first.type.startsWith('image/') ? '' : first.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ');
      fromField.hidden = from.disabled = !/pdf$/i.test(first?.type || first?.name);
    },
  });
  const name = h('input', { type: 'text', name: 'title', required: true, maxlength: 200, autocomplete: 'off', value: bookTitle });
  const from = h('input', { type: 'number', name: 'startPage', required: true, min: 1, step: 1, value: nextPage ?? 1, inputmode: 'numeric', disabled: !nextPage });
  const fromField = field('Start page of the PDF', from, 'The page where you stopped. I read 20 pages from there.');
  fromField.hidden = !nextPage;
  const status = h('span', { role: 'status' });
  const elapsed = h('span', { class: 'num', 'aria-hidden': 'true' });
  const kinds = choices('kind', 'Kind of book', [
    { value: 'nonfiction', title: 'Non-fiction' },
    { value: 'fiction', title: 'Fiction' },
  ], { selected: kind, cls: 'choices pair' });

  const error = h('p', { class: 'form-error', role: 'alert' });
  const send = h('button', { class: 'btn primary wide', type: 'submit' }, 'Read my pages');
  const form = h('form', {
    class: 'step panel glass',
    onsubmit: (event) => {
      event.preventDefault();
      error.textContent = '';
      const id = renderId;
      act(send, () => upload(id), (message) => { if (id === renderId) error.textContent = message; else toast(message); });
    },
  },
  stepBack(draft.more ? 'books' : 'start'),
  heading(draft.more ? 'Add the next pages' : 'Add your own book'),
  h('p', { class: 'lead soft' }, 'Only add a book you own. No other reader can see it. PDFs and photos are read by Sarvam, which may keep them for up to 45 days.'),
  field('Pages', files, 'One PDF, one text file, or up to 20 page photos in reading order.'),
  field('Title', name),
  field('Author, if you know', h('input', { type: 'text', name: 'author', maxlength: 200, autocomplete: 'off', value: author })),
  kinds,
  fromField,
  field('Language of the book', h('select', { name: 'language', required: true },
    h('option', { value: '' }, 'Choose the language'),
    options(config.languages.filter(({ id }) => id !== 'hinglish'), language))),
  h('div', { class: 'form-line' }, h('p', { class: 'reading-status' }, status, elapsed), error),
  send);

  async function upload(id) {
    const began = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - began) / 1000);
      elapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    };
    status.textContent = 'Reading your pages. This can take a few minutes, so keep Adhoori open.';
    tick();
    const timer = setInterval(tick, 1000);
    try {
      const data = new FormData(form);
      const pages = data.getAll('file');
      data.delete('file');
      for (const page of pages) data.append('file', await smaller(page));
      const { bookId, title, chapters, missing } = await api('/books/upload', { method: 'POST', body: data });
      // They may have gone on with another book while the pages were being read.
      if (id !== renderId) {
        if (location.hash === '#/start') await render(false); // the shelf they are looking at gets it too
        return toast(`${title} is ready. You will find it in Books, under Add another book.`);
      }
      draft = { book: { id: bookId, title, chapters, missing, kind: data.get('kind'), language: data.get('language') } };
      const path = await firstStep();
      if (id === renderId) go(path);
    } finally {
      clearInterval(timer);
      status.textContent = elapsed.textContent = '';
    }
  }
  return [form];
}

const missingText = (pages) => {
  const list = new Intl.ListFormat('en-IN').format(pages.map(String));
  return pages.length === 1
    ? `I could not read page ${list}, so it is left out. Add the book again with a clearer copy to include it.`
    : `I could not read pages ${list}, so they are left out. Add the book again with clearer copies to include them.`;
};

const toChapters = (book) => book.chapters.map(({ title }, index) => ({ value: index, title: chapterName(index, title), lang: book.language }));

function whereStopped() {
  const { book } = draft;
  return stepTaps({
    title: 'Where are you starting?',
    lead: 'Start completely fresh from page 1, or pick the chapter where you stopped.',
    back: 'start',
    items: toChapters(book).map((item) => ({ ...item, current: item.value === draft.chapter })),
    onpick(chapter) {
      draft.chapter = chapter;
      draft.isFresh = false;
      return afterChapter();
    },
  },
  () => book.missing?.length > 0 && h('p', null, missingText(book.missing)),
  (pick) => h('div', { class: 'fresh-row' }, button('Start completely fresh from page 1', {
    class: 'btn primary wide',
    onclick: () => { draft.isFresh = true; pick(0); },
  })));
}

// A book with one chapter has no place to choose, but pages that could not be read are named there.
const firstStep = () => (draft.book.chapters.length > 1 || draft.book.missing?.length ? 'start/where' : afterChapter());
const beforeWhy = () => (draft.book.chapters.length > 1 ? 'start/where' : 'start');
// Why is now optional for both fiction and nonfiction, with optional Riya discovery chat.
const afterChapter = () => 'start/why';

// Someone who has read here before has already said when to call.
const lastStep = () => (me.books.some(({ lastReadAt }) => lastReadAt) ? 'read' : 'start/when');

async function startBook(reasonKind, reasonText, discoveryWhy = '') {
  const mine = draft;
  const body = { bookId: draft.book.id, chapter: draft.chapter ?? 0, reasonKind, reasonText, isFresh: Boolean(draft.isFresh), discoveryWhy };
  const { userBook, suggestion } = await api('/books/start', { method: 'POST', body });
  Object.assign(mine, body, { userBook, suggestion });
  return suggestion ? 'start/offer' : lastStep();
}

function whyStarted() {
  const { book } = draft;
  const words = h('input', { type: 'text', name: 'reasonText', maxlength: 500, placeholder: 'Optional — leave blank if unsure', autocomplete: 'off', value: draft.reasonText || '', oninput: () => { draft.reasonText = words.value; keepDraft(); } });
  const chatLog = h('div', { class: 'disc-log' });
  const chatInput = h('input', { type: 'text', maxlength: 400, placeholder: 'Ask Riya if this book is right for you…' });
  const whyChip = h('div', { class: 'disc-why' });
  const speakToggle = h('input', { type: 'checkbox', checked: false });
  const sendChat = async () => {
    const q = chatInput.value.trim();
    if (!q) return;
    chatInput.value = '';
    chatLog.append(h('p', { class: 'disc-msg user' }, q));
    try {
      const { reply, suggestedWhy } = await api(`/discovery/${book.id}/message`, { method: 'POST', body: { text: q } });
      chatLog.append(h('p', { class: 'disc-msg riya' }, `Riya: ${reply}`));
      if (speakToggle.checked && !voiceOff()) {
        new Audio(`/api/discovery/${book.id}/speak?text=${encodeURIComponent(reply)}`).play().catch(() => {});
      }
      if (suggestedWhy) {
        whyChip.replaceChildren(button(`Use this reason: "${suggestedWhy}"`, {
          class: 'btn',
          onclick: () => { words.value = suggestedWhy; draft.reasonText = suggestedWhy; draft.discoveryWhy = suggestedWhy; keepDraft(); },
        }));
      }
    } catch (err) {
      toast(err.message);
    }
  };
  const discPanel = h('details', { class: 'disc-box' },
    h('summary', null, riyaAvatar('curious', 'sm'), ' Not sure yet? Talk to Riya about this book (text or voice)'),
    chatLog,
    whyChip,
    h('div', { class: 'disc-row' },
      chatInput,
      button('Send', { class: 'btn primary', onclick: sendChat })),
    !voiceOff() && h('label', { class: 'disc-voice' }, speakToggle, ' Play Riya’s reply aloud'));

  return stepTaps({
    title: 'Why this book? (Optional)',
    lead: 'Skip if you’re just curious—or chat with Riya below to decide if you want to read it.',
    back: beforeWhy(),
    items: (book.kind === 'fiction' ? [['story', 'Just for the story'], ...REASONS] : REASONS).map(([value, title]) => ({ value, title, current: value === draft.reasonKind })),
    onpick: (reasonKind) => startBook(reasonKind, words.value.trim(), draft.discoveryWhy || ''),
  },
  (pick) => h('form', { class: 'or', onsubmit: (event) => { event.preventDefault(); pick(words.value.trim() ? 'other' : (book.kind === 'fiction' ? 'story' : 'other')); } },
    field('In your own words (optional)', words),
    h('button', { class: 'btn ink', type: 'submit' }, words.value.trim() ? 'Continue' : 'Skip')),
  () => discPanel);
}

function offerChapter() {
  const { book, chapter, suggestion, userBook } = draft; // never for a story, because it takes a reason
  const all = toChapters(book);
  return stepTaps({
    title: 'One chapter fits your reason',
    lead: 'Jump to it, or carry on from where you stopped.',
    back: 'start/why',
    items: [
      { ...all[suggestion.chapter], text: 'Fits why you started' },
      { ...all[chapter], text: 'Where you stopped' },
    ],
    async onpick(to) {
      await api(`/userbooks/${userBook.id}`, { method: 'PATCH', body: { chapter: to } });
      return lastStep();
    },
  });
}

const plusIsFine = () => ask({
  title: 'Are you sure?',
  text: `ReadSure+ means up to ${config.plans.find(({ id }) => id === 'plus').callsPerDay} calls a day, and I will argue a little when you make an excuse. Saying “stop” always works.`,
  yes: 'Yes, call me',
  no: 'Not now',
});

const planItems = () => Object.entries(PLANS).map(([id, [title, line]]) => {
  const { label, callsPerDay } = config.plans.find((plan) => plan.id === id);
  return { value: id, title, text: `${label}: ${line(callsPerDay)}` };
});

// Choosing ReadSure+ always asks first; `onpick` runs only for a choice that stands.
function planChoices(onpick) {
  const group = choices('plan', 'Shall I call you?', planItems(), {
    selected: me.user.plan,
    async onchange({ target }) {
      const pick = target.value;
      if (pick === 'plus' && !await plusIsFine()) {
        const previous = group.querySelector(`[value="${me.user.plan}"]`);
        previous.checked = true;
        previous.focus();
        return;
      }
      onpick(pick);
    },
  });
  return group;
}

const timeInput = (props) => h('input', {
  type: 'time', name: 'sessionTime', required: true, min: config.window.from, max: config.window.to,
  value: me.user.sessionTime, disabled: me.user.plan === 'read', ...props,
});

const langSelect = (props) => h('select', { name: 'lang', ...props }, options(config.languages, me.user.lang));

function whenToCall() {
  const time = timeInput({ disabled: false });
  const lang = langSelect();
  return stepTaps({
    title: 'Shall I call you?',
    lead: 'On a day you do not read, your book rings and reads you the next 3 minutes.',
    back: draft.book && (draft.book.kind === 'fiction' ? beforeWhy() : 'start/why'),
    items: planItems(),
    async onpick(plan) {
      if (plan !== 'read' && !time.reportValidity()) throw new Error(`Pick a time between ${windowText()}.`);
      if (plan === 'plus' && !await plusIsFine()) return null;
      // The tap that says "call me" is the moment to ask for a way to ring when the app is closed. Nobody has to answer it.
      if (plan !== 'read' && canAsk()) allowRings().then(() => main.querySelector('.next-call')?.replaceWith(nextCallRow()), () => {});
      me = await api('/me', { method: 'PATCH', body: { plan, lang: lang.value, ...(plan !== 'read' && { sessionTime: time.value }) } });
      draft = {};
      return 'read';
    },
  }, () => h('div', { class: 'two' }, field('Every day at', time), field('We talk in', lang)),
  () => voiceOff() && h('p', { class: 'hint' }, voiceOff()));
}

/* ---------- read ---------- */

const nextCallRow = () => h('div', { class: 'next-call glass' }, h('p', null, nextCallText(), me.nextCallAt && !voiceOff() && !canRing() && ' It rings only while Adhoori is open.'), link('Change', '#/calls', 'text-link'));

const nextPages = (book, cls) => button(
  `Add the next pages${book.partial.nextPage ? `, from page ${book.partial.nextPage}` : ''}`,
  { class: cls, onclick: () => { draft = { more: book }; go('start/own'); } },
);

// An upload may hold only some of the book's pages, and running out of those is not finishing the book.
const ending = (book, cls) => (book.partial
  ? ['That is all the pages I have', `You have read every page of ${book.title} that you added. Add the next ones to go on.`, nextPages(book, cls)]
  : [`You finished ${book.title}`, 'The one you had left half-read. It is not adhoori any more.', link('Pick another book', '#/start', cls)]);

function finishedBook(book) {
  const [title, text, next] = ending(book, 'btn primary');
  return [h('section', { class: 'message panel glass' }, heading(title), h('p', { class: 'lead' }, text), next)];
}

const placeOf = (id, { from }) => `${id} ${from.chapter} ${from.para}`;

// The paragraph at the top of the screen, so that a look at another page or closing the app does not lose their line.
function keepSpot() {
  const paras = [...main.querySelectorAll('.sheet .book-text p')];
  if (!paras.length || !main.dataset.place) return;
  const top = paras.findIndex((para) => para.getBoundingClientRect().bottom > 90);
  localStorage.setItem('spot', top > 0 ? `${main.dataset.place} ${top}` : '');
}

function backToSpot() {
  const [, place, top] = localStorage.getItem('spot')?.match(/^(.+) (\d+)$/) ?? [];
  if (place && place === main.dataset.place) main.querySelectorAll('.sheet .book-text p')[top]?.scrollIntoView();
}

for (const type of ['pagehide', 'visibilitychange']) addEventListener(type, () => { keepSpot(); if (document.hidden) leaving?.(); }, true);

async function read() {
  delete main.dataset.place;
  if (!me.books.length) return redirect('start');
  const book = activeBook();
  if (!book) {
    return [h('section', { class: 'message panel glass' },
      heading('No book is open right now'),
      h('p', { class: 'lead' }, 'Pick up one you left, or start another.'),
      link('My books', '#/books', 'btn primary'))];
  }
  const isRescue = new URLSearchParams(location.hash.split('?')[1] || '').get('rescue') === '1';
  const {
    bit, finished, image, hook, frame = {}, offerRescue = false, progress,
    chapters = [], totalChapters = chapters.length || 1,
    bitIndex = 1, chapterBitCount = 1, prevBitFrom = null,
  } = await api(`/userbooks/${book.id}/bit${isRescue ? '?rescue=1' : ''}`);
  if (finished) return finishedBook(book);

  main.dataset.place = placeOf(book.id, bit);
  const opened = Date.now();
  const savedFont = Number(localStorage.getItem('readSize')) || 19;
  let fontSize = Math.max(15, Math.min(26, savedFont));
  const text = h('div', {
    class: 'book-text', tabindex: '-1', lang: book.language,
    style: `font-size:${fontSize}px`,
  }, bit.paras.map((para) => h('p', null, para)));
  const setFont = (delta) => {
    fontSize = Math.max(15, Math.min(26, fontSize + delta));
    text.style.fontSize = `${fontSize}px`;
    localStorage.setItem('readSize', String(fontSize));
  };

  const jumpToChapter = async (chIdx, forceRestart = false) => {
    if (chIdx < 0 || chIdx >= chapters.length) return;
    if (chIdx === bit.chapter && !forceRestart) {
      scrollTo({ top: 0, behavior: 'smooth' });
      return toast(`Already in Ch. ${chIdx + 1} (Bit ${bitIndex} of ${chapterBitCount}).`);
    }
    stopListening();
    await api(`/userbooks/${book.id}`, { method: 'PATCH', body: { chapter: chIdx, para: 0 } });
    await load();
    go('read');
  };

  const jumpToPosition = async (pos) => {
    if (!pos) return;
    stopListening();
    await api(`/userbooks/${book.id}`, { method: 'PATCH', body: pos });
    await load();
    go('read');
  };

  const buildTocList = (onJump) => h('ol', { class: 'toc-list' }, chapters.map((ch) => h('li', null,
    h('button', {
      type: 'button',
      class: `toc-item is-${ch.status}`,
      'aria-current': ch.status === 'current' ? 'true' : null,
      onclick: () => onJump(ch.index),
    },
    h('span', { class: 'toc-num num' }, ch.status === 'done' ? '✓' : String(ch.index + 1)),
    h('span', { class: 'toc-title', lang: book.language }, ch.title),
    h('span', { class: 'toc-time num' }, `${ch.minutes}m`)))));

  const openTocModal = () => {
    const dlg = h('dialog', { class: 'ask toc-dlg' },
      h('div', { class: 'toc-head' },
        h('div', null,
          h('p', { class: 'label' }, 'Chapters'),
          h('h2', null, book.title)),
        button('Close', { class: 'btn quiet', onclick: () => { dlg.close(); dlg.remove(); } })),
      h('p', { class: 'soft toc-sub' }, `${percentRead(progress.percent)} · Chapter ${bit.chapter + 1} of ${totalChapters} · ${about(progress.minutesLeft)} left`),
      buildTocList(async (idx) => { dlg.close(); dlg.remove(); await jumpToChapter(idx); }));
    document.body.append(dlg);
    dlg.showModal();
  };

  const listen = listenControl(book.id, `${bit.from.chapter}.${bit.from.para}.${bit.from.para + bit.paras.length}`, () => done.click()); // hearing it to the end is reading it
  const done = button('Done reading', {
    class: 'btn primary wide',
    onclick: () => act(done, async () => {
      keepSpot(); // for "Not done yet, go back"
      const id = renderId;
      const seconds = Math.round((Date.now() - opened) / 1000);
      const result = await api(`/userbooks/${book.id}/finish`, { method: 'POST', body: { to: bit.to, seconds } }).catch((err) => {
        if (err.status !== 409) throw err;
      });
      if (!result) {
        await render();
        return toast('You have moved on in this book since. This is where you are now.');
      }
      stopListening();
      const [next] = await Promise.all([
        result.endsBook ? null : api(`/userbooks/${book.id}/bit`).catch(() => null),
        load().catch(() => {}),
      ]);
      if (result.newlyUnlocked?.length) {
        toast(`Badge unlocked: ${result.newlyUnlocked.map((b) => b.title).join(', ')}!`);
      }
      if (id === renderId) show(afterBit(book, bit, result, next));
    }),
  });

  // Tap any paragraph to ask Riya a spoiler-safe question about that exact line.
  let activeAsk = null;
  text.addEventListener('click', (ev) => {
    const p = ev.target.closest('p');
    if (!p || !text.contains(p)) return;
    if (activeAsk) activeAsk.remove();
    const qInput = h('input', { type: 'text', maxlength: 250, placeholder: 'Ask Riya about this paragraph…' });
    const ans = h('p', { class: 'ask-reply' });
    const sendBtn = button('Ask Riya', {
      class: 'btn primary',
      onclick: () => act(sendBtn, async () => {
        if (!qInput.value.trim()) return;
        const { answer } = await api(`/userbooks/${book.id}/ask`, { method: 'POST', body: { passage: p.textContent, question: qInput.value.trim() } });
        ans.textContent = answer;
      }),
    });
    const pop = h('div', { class: 'tap-ask' },
      h('div', { class: 'tap-ask-head' }, riyaAvatar('curious', 'sm'), h('strong', null, 'Ask Riya (no spoilers)'), button('Close', { class: 'btn quiet', onclick: () => { pop.remove(); activeAsk = null; } })),
      h('div', { class: 'tap-ask-row' }, qInput, sendBtn),
      ans);
    p.after(pop);
    activeAsk = pop;
    qInput.focus();
  });

  const bridgeCard = frame?.bridge && h('aside', { class: 'riya-bookend glass' },
    riyaAvatar('reading', 'sm'),
    h('div', null, h('p', { class: 'label' }, 'Riya · Catch up'), h('p', null, frame.bridge)));
  const cliffCard = frame?.cliffhanger && h('aside', { class: 'riya-bookend cliff glass' },
    riyaAvatar('curious', 'sm'),
    h('div', null, h('p', { class: 'label' }, 'Riya · Coming up next'), h('p', null, frame.cliffhanger)));
  const rescueBar = offerRescue && h('div', { class: 'notice glass rescue-bar' },
    riyaAvatar('cheering', 'sm'),
    h('p', null, 'Been a couple of days? Want a gentle 1-minute comeback bit instead of the full 3 minutes?'),
    button('Just 60 seconds', { class: 'btn', onclick: () => { location.hash = '#/read?rescue=1'; } }));

  const prevCh = bit.chapter > 0 ? chapters[bit.chapter - 1] : null;
  const nextCh = bit.chapter + 1 < chapters.length ? chapters[bit.chapter + 1] : null;

  const readerBar = h('div', { class: 'book-banner glass' },
    h('div', { class: 'book-banner-main' },
      link('Books', '#/books', 'btn quiet reader-back', icon('back')),
      h('div', { class: 'book-banner-cover' }, cover(book)),
      h('div', { class: 'reader-meta' },
        h('p', { class: 'label book-banner-eyebrow' }, `Inside book${book.author ? ` · ${book.author}` : ''}`),
        h('strong', { class: 'reader-book', lang: book.language }, book.title),
        h('div', { class: 'book-banner-prog-row' },
          h('progress', { class: 'book-banner-progress', max: 100, value: Math.round(progress.percent), 'aria-label': 'Book progress' }),
          h('span', { class: 'meta' }, `Ch. ${bit.chapter + 1} of ${totalChapters} · ${percentRead(progress.percent)}`)))),
    h('div', { class: 'reader-tools' },
      link('Journal', `#/journal?book=${encodeURIComponent(book.id)}`, 'btn quiet'),
      button(`All chapters (${totalChapters})`, { class: 'btn toc-trigger', onclick: openTocModal }),
      h('div', { class: 'font-ctrl', role: 'group', 'aria-label': 'Text size' },
        button('A−', { class: 'btn quiet', title: 'Smaller text', onclick: () => setFont(-2) }),
        button('A+', { class: 'btn quiet', title: 'Larger text', onclick: () => setFont(2) })),
      button('Settings', { class: 'btn quiet', onclick: () => openBookSettings(book) })));

  const jumpSelect = h('select', {
    class: 'ch-jump-select',
    'aria-label': 'Jump to chapter',
    onchange: () => jumpToChapter(Number(jumpSelect.value)),
  }, chapters.map((ch) => h('option', { value: String(ch.index), selected: ch.index === bit.chapter },
    `${ch.status === 'done' ? '✓ ' : ''}${ch.index + 1}. ${ch.title}`)));

  const stripScroll = h('div', { class: 'chapter-strip-list', role: 'tablist', 'aria-label': 'Book chapters' },
    chapters.map((ch) => h('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': ch.status === 'current' ? 'true' : 'false',
      class: `ch-pill is-${ch.status}`,
      title: `${ch.index + 1}. ${ch.title} (${ch.minutes}m)`,
      onclick: () => jumpToChapter(ch.index),
    },
    h('span', { class: 'ch-pill-num num' }, ch.status === 'done' ? '✓' : String(ch.index + 1)),
    h('span', { class: 'ch-pill-title', lang: book.language }, ch.title))));

  const chapterStrip = chapters.length > 0 && h('nav', { class: 'chapter-strip glass', 'aria-label': 'Chapter navigation' },
    jumpSelect,
    stripScroll);

  requestAnimationFrame(() => {
    stripScroll.querySelector('.ch-pill.is-current')?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
  });

  const chapterNav = h('div', { class: 'chapter-nav' },
    prevCh
      ? button(`← Ch. ${prevCh.index + 1}: ${prevCh.title}`, { class: 'btn quiet nav-ch prev', onclick: () => jumpToChapter(prevCh.index) })
      : h('span', null),
    nextCh
      ? button(`Ch. ${nextCh.index + 1}: ${nextCh.title} →`, { class: 'btn quiet nav-ch next', onclick: () => jumpToChapter(nextCh.index) })
      : h('span', null));

  return [
    me.dropNotice && h('div', { class: 'notice panel glass' },
      h('p', null, me.dropNotice),
      button('Okay', {
        onclick: ({ currentTarget: btn }) => act(btn, async () => {
          me = await api('/me', { method: 'PATCH', body: { dropNotice: null } });
          btn.closest('.notice').remove();
          main.querySelector('h1').focus({ preventScroll: true });
        }),
      })),
    rescueBar,
    readerBar,
    chapterStrip,
    h('div', { class: 'read' },
      h('aside', { class: 'side' },
        h('section', { class: 'chapter panel glass' },
          image && h('figure', null, h('img', { class: 'chapter-art', src: image.src, alt: image.alt, title: image.credit })),
          h('div', { class: 'ch-progress-row' },
            donutChart(progress.percent, 'read so far', 60),
            h('div', null,
              h('p', { class: 'label' }, `Chapter ${bit.chapter + 1} of ${totalChapters}`),
              h('p', { class: 'ch-title-sm', lang: book.language }, bit.chapterTitle),
              h('p', { class: 'meta' }, `${about(progress.minutesLeft)} left in book`))),
          book.lastReadAt && book.daysAway >= 2
            ? h('p', { class: 'hook' }, 'Riya is glad to see you back. You stopped right here—ready to dive in?')
            : hook && h('p', { class: 'hook' }, hook),
          !voiceOff()
            ? h('div', { class: 'actions' }, listen.button, button('Call Riya', {
              onclick: () => callNow(book.id, {
                space: 'reading',
                bitText: bit.paras.join('\n').slice(0, 1400),
                reason: `Help while reading ${bit.chapterTitle}`,
              }),
            }, icon('phone')))
            : h('p', { class: 'hint' }, voiceOff()),
          listen.status),
        chapters.length > 0 && h('section', { class: 'toc-panel panel glass' },
          h('div', { class: 'toc-panel-head' },
            h('h2', null, 'Chapters'),
            h('span', { class: 'meta' }, `${totalChapters} total`)),
          buildTocList(jumpToChapter))),
      h('article', { class: 'sheet' },
        h('header', { class: 'sheet-head' },
          h('p', { class: 'label' }, `${chapterLabel(book, bit)} · Bit ${bitIndex} of ${chapterBitCount} · ${isRescue ? '1-min rescue bit' : bitTime(bit)}`),
          heading(bit.chapterTitle, book.language),
          h('p', { class: 'meta' }, 'Tap any paragraph to ask Riya (no spoilers) · Every word is the author’s original text')),
        bridgeCard,
        text,
        cliffCard,
        h('div', { class: 'bit-nav-row' },
          prevBitFrom && button('← Prev bit', { class: 'btn', onclick: () => jumpToPosition(prevBitFrom) }),
          done),
        chapterNav),
      nextCallRow()),
  ];
}

// Reusable dialog presenting a proposed (or merged updated) journal entry.
function showJournalProposal({ entry, isUpdate }) {
  if (!entry) return;
  const area = h('textarea', { rows: 5, maxlength: 1500 }, entry.text);
  const dlg = h('dialog', { class: 'ask journal-dlg' },
    h('div', { class: 'log-head' },
      riyaAvatar('reading', 'sm'),
      h('div', null,
        h('p', { class: 'label' }, isUpdate ? `Updated journal proposal · v${entry.version}` : 'Add to your book journal?'),
        h('h2', null, isUpdate ? 'Merged entry ready' : 'Riya drafted an entry'))),
    isUpdate && h('p', { class: 'soft' }, 'This updates your earlier proposal for this same reading bit so there are no duplicates.'),
    area,
    h('div', { class: 'ask-actions' },
      button('Save to journal', {
        class: 'btn primary',
        onclick: async () => {
          await api(`/journal/${entry.id}`, { method: 'PATCH', body: { text: area.value.trim(), status: 'saved' } }).catch((e) => toast(e.message));
          dlg.close(); dlg.remove();
          toast(isUpdate ? 'Journal entry updated!' : 'Added to your book journal!');
        },
      }),
      button('Skip', {
        class: 'btn quiet',
        onclick: async () => {
          await api(`/journal/${entry.id}`, { method: 'PATCH', body: { status: 'dismissed' } }).catch(() => {});
          dlg.close(); dlg.remove();
        },
      })));
  document.body.append(dlg);
  dlg.showModal();
}

function afterBit(book, bit, { progress, tryThis, askThis, endsChapter, endsBook }, next) {
  delete main.dataset.place;
  const fiction = book.kind === 'fiction';
  const bitKey = `${bit.from.chapter}.${bit.from.para}`;
  const idea = endsChapter && !fiction && tryThis;
  const prompt = idea || (fiction ? (endsChapter && askThis) || 'What do you think so far?' : 'What will you take from this bit?');
  const [title, lead, onward] = endsBook ? ending(book, 'btn primary wide') : [
    endsChapter ? 'That chapter is done' : 'That is your bit for today',
    `Your place is saved: ${percentRead(progress.percent)}.`,
    button('Read the next bit', { class: 'btn primary wide', onclick: ({ currentTarget }) => (me.user.activeUserBookId === book.id ? go('read') : act(currentTarget, () => carryOn({ id: book.id, status: 'reading' }))) }),
  ];

  const answer = h('textarea', { rows: 3, maxlength: 500, placeholder: 'Share a thought, question, or reaction…' });
  const journalBox = h('textarea', { rows: 3, maxlength: 600, placeholder: 'Optional line to add to your book journal…' });
  const replySlot = h('p', { class: 'ask-reply' });
  const fbBtn = button('Get Riya’s feedback & draft journal', {
    class: 'btn ink',
    onclick: () => act(fbBtn, async () => {
      const { reply, journal } = await api(`/userbooks/${book.id}/feedback`, {
        method: 'POST',
        body: { bitKey, bitText: bit.paras.join('\n').slice(0, 1400), text: answer.value.trim(), journalNote: journalBox.value.trim() },
      });
      replySlot.textContent = `Riya: ${reply}`;
      if (journal) showJournalProposal(journal);
    }),
  });
  let kept = '';
  let noteId = null;
  leaving = () => {
    const text = answer.value.trim();
    if (text === kept) return;
    kept = text;
    const dropOld = () => {
      const old = noteId;
      noteId = null;
      return old && api(`/memory/${old}`, { method: 'DELETE', keepalive: true }).catch(() => {});
    };
    const send = () => api(`/userbooks/${book.id}/note`, { method: 'POST', body: { kind: idea ? 'tried' : 'stuck', text }, keepalive: true })
      .then(async ({ note }) => {
        await dropOld();
        noteId = note.id;
      }, (err) => {
        if (err.status < 500) return toast(err.message, 'Okay', () => {}, { stays: true });
        kept = null;
        toast(err.message, 'Try again', send, { stays: true });
      });
    return text ? send() : dropOld();
  };

  return [h('div', { class: 'narrow' },
    h('section', { class: 'panel glass' },
      h('div', { class: 'log-head' }, riyaAvatar('cheering', 'sm'), h('div', null, heading(title), h('p', { class: 'lead' }, lead))),
      h('div', { class: 'after-next' },
        !endsBook && next?.bit && [
          h('p', { class: 'label' }, `What comes next · Bit ${next.bitIndex || ''}${next.chapterBitCount ? ` of ${next.chapterBitCount}` : ''}`),
          h('p', { class: 'choice-title', lang: book.language }, `${chapterName(next.bit.chapter, next.bit.chapterTitle)}, ${bitTime(next.bit)}`),
          next.bit.paras?.[0] && h('p', { class: 'soft next-preview' }, `Starts with: “${next.bit.paras[0].slice(0, 140)}${next.bit.paras[0].length > 140 ? '…' : ''}”`),
          (next.frame?.cliffhanger || (next.bit.chapter !== bit.chapter && next.hook)) && h('p', { class: 'soft' }, next.frame?.cliffhanger || next.hook),
        ],
        onward,
        !voiceOff() && button('Call Riya about this chapter', {
          class: 'btn wide',
          onclick: () => callNow(book.id, {
            space: 'feedback',
            bitText: bit.paras.join('\n').slice(0, 1400),
            intent: answer.value.trim(),
            reason: `Chapter discussion: ${bit.chapterTitle}`,
          }),
        }, icon('phone')),
        button('Not done yet, go back', {
          class: 'btn quiet wide',
          onclick: ({ currentTarget }) => act(currentTarget, async () => {
            await api(`/userbooks/${book.id}`, { method: 'PATCH', body: bit.from });
            await load();
            go('read');
          }),
        }))),
    h('section', { class: 'panel glass' },
      h('h2', null, idea ? 'One small thing to try' : 'Reflection & feedback'),
      h('p', { class: 'prompt' }, prompt),
      field(idea ? 'How it went, or how you will do it' : 'Your thoughts on this bit', answer),
      field('Add to your book journal? (optional)', journalBox),
      h('div', { class: 'row-actions' }, fbBtn),
      replySlot),
    nextCallRow())];
}

/* ---------- reading aloud ---------- */

const player = new Audio();
let listening = null;
let tooSlow;

function stopListening() {
  if (!listening) return;
  listening.paint('Read it to me', 'play');
  listening = null;
  player.removeAttribute('src');
  player.load();
}

function oneMoment() {
  const now = listening;
  if (!now) return;
  now.paint('One moment', 'pause');
  tooSlow = setTimeout(() => {
    now.failed = true;
    player.removeAttribute('src');
    player.load();
    now.paint('Try again', 'play', 'The voice is slow right now. Try again, or read on yourself.');
  }, 15000);
}

function playChunk() {
  const now = listening;
  now.failed = false;
  oneMoment();
  player.src = `/api/userbooks/${now.id}/listen?at=${now.at}&chunk=${now.chunk}`;
  // A blocked autoplay lands here; real failures also fire `error` below.
  player.play().catch(() => { if (listening === now && !now.failed) now.paint('Carry on', 'play'); });
}

player.addEventListener('waiting', oneMoment);
player.addEventListener('playing', () => listening?.paint('Pause', 'pause'));
player.addEventListener('pause', () => { if (!player.ended) listening?.paint('Carry on', 'play'); });
player.addEventListener('ended', () => {
  if (!listening) return;
  listening.chunk += 1;
  playChunk();
});
player.addEventListener('error', async () => {
  const now = listening;
  if (!now) return;
  now.failed = true;
  // An audio element cannot say why it failed. Asking again tells "past the last chunk" from a real problem.
  const res = await fetch(player.src).catch(() => null);
  const reason = res?.ok ? await res.body?.cancel() : (await res?.json().catch(() => null))?.error;
  if (listening !== now) return;
  if (now.chunk > 0 && res?.status === 404) {
    listening = null;
    now.paint('Read it to me', 'play', 'That is the end of this bit.');
    now.ended();
  } else {
    now.paint('Try again', 'play', reason ?? 'The voice stopped. Check your connection, then try again.');
  }
});

function listenControl(id, at, ended) {
  const status = h('p', { class: 'listen-status', role: 'status' });
  const btn = button('Read it to me', {
    class: 'btn ink',
    onclick: () => {
      if (!listening) {
        listening = { id, at, chunk: 0, paint, ended };
        playChunk();
      } else if (listening.failed || (player.paused && player.readyState < 3)) playChunk();
      else if (player.paused) player.play().catch(() => {});
      else player.pause();
    },
  }, icon('play'));
  function paint(label, iconName, message = '') {
    clearTimeout(tooSlow);
    btn.replaceChildren(icon(iconName), label);
    status.textContent = message;
  }
  return { button: btn, status };
}

/* ---------- journal ---------- */

async function journal() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  let bookFilter = params.get('book') || '';
  let statusFilter = params.get('status') || 'all';
  const { entries } = await api('/journal').catch(() => ({ entries: [] }));
  const listEl = h('ul', { class: 'journal-list' });
  const sourceLabel = { call: 'From call with Riya', feedback: 'From bit reflection', manual: 'Written by you' };

  const syncJournalBadge = () => {
    const navLink = nav.querySelector('a[href="#/journal"]');
    if (!navLink) return;
    navLink.querySelector('.nav-badge')?.remove();
    const pending = entries.filter((e) => e.status === 'proposed').length;
    if (pending > 0) navLink.append(h('span', { class: 'nav-badge journal-badge', 'aria-label': `${pending} draft proposals` }, String(pending)));
    if (tabRow) {
      const savedN = entries.filter((e) => e.status === 'saved').length;
      const btns = tabRow.querySelectorAll('.journal-tab');
      if (btns[0]) btns[0].textContent = `All (${entries.length})`;
      if (btns[1]) btns[1].textContent = `Saved (${savedN})`;
      if (btns[2]) btns[2].textContent = `Drafts (${pending})`;
    }
  };

  const draw = () => {
    const filtered = entries.filter((e) => {
      if (bookFilter && e.userBookId !== bookFilter) return false;
      if (statusFilter === 'saved' && e.status !== 'saved') return false;
      if (statusFilter === 'proposed' && e.status !== 'proposed') return false;
      return true;
    });
    if (!filtered.length) {
      listEl.replaceChildren(h('li', { class: 'journal-empty' },
        h('p', { class: 'soft' }, entries.length
          ? 'No entries match this filter yet.'
          : 'Your book journal is empty. Write or dictate your first thought above, finish a reading bit, or wrap up a call with Riya.')));
      return;
    }
    listEl.replaceChildren(...filtered.map((j) => {
      const bodySlot = h('p', { class: 'journal-text' }, j.text);
      const actions = h('div', { class: 'row-actions' });
      const card = h('li', { class: `journal-item status-${j.status}` },
        h('div', { class: 'journal-entry-head' },
          h('span', { class: `pill ${j.status === 'saved' ? 'pill-saved' : 'pill-proposed'}` }, j.status === 'saved' ? 'Saved' : 'Draft proposal'),
          h('strong', { class: 'journal-book-name' }, j.bookTitle),
          h('span', { class: 'meta' }, `${sourceLabel[j.updatedFrom] ?? j.updatedFrom} · v${j.version} · ${day(j.updatedAt || j.createdAt)}`)),
        bodySlot,
        actions);

      const startEdit = () => {
        const area = h('textarea', { rows: 4, maxlength: 1500 }, j.text);
        bodySlot.replaceWith(area);
        area.focus();
        actions.replaceChildren(
          button('Save changes', {
            class: 'btn primary',
            onclick: () => act(actions, async () => {
              const next = area.value.trim();
              if (!next) return toast('Write something first.');
              const { entry } = await api(`/journal/${j.id}`, { method: 'PATCH', body: { text: next, status: 'saved' } });
              Object.assign(j, entry);
              toast('Journal entry saved.');
              syncJournalBadge();
              draw();
            }),
          }),
          button('Cancel', { class: 'btn quiet', onclick: () => draw() }));
      };

      actions.replaceChildren(
        j.status !== 'saved' && button('Save to journal', {
          class: 'btn primary',
          onclick: () => act(actions, async () => {
            const { entry } = await api(`/journal/${j.id}`, { method: 'PATCH', body: { status: 'saved' } });
            Object.assign(j, entry);
            toast('Saved to journal.');
            syncJournalBadge();
            draw();
          }),
        }),
        button('Edit', { class: 'btn', onclick: startEdit }),
        button('Delete', {
          class: 'btn quiet',
          onclick: () => act(actions, async () => {
            await api(`/journal/${j.id}`, { method: 'DELETE', body: {} });
            const idx = entries.indexOf(j);
            if (idx >= 0) entries.splice(idx, 1);
            toast('Entry deleted.');
            syncJournalBadge();
            draw();
          }),
        }));
      return card;
    }));
  };

  const bookSelect = h('select', {
    'aria-label': 'Filter by book',
    onchange: () => { bookFilter = bookSelect.value; draw(); },
  },
  h('option', { value: '', selected: !bookFilter }, 'All books'),
  me.books.map((b) => h('option', { value: b.id, selected: bookFilter === b.id }, b.title)));

  const statusBtn = (value, label) => button(label, {
    class: `btn journal-tab${statusFilter === value ? ' is-active' : ''}`,
    onclick: () => {
      statusFilter = value;
      for (const el of tabRow.querySelectorAll('.journal-tab')) el.classList.remove('is-active');
      tabRow.querySelector(`[data-status="${value}"]`)?.classList.add('is-active');
      draw();
    },
    'data-status': value,
  });
  const savedCount = entries.filter((e) => e.status === 'saved').length;
  const draftCount = entries.filter((e) => e.status === 'proposed').length;
  const tabRow = h('div', { class: 'journal-tabs', role: 'group', 'aria-label': 'Filter entries' },
    statusBtn('all', `All (${entries.length})`),
    statusBtn('saved', `Saved (${savedCount})`),
    statusBtn('proposed', `Drafts (${draftCount})`));

  const active = activeBook() || me.books[0];
  const composeBook = h('select', { name: 'userBookId', required: true },
    me.books.map((b) => h('option', { value: b.id, selected: (bookFilter || active?.id) === b.id }, b.title)));
  const composeText = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Write or tap the mic to dictate a reflection, takeaway, or favorite line…' });
  const composeBtn = h('button', { type: 'submit', class: 'btn primary' }, 'Add to journal');
  const composer = me.books.length > 0 && h('form', {
    class: 'panel glass journal-composer',
    onsubmit: (event) => {
      event.preventDefault();
      act(composeBtn, async () => {
        const text = composeText.value.trim();
        if (!text) return toast('Write or dictate something first.');
        const { entry } = await api('/journal', { method: 'POST', body: { userBookId: composeBook.value, text } });
        entries.unshift(entry);
        composeText.value = '';
        toast('Added to your book journal!');
        await load().catch(() => {});
        render(false);
      });
    },
  },
  h('div', { class: 'journal-composer-head' },
    riyaAvatar('reading', 'sm'),
    h('div', null,
      h('h2', null, 'New journal entry'),
      h('p', { class: 'soft' }, 'Type or use the mic button inside the box to dictate.'))),
  h('div', { class: 'journal-composer-fields' },
    field('Book', composeBook),
    field('Your thought', composeText)),
  h('div', { class: 'row-actions' }, composeBtn));

  draw();

  return [h('div', { class: 'narrow journal-page' },
    h('section', { class: 'panel glass journal-hero' },
      h('div', { class: 'log-head' },
        riyaAvatar('reading', 'lg'),
        h('div', null,
          h('p', { class: 'label' }, 'Riya · Shared memory'),
          heading('Book journal'),
          h('p', { class: 'soft' }, 'Every reflection you write, feedback note, and call recap with Riya—saved in one place.')))),
    !me.books.length && h('section', { class: 'panel glass' },
      h('p', { class: 'soft' }, 'Start a book first to keep a journal for it.'),
      h('div', { class: 'row-actions' }, link('Pick a book', '#/start', 'btn primary'))),
    composer,
    me.books.length > 0 && h('section', { class: 'panel glass' },
      h('div', { class: 'journal-filters' },
        tabRow,
        bookSelect),
      listEl))];
}

/* ---------- books, and what is remembered about them ---------- */

const forgotten = new Set();

// Dependency-free SVG pie/donut progress indicator.
function donutChart(percent, label = '', size = 84) {
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct / 100);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 88 88');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('class', 'donut');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${pct}% ${label}`);
  const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  for (const [k, v] of [['cx', '44'], ['cy', '44'], ['r', String(r)], ['class', 'donut-track']]) track.setAttribute(k, v);
  const fill = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  for (const [k, v] of [['cx', '44'], ['cy', '44'], ['r', String(r)], ['class', 'donut-fill'], ['stroke-dasharray', String(circ)], ['stroke-dashoffset', String(offset)], ['transform', 'rotate(-90 44 44)']]) fill.setAttribute(k, v);
  const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  for (const [k, v] of [['x', '44'], ['y', '49'], ['text-anchor', 'middle'], ['class', 'donut-text']]) txt.setAttribute(k, v);
  txt.textContent = `${pct}%`;
  svg.append(track, fill, txt);
  return svg;
}

async function books() {
  const { notes, stats, achievements, insight } = await api('/memory');
  const { entries: journalEntries } = await api('/journal').catch(() => ({ entries: [] }));
  const list = h('div', { class: 'notes' });

  const draw = () => {
    const books = new Map(); // not Map.groupBy: iPhones before iOS 17.4 do not have it
    for (const note of notes.filter(({ id }) => !forgotten.has(id)).sort((a, b) => b.at - a.at)) {
      books.set(note.bookTitle, [...(books.get(note.bookTitle) ?? []), note]);
    }
    list.replaceChildren(...[...books].map(([title, items]) => h('section', null,
      h('h3', null, title),
      h('ul', null, items.map((note) => h('li', null,
        h('div', null,
          h('p', null, note.text),
          h('p', { class: 'meta' }, h('time', { class: 'num', datetime: new Date(note.at).toISOString() }, day(note.at)), ` · ${NOTE_LABELS[note.kind]}`)),
        h('button', { type: 'button', class: 'btn quiet icon-only', 'aria-label': `Delete note: ${note.text}`, onclick: () => forget(note.id) }, icon('trash'))))))));
    if (!books.size) list.append(h('p', { class: 'soft' }, 'Nothing yet. When something from a book or a call stays with you, I write it down here.'));
  };

  function forget(id) {
    const restore = () => { forgotten.delete(id); draw(); };
    forgotten.add(id);
    draw();
    toast('Note deleted.', 'Undo', restore, {
      // keepalive: closing the app inside the 8 seconds must still delete it.
      after: () => api(`/memory/${id}`, { method: 'DELETE', keepalive: true }).catch((err) => { restore(); toast(err.message); }),
    });
    toastBox.querySelector('button').focus();
  }

  draw();
  const numbers = [
    ['Bits read', stats.bitsRead],
    ['Words read', stats.wordsRead],
    ['Calls you picked up', stats.callsAnswered],
    ['Calls that led to reading', stats.callsThatLedToReading],
  ].map(([label, value]) => [label, value.toLocaleString('en-IN')]);
  if (stats.usualTime) numbers.push(['When you usually read', clock(stats.usualTime)]);

  const overallPct = me.books.length ? Math.round(me.books.reduce((s, b) => s + (b.percent || 0), 0) / me.books.length) : 0;
  const achBox = achievements && h('section', { class: 'panel glass achievements-card' },
    h('div', { class: 'log-head' },
      riyaAvatar('cheering', 'sm'),
      h('div', null,
        h('h2', null, `Achievements (${achievements.unlockedCount}/${achievements.totalCount})`),
        h('p', { class: 'soft' }, 'Unlock badges as you read, answer Riya, and build your journal.'))),
    h('ul', { class: 'badge-grid' }, achievements.all.map((b) => h('li', { class: `badge ${b.unlocked ? 'unlocked' : 'locked'}` },
      h('strong', null, b.title),
      h('span', { class: 'meta' }, b.desc)))));

  const journalList = h('section', { class: 'panel glass journal-card' },
    h('div', { class: 'journal-card-head' },
      h('div', { class: 'log-head' },
        riyaAvatar('reading', 'sm'),
        h('div', null,
          h('h2', null, `Book journal (${journalEntries.length})`),
          h('p', { class: 'soft' }, 'Unified entries from your reading feedback and calls with Riya.'))),
      link('Open full journal', '#/journal', 'btn')),
    journalEntries.length === 0
      ? h('p', { class: 'soft' }, 'No journal entries yet. Write one in the Journal tab, finish a bit, or end a call with Riya.')
      : h('ul', { class: 'journal-list' }, journalEntries.slice(0, 5).map((j) => h('li', { class: 'journal-item' },
        h('p', { class: 'label' }, `${j.bookTitle} · ${j.status === 'saved' ? 'Saved' : 'Draft proposal'} · v${j.version} (${j.updatedFrom})`),
        h('p', null, j.text),
        h('div', { class: 'row-actions' },
          j.status !== 'saved' && button('Save', { class: 'btn primary', onclick: async () => { await api(`/journal/${j.id}`, { method: 'PATCH', body: { status: 'saved' } }); toast('Saved to journal.'); render(false); } }),
          button('Delete', { class: 'btn quiet', onclick: async () => { await api(`/journal/${j.id}`, { method: 'DELETE', body: {} }); toast('Entry deleted.'); render(false); } }))))));

  const insightCard = insight && h('aside', { class: 'riya-bookend glass insight-card' },
    riyaAvatar('curious', 'sm'),
    h('div', null, h('p', { class: 'label' }, 'Riya’s pattern insight'), h('p', null, insight)));

  return [
    h('div', { class: 'page-title' }, heading('My books')),
    me.books.length > 0 && h('section', { class: 'panel glass overall-progress' },
      donutChart(overallPct, 'overall progress', 96),
      h('div', null,
        h('p', { class: 'label' }, 'Overall reading progress'),
        h('h2', null, `${overallPct}% across ${me.books.length} book${me.books.length === 1 ? '' : 's'}`),
        h('p', { class: 'soft' }, `${stats.bitsRead} bits read · ${stats.wordsRead.toLocaleString('en-IN')} words · ${achievements ? `${achievements.unlockedCount}/${achievements.totalCount} badges` : ''}`))),
    insightCard,
    me.books.length > 0 && h('ul', { class: 'my-books' }, me.books.map(bookRow)),
    h('p', { class: 'add-book' }, link('Add another book', '#/start', 'btn ink', icon('plus'))),
    achBox,
    journalList,
    h('div', { class: 'columns' },
      h('section', { class: 'panel glass' },
        h('h2', null, 'What Riya remembers about you'),
        h('p', { class: 'soft' }, 'So Riya never asks the same thing twice. Audio from calls is not kept. Delete anything you like.'),
        list),
      h('div', null,
        h('section', { class: 'panel glass' },
          h('h2', null, 'Your numbers'),
          h('dl', { class: 'stats' }, numbers.map(([label, value]) => h('div', null, h('dt', null, label), h('dd', { class: 'num' }, value))))),
        h('section', { class: 'panel glass' },
          h('h2', null, 'Delete everything'),
          h('p', { class: 'soft' }, 'This removes your books, notes, journal, achievements, plan and call history from Adhoori for good.'),
          button('Delete everything', { class: 'btn danger', onclick: ({ currentTarget }) => act(currentTarget, eraseMe) }))))];
}

addEventListener('pagehide', () => closeToast());

/* ---------- calls ---------- */

const setting = (title, ...body) => h('section', { class: 'panel glass' }, h('h2', { tabindex: '-1' }, title), ...body);

async function calls() {
  const nextLine = heading(nextCallText());
  const timeHint = `Between ${windowText()}, your time.`;
  const book = activeBook();
  let timer;
  const bell = !voiceOff() && h('div', null, await notifications()); // the row inside replaces itself
  const showBell = () => { if (bell) bell.hidden = me.user.plan === 'read'; }; // nothing rings on Read
  showBell();

  const save = async (body) => {
    try {
      me = await api('/me', { method: 'PATCH', body });
      toast('Saved.');
    } catch (err) {
      toast(err.message, 'Try again', () => save(body));
    }
    plans.querySelector(`[value="${me.user.plan}"]`).checked = true;
    time.value = me.user.sessionTime;
    time.disabled = me.user.plan === 'read';
    showBell();
    lang.value = me.user.lang;
    nextLine.textContent = nextCallText();
  };
  const plans = planChoices((id) => save({ plan: id }));
  const time = timeInput({
    onchange: () => {
      clearTimeout(timer);
      // Typing a time fires once per digit.
      timer = setTimeout(() => { if (time.reportValidity()) save({ sessionTime: time.value }); }, 600);
    },
    onblur: () => {
      if (time.checkValidity()) return;
      clearTimeout(timer);
      time.value = me.user.sessionTime;
      toast(`I call only between ${windowText()}, so your time is still ${clock(me.user.sessionTime)}.`);
    },
  });
  const lang = langSelect({ onchange: () => save({ lang: lang.value }) });
  const logData = await api('/calls/log').catch(() => ({ calls: [], unseenMissed: 0 }));
  if (logData.unseenMissed > 0) {
    api('/calls/log/seen', { method: 'POST', body: {} }).catch(() => {});
    me.unseenMissed = 0;
    me.latestMissed = null;
  }
  const statusLabel = { missed: 'Missed', ended: 'Answered', declined: 'Declined', cancelled: 'Cancelled', ringing: 'Ringing', scheduled: 'Scheduled', active: 'In call' };
  const logSection = h('section', { class: 'panel glass call-log' },
    h('div', { class: 'log-head' }, riyaAvatar('ringing', 'sm'), h('div', null, h('h2', null, 'Call history'), h('p', { class: 'soft' }, 'Every call and missed call from Riya, with why she called.'))),
    logData.calls.length === 0
      ? h('p', { class: 'soft' }, 'No calls yet. Tap "Call Riya now" to try your first call.')
      : h('ul', { class: 'log-list' }, logData.calls.map((c) => h('li', { class: `log-row status-${c.status}` },
        h('div', { class: 'log-main' },
          h('p', { class: 'log-title' },
            h('span', { class: `pill pill-${c.status}` }, statusLabel[c.status] ?? c.status),
            ' ', c.bookTitle),
          h('p', { class: 'soft' }, c.reason),
          h('p', { class: 'meta' }, `${c.chapterTitle} · ${when(c.endedAt || c.rungAt || c.dueAt)}${c.led ? ' · Led to reading' : ''}`)),
        !voiceOff() && c.status === 'missed' && button('Call back', { class: 'btn', onclick: () => callNow(c.userBookId, { space: 'callback', reason: 'Calling Riya back after missed call' }) })))));

  const gcalStatus = await api('/integrations/google/status').catch(() => ({ configured: false, connected: false, email: '' }));
  const gcalSection = h('section', { class: 'panel glass gcal-card' },
    h('h2', null, 'Google Calendar'),
    gcalStatus.connected
      ? [
        h('p', { class: 'soft' }, `Connected${gcalStatus.email ? ` as ${gcalStatus.email}` : ''}. Scheduled calls and promised callbacks sync automatically to your primary calendar.`),
        h('div', { class: 'row-actions' }, button('Disconnect', {
          class: 'btn quiet',
          onclick: async () => {
            await api('/integrations/google/disconnect', { method: 'POST', body: {} });
            toast('Google Calendar disconnected.');
            render(false);
          },
        })),
      ]
      : [
        h('p', { class: 'soft' }, gcalStatus.configured
          ? 'Auto-schedule reading reminders, planned calls, and promised callbacks directly on Google Calendar. Demo mode: enabled for added Google test accounts while OAuth verification is pending.'
          : 'Google Calendar integration is built and ready. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env to activate one-click OAuth syncing.'),
        h('div', { class: 'row-actions' }, gcalStatus.configured
          ? h('a', { class: 'btn ink', href: '/api/integrations/google/start' }, 'Connect Google Calendar')
          : button('Connect Google Calendar (setup pending)', { class: 'btn', onclick: () => toast('Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET to .env to activate.') })),
      ]);

  return [h('div', { class: 'calls' },
    h('section', { class: 'next panel glass' },
      h('p', { class: 'label' }, 'Next call with Riya'),
      nextLine,
      voiceOff() && h('p', { class: 'soft' }, voiceOff()),
      !voiceOff() && (book?.status === 'reading'
        ? button('Call Riya now', { class: 'btn primary wide', onclick: () => callNow(book.id, { space: 'home', reason: 'Quick call from Calls' }) }, icon('phone'))
        : link('Pick a book', '#/books', 'btn primary wide')),
      bell),
    setting('Shall Riya call you?', plans),
    setting('When and how', field('Call time', time, timeHint), field('We talk in', lang, 'The book is always read in its own language.')),
    gcalSection,
    logSection)];
}

let worker = null;

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

const canRing = () => window.Notification?.permission === 'granted';
const canAsk = () => Boolean(worker) && 'PushManager' in window && window.Notification?.permission === 'default';

// Asks first and at once, because browsers only show the question straight after a tap.
async function allowRings() {
  if (await Notification.requestPermission() !== 'granted') return;
  const ready = await worker.then(() => navigator.serviceWorker.ready)
    .catch(() => { throw new Error('Notifications could not be set up. Reload the page, then try again.'); });
  const subscription = await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: config.pushKey })
    .catch(() => { throw new Error('Your browser could not turn notifications on. Try again in a moment.'); });
  try {
    await api('/push', { method: 'POST', body: subscription });
  } catch (err) {
    await subscription.unsubscribe();
    throw err;
  }
}

async function notifications() {
  const say = (text, ...more) => h('div', { class: 'rings' }, h('p', { tabindex: '-1' }, text), ...more);
  if (!worker || !('PushManager' in window) || !('Notification' in window)) {
    return say('This browser cannot notify you, so calls ring only while Adhoori is open. On an iPhone, add Adhoori to your Home Screen first.');
  }
  if (Notification.permission === 'denied') {
    return say('Your browser is blocking notifications from Adhoori, so calls ring only while it is open. You can allow them in your browser’s site settings.');
  }
  const registration = await worker.catch(() => null);
  const saved = await registration?.pushManager.getSubscription();
  const key = saved?.options?.applicationServerKey;
  // A server that lost its disk has a new key and no list of phones, so an old subscription would never ring.
  if (key && base64url(key) !== config.pushKey) await saved.unsubscribe().catch(() => {});
  else if (saved && await api('/push', { method: 'POST', body: saved }).catch(() => null)) {
    return say('Your phone or computer will tell you when I call, even if Adhoori is closed.');
  }
  const row = say('Calls ring only while Adhoori is open, unless you allow notifications.', button('Allow notifications', {
    onclick: ({ currentTarget }) => act(currentTarget, async () => {
      await allowRings();
      const fresh = await notifications();
      row.replaceWith(fresh);
      fresh.querySelector('p').focus({ preventScroll: true });
    }),
  }));
  return row;
}

function openBookSettings(book) {
  const timeEl = h('input', { type: 'time', min: config.window.from, max: config.window.to, value: book.callTime || me.user.sessionTime });
  const planEl = h('select', null,
    h('option', { value: '', selected: !book.planOverride }, `Use default (${me.user.plan})`),
    ...config.plans.map((p) => h('option', { value: p.id, selected: book.planOverride === p.id }, p.label)));
  const remEl = h('input', { type: 'checkbox', checked: book.reminderEnabled !== 0 });
  const gcalEl = h('input', { type: 'checkbox', checked: Boolean(book.syncCalendar) });
  const dlg = h('dialog', { class: 'ask journal-dlg' },
    h('h2', null, `Settings · ${book.title}`),
    h('div', { class: 'book-settings-fields' },
      field('Book call time override', timeEl, `Between ${windowText()}, your time.`),
      field('Call plan for this book', planEl),
      h('label', { class: 'disc-voice' }, remEl, ' Enable in-app reminders for this book'),
      h('label', { class: 'disc-voice' }, gcalEl, ' Auto-sync calls for this book to Google Calendar')),
    h('div', { class: 'ask-actions' },
      button('Save settings', {
        class: 'btn primary',
        onclick: async () => {
          await api(`/userbooks/${book.id}`, {
            method: 'PATCH',
            body: { callTime: timeEl.value || null, planOverride: planEl.value || null, reminderEnabled: remEl.checked, syncCalendar: gcalEl.checked },
          }).catch((e) => toast(e.message));
          dlg.close(); dlg.remove();
          toast('Book settings saved.');
          render(false);
        },
      }),
      button('Close', { class: 'btn quiet', onclick: () => { dlg.close(); dlg.remove(); } })));
  document.body.append(dlg);
  dlg.showModal();
}

const bookRow = (() => {
  const change = (work) => async () => {
    await work();
    await render(false);
    (toastBox.querySelector('button') ?? main.querySelector('h1'))?.focus();
  };
  const activate = (id) => api(`/userbooks/${id}/activate`, { method: 'POST' });
  const setStatus = (id, status) => api(`/userbooks/${id}`, { method: 'PATCH', body: { status } });
  const press = (text, work, cls = 'btn') => button(text, { class: cls, onclick: ({ currentTarget }) => act(currentTarget, change(work)) });
  const readNow = (text, book) => button(text, { onclick: ({ currentTarget }) => act(currentTarget, () => carryOn(book)) });

  return (book) => {
    const open = book === activeBook();
    const state = book.status === 'finished' ? (book.partial ? 'All added pages read' : 'Finished')
      : book.status === 'dropped' ? 'Stopped' : open ? 'Open now' : 'Waiting for you';
    return h('li', { class: 'panel glass' },
      cover(book),
      h('div', null,
        h('p', { class: 'label' }, state),
        h('h2', { lang: book.language }, book.title),
        h('progress', { class: 'progress', max: 100, value: book.percent, 'aria-label': 'Read so far' }),
        h('p', { class: 'meta' }, percentRead(book.percent)),
        STARTED_FOR[book.reasonKind] && h('p', null, `You started it for ${STARTED_FOR[book.reasonKind]}.`),
        h('div', { class: 'row-actions' },
          book.status === 'finished' && book.partial && nextPages(book, 'btn'),
          open && book.status === 'reading' && link('Read', '#/read', 'btn primary'),
          book.status !== 'reading' && readNow(book.status === 'dropped' ? 'Pick it up again' : 'Read it again', book),
          book.status === 'reading' && !open && readNow('Read this one', book),
          link('Journal', `#/journal?book=${encodeURIComponent(book.id)}`, 'btn'),
          button('Settings', { class: 'btn', onclick: () => openBookSettings(book) }),
          book.status === 'reading' && press('Stop', async () => {
            await setStatus(book.id, 'dropped');
            const undo = async () => {
              await setStatus(book.id, 'reading');
              if (open) await activate(book.id);
            };
            toast(`Stopped ${book.title}.`, 'Undo', () => change(undo)().catch((err) => toast(err.message)));
          }, 'btn quiet'))));
  };
})();

async function eraseMe() {
  if (!await ask({
    title: 'Delete everything?',
    text: 'Your books, notes, plan and call history will be deleted from Adhoori for good. This cannot be undone.',
    yes: 'Delete everything',
    no: 'Keep it',
    danger: true,
  })) return;
  closeToast(); // a note still waiting to be deleted goes first
  await api('/me', { method: 'DELETE' });
  const registration = await worker?.catch(() => null);
  const subscription = await registration?.pushManager?.getSubscription();
  await subscription?.unsubscribe().catch(() => {});
  me = null;
  draft = {};
  go('start');
  toast('Everything is deleted.');
}

/* ---------- ringing and the call screen ---------- */

let callUi = null;

// Starts after /api/me, so the ring check cannot create a second reader before the cookie is set.
async function startCalls() {
  if (callUi) return;
  callUi = {};
  try {
    const module = await import('./call-ui.js');
    await module.initCalls({ onChange: refresh });
    callUi = module;
  } catch (err) {
    console.error('Calls did not load', err);
  }
}

// A ring or a call must not talk over the book. The call screen is a dialog inside #call-root.
new MutationObserver(() => {
  if ($('call-root').querySelector('dialog[open]')) player.pause();
}).observe($('call-root'), { subtree: true, childList: true, attributeFilter: ['open'] });

function callNow(userBookId, opts = {}) {
  stopListening();
  if (callUi?.startCallNow) callUi.startCallNow(userBookId, opts);
  else toast('Calls did not load. Reload the page to try again.', 'Reload', () => location.reload());
}

async function refresh() {
  // A call must not wipe a half-finished start screen, an answer being typed or an open question.
  if (location.hash.startsWith('#/start') || main.querySelector('textarea')?.value || document.querySelector('.ask')) return;
  const { place } = main.dataset;
  const top = scrollY;
  // Redrawing stops the reading aloud, and starting it again is paid for again. So look first if anything else changed.
  if (listening) {
    const { id } = listening;
    const [now, next] = await Promise.all([api('/me'), api(`/userbooks/${id}/bit`)]).catch(() => []);
    if (next?.bit && placeOf(id, next.bit) === place && now.user.activeUserBookId === id && now.dropNotice === me.dropNotice
      && now.books[0].bitWords === me.books[0].bitWords) {
      me = now;
      main.querySelector('.next-call')?.replaceWith(nextCallRow());
      return;
    }
  }
  await render(false);
  scrollTo(0, main.dataset.place === place ? top : 0);
  if (document.activeElement === document.body) main.querySelector('h1')?.focus({ preventScroll: true });
}

// Calls missed while the page was in the background may have changed the plan and the next call.
document.addEventListener('visibilitychange', async () => {
  // A button still at work, such as "Done reading", draws its own next page.
  if (document.hidden || !me || main.querySelector('[aria-disabled="true"]')) return;
  const now = await api('/me').catch(() => null);
  const moved = now?.user.tz !== Intl.DateTimeFormat().resolvedOptions().timeZone; // they travelled with the app open
  if (now && me && (moved || now.dropNotice !== me.dropNotice || now.nextCallAt !== me.nextCallAt || now.user.tz !== zoneHere())) refresh();
});

addEventListener('adhoori:journal', ({ detail }) => showJournalProposal(detail));

const SCREENS = { start, read, journal, calls, books };

initDictation({ onError: (msg) => toast(msg) });

worker = navigator.serviceWorker?.register('/sw.js') ?? null;
worker?.catch((err) => console.error('Ringing in the background is off', err));
addEventListener('hashchange', () => render());
// The address does not change when they tap the place they are in, for example after finishing a bit.
document.querySelector('.top').addEventListener('click', ({ target }) => {
  if (target.closest('a')?.hash !== location.hash) return;
  if (main.dataset.place && main.querySelector('.book-text')) scrollTo(0, 0);
  else render();
});
if (!location.hash) history.replaceState(null, '', '#/start'); // clicking Adhoori always returns home
render(false);
