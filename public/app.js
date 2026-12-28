const $ = (id) => document.getElementById(id);
const main = $('main');
const nav = $('nav');
const toastBox = $('toast');

const REASONS = [
  ['money', 'Money and career'],
  ['health', 'Health'],
  ['relationships', 'Relationships'],
  ['story', 'I wanted the story'],
  ['other', 'Something else'],
];
const PLAN_LINES = {
  read: () => 'You read here whenever you like, and I never call you.',
  sure: (n) => `I call at your time and remind you once if you miss it, never more than ${n} calls a day.`,
  plus: (n) => `I call up to ${n} times a day and push back a little on excuses, but never after you say stop.`,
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
  plus: 'M12 5v14M5 12h14',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8.5 5v14M15.5 5v14',
  phone: 'M6.5 3.5h3L11 8 9 9.5a12 12 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z',
  trash: 'M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5',
};

let me = null;
let config = null;
let draft = {};
let tzSent = false;
let renderId = 0;

/* ---------- small helpers ---------- */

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

const heading = (text) => h('h1', { tabindex: '-1' }, text);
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
    res = await fetch(`/api${path}`, { method, headers, body, keepalive });
  } catch {
    throw new Error(navigator.onLine
      ? 'I could not reach the server. Wait a moment, then try again.'
      : 'You are offline. Connect to the internet, then try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'Something went wrong on our side. Wait a moment, then try again.');
  return data;
}

let closeToast = () => {};
function toast(text, label, action, after) {
  closeToast();
  const hide = (acted) => {
    clearTimeout(timer);
    closeToast = () => {};
    const hadFocus = toastBox.contains(document.activeElement);
    toastBox.replaceChildren();
    if (hadFocus) main.querySelector('h1')?.focus({ preventScroll: true });
    if (!acted) after?.();
  };
  const timer = setTimeout(hide, 4000);
  closeToast = () => hide();
  toastBox.append(h('span', null, text));
  if (label) toastBox.append(button(label, { class: 'btn quiet', onclick: () => { hide(true); action(); } }));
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
    class: 'cover-art', src: `/img/books/${book.id}/cover.svg`, alt: '',
    onerror: ({ currentTarget: img }) => { if (img.getAttribute('src') !== book.image.src) img.src = book.image.src; },
  })
  : h('span', { class: 'cover-art blank', 'aria-hidden': 'true' }, book.title));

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
const isNumbered = (title) => /^(chapter|part|page)\b|^(अध्याय|भाग)|^[ivxlcdm\d]+\.?$/i.test(title);
const chapterName = (index, title) => (isNumbered(title) ? title : `Chapter ${index + 1}, ${title}`);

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

const nextCallText = () => {
  if (voiceOff()) return voiceOff();
  if (me.nextCallAt) return `I will call ${when(me.nextCallAt)}.`;
  return me.user.plan === 'read' ? 'No calls. You are on the Read plan.' : 'No call is planned right now.';
};

/* ---------- routes ---------- */

const activeBook = () => me.books.find((book) => book.id === me.user.activeUserBookId && book.status !== 'dropped');

async function load() {
  me = await api('/me');
  config ??= await api('/config');
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  if (!tzSent && timeZone) {
    if (timeZone !== me.user.tz) me = await api('/me', { method: 'PATCH', body: { tz: timeZone } });
    tzSent = true;
  }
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
  let [name, step = ''] = location.hash.replace(/^#\/?/, '').split('/');
  if (!Object.hasOwn(SCREENS, name)) name = 'today';
  for (const a of nav.querySelectorAll('a')) {
    if (a.getAttribute('href') === `#/${name}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const slow = setTimeout(() => {
    // Redrawing the same screen keeps the old one until the new one is ready.
    if (id === renderId && (moveFocus || !main.querySelector('h1'))) show([h('p', { class: 'loading', role: 'status' }, 'One moment')], false);
  }, 300);
  let nodes;
  try {
    // The middle steps of the start screen already have all they need.
    if (!me || name !== 'start' || step === '' || step === 'when') await load();
    nodes = await SCREENS[name](step);
  } catch (err) {
    nodes = [h('section', { class: 'message' },
      heading('That did not load'),
      h('p', null, err.message),
      button('Try again', { class: 'btn primary', onclick: () => render() }))];
    addEventListener('online', () => { if (id === renderId) render(); }, { once: true });
  }
  clearTimeout(slow);
  if (id !== renderId || !nodes) return;
  nav.hidden = !me || name === 'start';
  show(nodes, moveFocus);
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

function stepForm({ step, title, lead, back, next, submit }, ...fields) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const wait = h('p', { class: 'form-wait', role: 'status' });
  const send = h('button', { class: 'btn primary', type: 'submit' }, next);
  const onsubmit = (event) => {
    event.preventDefault();
    const id = renderId;
    error.textContent = '';
    act(send, async () => {
      const slow = setTimeout(() => { wait.textContent = 'One moment'; }, 300);
      try {
        const path = await submit(new FormData(form));
        if (id === renderId) go(path);
      } finally {
        clearTimeout(slow);
        wait.textContent = '';
      }
    }, (message) => { error.textContent = message; });
  };
  const form = h('form', { class: 'step', onsubmit },
    h('div', { class: 'step-top' },
      back != null && link('Back', `#/${back}`, 'btn quiet', icon('back')),
      h('span', null, `Step ${step} of 4`)),
    heading(title),
    h('p', { class: 'lead' }, lead),
    ...fields,
    h('div', { class: 'step-actions' }, h('div', { class: 'form-line' }, error, wait), send));
  return [form];
}

async function pickBook() {
  draft.more = null;
  const library = await api('/library');
  const selected = draft.book?.id ?? library[0]?.id;
  return stepForm({
    step: 1,
    title: 'Which book did you stop reading?',
    lead: 'Pick one you gave up on. Read on from there, 3 minutes at a time. If you stop, your book calls and reads to you.',
    back: me.books.length ? 'today' : null,
    next: 'Next',
    submit(data) {
      draft = { book: library.find((book) => book.id === data.get('book')) };
      return 'start/where';
    },
  },
  h('fieldset', { class: 'covers' },
    h('legend', { class: 'sr' }, 'Books'),
    library.map((book) => h('label', { class: 'cover' },
      cover(book),
      h('span', { class: 'cover-row' },
        h('input', { type: 'radio', name: 'book', value: book.id, required: true, checked: book.id === selected }),
        h('span', null,
          h('span', { class: 'choice-title' }, book.title),
          h('span', { class: 'choice-text' }, book.author)))))),
  link('Add your own book', '#/start/own', 'btn wide', icon('plus')));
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
  const { title: bookTitle, author, kind = 'nonfiction', partial } = draft.more ?? {};
  const files = h('input', {
    type: 'file', name: 'file', required: true, multiple: true,
    // Naming only these two picture types makes iPhones hand over their HEIC photos as JPEG.
    accept: 'image/jpeg,image/png,application/pdf,text/plain,.pdf,.txt',
    onchange: () => {
      const list = [...files.files];
      const mixed = list.length > 1 && !list.every((file) => file.type.startsWith('image/'));
      files.setCustomValidity(mixed ? 'Choose one PDF, one text file, or only page photos.'
        : list.length > 20 ? 'Choose 20 photos or fewer.' : '');
      files.reportValidity();
    },
  });
  const status = h('span', { role: 'status' });
  const elapsed = h('span', { class: 'num', 'aria-hidden': 'true' });
  const kinds = choices('kind', 'Kind of book', [
    { value: 'nonfiction', title: 'Non-fiction' },
    { value: 'fiction', title: 'Fiction' },
  ], { selected: kind, cls: 'choices pair' });

  return stepForm({
    step: 1,
    title: 'Add your own book',
    lead: 'Only add a book you own. No other reader can see it. PDFs and photos are read by Sarvam, which may keep them for up to 45 days.',
    back: 'start',
    next: 'Read my pages',
    async submit(data) {
      const id = renderId;
      const began = Date.now();
      const tick = () => {
        const seconds = Math.floor((Date.now() - began) / 1000);
        elapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      };
      status.textContent = 'Reading your pages. This can take a few minutes, so keep this screen open.';
      tick();
      const timer = setInterval(tick, 1000);
      try {
        const pages = data.getAll('file');
        data.delete('file');
        for (const page of pages) data.append('file', await smaller(page));
        const { bookId, title, chapters, missing } = await api('/books/upload', { method: 'POST', body: data });
        // They may have gone on with another book while the pages were being read.
        if (id === renderId) draft = { book: { id: bookId, title, chapters, missing } };
        return 'start/where';
      } finally {
        clearInterval(timer);
        status.textContent = elapsed.textContent = '';
      }
    },
  },
  field('Pages', files, 'One PDF, one text file, or up to 20 page photos in reading order.'),
  field('Title', h('input', { type: 'text', name: 'title', required: true, maxlength: 200, autocomplete: 'off', value: bookTitle })),
  field('Author', h('input', { type: 'text', name: 'author', maxlength: 200, autocomplete: 'off', value: author })),
  kinds,
  h('div', { class: 'two' },
    field('Start page', h('input', { type: 'number', name: 'startPage', required: true, min: 1, step: 1, value: partial?.nextPage ?? 1, inputmode: 'numeric' })),
    field('Language of the book', h('select', { name: 'language', required: true },
      h('option', { value: '' }, 'Choose the language'),
      options(config.languages.filter(({ id }) => id !== 'hinglish'))))),
  h('p', { class: 'hint' }, 'For a PDF, give the page where you stopped. I read 20 pages from there.'),
  h('p', { class: 'reading-status' }, status, elapsed));
}

const missingText = (pages) => {
  const list = new Intl.ListFormat('en-IN').format(pages.map(String));
  return pages.length === 1
    ? `I could not read page ${list}, so it is left out. Add the book again with a clearer copy to include it.`
    : `I could not read pages ${list}, so they are left out. Add the book again with clearer copies to include them.`;
};

function whereStopped() {
  const { chapters, missing } = draft.book;
  return stepForm({
    step: 2,
    title: 'Where did you stop?',
    lead: 'A rough guess is fine. You carry on from the start of that chapter.',
    back: 'start',
    next: 'Next',
    submit(data) {
      draft.chapter = Number(data.get('chapter'));
      return 'start/why';
    },
  },
  missing?.length > 0 && h('div', { class: 'notice' }, h('p', null, missingText(missing))),
  choices('chapter', 'Chapters',
    chapters.map(({ title }, index) => ({ value: index, title: chapterName(index, title) })),
    { selected: draft.chapter ?? 0 }));
}

function whyStarted() {
  return stepForm({
    step: 3,
    title: 'Why did you start it?',
    lead: 'I will bring this up on the day you feel like giving up again.',
    back: 'start/where',
    next: 'Next',
    async submit(data) {
      const mine = draft;
      const body = {
        bookId: draft.book.id,
        chapter: draft.chapter ?? 0,
        reasonKind: data.get('reasonKind'),
        reasonText: data.get('reasonText').trim(),
      };
      const { userBook, suggestion } = await api('/books/start', { method: 'POST', body });
      Object.assign(mine, body, { userBook, suggestion });
      return suggestion ? 'start/offer' : 'start/when';
    },
  },
  choices('reasonKind', 'Reasons', REASONS.map(([value, title]) => ({ value, title })), { selected: draft.reasonKind }),
  field('In your own words, if you like', h('input', {
    type: 'text', name: 'reasonText', maxlength: 300, autocomplete: 'off', value: draft.reasonText,
  })));
}

function offerChapter() {
  const { book, chapter, suggestion, userBook } = draft;
  return stepForm({
    step: 3,
    title: 'One chapter fits your reason',
    lead: 'You can jump to it, or carry on from where you stopped.',
    back: 'start/why',
    next: 'Next',
    async submit(data) {
      await api(`/userbooks/${userBook.id}`, { method: 'PATCH', body: { chapter: Number(data.get('chapter')) } });
      return 'start/when';
    },
  },
  choices('chapter', 'Chapters', [
    { value: chapter, title: chapterName(chapter, book.chapters[chapter].title), text: 'Where you stopped' },
    { value: suggestion.chapter, title: chapterName(suggestion.chapter, suggestion.title), text: 'Fits why you started' },
  ], { selected: chapter }));
}

// Choosing ReadSure+ always asks first; `onpick` runs only for a choice that stands.
function planChoices(onpick) {
  let last = me.user.plan;
  const group = choices('plan', 'Plans', config.plans.map(({ id, label, callsPerDay }) => (
    { value: id, title: label, text: PLAN_LINES[id](callsPerDay) })), {
    selected: last,
    async onchange({ target }) {
      const pick = target.value;
      if (pick === 'plus' && !await ask({
        title: 'Are you sure?',
        text: `ReadSure+ means up to ${config.plans.find(({ id }) => id === 'plus').callsPerDay} calls a day, and I will argue a little when you make an excuse. Saying “stop” always works.`,
        yes: 'Yes, call me',
        no: 'Not now',
      })) {
        const previous = group.querySelector(`[value="${last}"]`);
        previous.checked = true;
        previous.focus();
        return;
      }
      last = pick;
      onpick(pick);
    },
  });
  return group;
}

const timeInput = (props) => h('input', {
  type: 'time', name: 'sessionTime', required: true, min: config.window.from, max: config.window.to,
  value: me.user.sessionTime, disabled: me.user.plan === 'read', ...props,
});

function whenToCall() {
  const time = timeInput();
  return stepForm({
    step: 4,
    title: 'When should I call?',
    lead: 'Pick how much of a push you want. You can change it any day.',
    next: 'Start reading',
    async submit(data) {
      // A disabled time field is not sent, so the Read plan leaves the saved time alone.
      me = await api('/me', { method: 'PATCH', body: Object.fromEntries(data) });
      draft = {};
      return 'today';
    },
  },
  planChoices((plan) => { time.disabled = plan === 'read'; }),
  field('Call time', time, `Calls come only between ${windowText()}.`),
  h('p', { class: 'hint' }, !voiceOff()
    ? 'Calls ring while Adhoori is open. To hear them when it is closed, allow notifications in Plan.'
    : nextCallText()));
}

/* ---------- today ---------- */

const nextCallRow = () => h('div', { class: 'side-block' },
  h('h2', null, 'Next call'),
  h('p', null, nextCallText()),
  link('Change', '#/plan', 'text-link'));

const nextPages = (book, cls) => button(
  `Add the next pages${book.partial.nextPage ? `, from page ${book.partial.nextPage}` : ''}`,
  { class: cls, onclick: () => { draft = { more: book }; go('start/own'); } },
);

// An upload may hold only some of the book's pages, and running out of those is not finishing the book.
const ending = (book, cls) => (book.partial
  ? ['That is all the pages I have', `You have read every page of ${book.title} that you added. Add the next ones to go on.`, nextPages(book, cls)]
  : [`You finished ${book.title}`, 'The one you had left half-read. Ab adhoori nahi rahi.', link('Pick another book', '#/start', cls)]);

function finishedBook(book) {
  const [title, text, next] = ending(book, 'btn primary');
  return [h('section', { class: 'message' }, heading(title), h('p', null, text), next)];
}

const placeOf = (id, { from }) => `${id} ${from.chapter} ${from.para}`;

async function today() {
  delete main.dataset.place;
  if (!me.books.length) return redirect('start');
  const book = activeBook();
  if (!book) {
    return [h('section', { class: 'message' },
      heading('No book is open right now'),
      h('p', null, 'Pick up one you left, or start another. Your old ones are in Plan.'),
      link('Pick a book', '#/start', 'btn primary'))];
  }
  const { bit, finished, image, hook, progress } = await api(`/userbooks/${book.id}/bit`);
  if (finished) return finishedBook(book);

  main.dataset.place = placeOf(book.id, bit);
  const opened = Date.now();
  const chapter = chapterName(bit.chapter, bit.chapterTitle);
  const text = h('div', { class: 'book-text', tabindex: '-1' }, bit.paras.map((para) => h('p', null, para)));
  const listen = listenControl(book.id);
  const done = button('Done reading', {
    class: 'btn primary wide',
    onclick: () => act(done, async () => {
      const id = renderId;
      const seconds = Math.round((Date.now() - opened) / 1000);
      const result = await api(`/userbooks/${book.id}/finish`, { method: 'POST', body: { to: bit.to, seconds } });
      stopListening();
      // Neither of these may hide that the bit was saved.
      const [next] = await Promise.all([
        result.endsBook ? null : api(`/userbooks/${book.id}/bit`).catch(() => null),
        load().catch(() => {}),
      ]);
      if (id === renderId) show(afterBit(book, bit, result, next));
    }),
  });

  return [
    me.dropNotice && h('div', { class: 'notice' },
      h('p', null, me.dropNotice),
      button('Okay', {
        onclick: ({ currentTarget: btn }) => act(btn, async () => {
          me = await api('/me', { method: 'PATCH', body: { dropNotice: null } });
          btn.closest('.notice').remove();
          main.querySelector('h1').focus({ preventScroll: true });
        }),
      })),
    book.lastReadAt && book.daysAway >= 2 && h('div', { class: 'notice' },
      h('p', null, `Good to see you. You stopped in ${chapter}. Wahin se shuru karein?`),
      button('Carry on', { onclick: () => { text.scrollIntoView(); text.focus({ preventScroll: true }); } })),
    h('div', { class: 'today' },
      h('article', null,
        image && h('figure', null,
          h('img', { class: 'chapter-art', src: image.src, alt: image.alt }),
          h('figcaption', null, image.credit)),
        h('p', { class: 'eyebrow' }, book.title),
        heading(chapter),
        hook && h('p', { class: 'hook' }, hook),
        h('p', { class: 'meta' }, `${bitTime(bit)} · ${percentRead(progress.percent)}`),
        !voiceOff()
          ? h('div', { class: 'actions' }, listen.button, button('Talk about it', { onclick: () => callNow(book.id) }, icon('phone')))
          : h('p', { class: 'hint' }, voiceOff()),
        listen.status,
        text,
        done),
      h('aside', { 'aria-label': 'Your place and next call' },
        h('div', { class: 'side-block' },
          h('h2', null, 'Your place'),
          h('progress', { max: 100, value: progress.percent, 'aria-label': 'Read so far' }),
          h('p', null, `${about(progress.minutesLeft)} of reading left`)),
        nextCallRow())),
  ];
}

function afterBit(book, bit, { progress, tryThis, askThis, endsChapter, endsBook }, next) {
  delete main.dataset.place;
  const fiction = book.kind === 'fiction';
  // The chapter's own question or idea may give away a part they have not reached.
  const idea = endsChapter && !fiction && tryThis;
  const prompt = idea || (fiction ? (endsChapter && askThis) || 'What do you think so far?' : 'What will you take from this bit?');
  const [title, lead, onward] = endsBook ? ending(book, 'btn primary wide') : [
    endsChapter ? 'That chapter is done' : 'That is your bit for today',
    `Your place is saved: ${percentRead(progress.percent)}.`,
    button('Read the next bit', { class: 'btn primary wide', onclick: () => go('today') }),
  ];

  const answer = h('textarea', { rows: 3, maxlength: 500 });
  const saved = h('p', { class: 'hint', role: 'status' });
  const save = button('Save note', {
    onclick: () => act(save, async () => {
      const text = answer.value.trim();
      if (!text) return answer.focus();
      await api(`/userbooks/${book.id}/note`, { method: 'POST', body: { kind: idea ? 'tried' : 'stuck', text } });
      answer.value = '';
      saved.textContent = 'Saved. You can see or delete it in Memory.';
    }, (message) => { saved.textContent = message; }),
  });

  return [h('section', { class: 'after' },
    heading(title),
    h('p', { class: 'lead' }, lead),
    h('div', { class: 'after-block' },
      h('h2', null, idea ? 'One small thing to try' : 'A question to sit with'),
      h('p', { class: 'prompt' }, prompt),
      field(idea ? 'How it went, or how you will do it, if you like' : 'Your answer, if you like', answer),
      h('div', { class: 'save-row' }, save, saved)),
    h('div', { class: 'after-block' },
      !endsBook && next?.bit && [
        h('h2', null, 'What comes next'),
        h('p', { class: 'next-title' }, `${chapterName(next.bit.chapter, next.bit.chapterTitle)}, ${bitTime(next.bit)}`),
        next.bit.chapter !== bit.chapter && next.hook && h('p', { class: 'soft' }, next.hook),
      ],
      onward),
    nextCallRow())];
}

/* ---------- reading aloud ---------- */

const player = new Audio();
let listening = null;

function stopListening() {
  if (!listening) return;
  listening.paint('Read it to me', 'play');
  listening = null;
  player.removeAttribute('src');
  player.load();
}

function playChunk() {
  const now = listening;
  now.failed = false;
  now.paint('One moment', 'pause');
  player.src = `/api/userbooks/${now.id}/listen?chunk=${now.chunk}`;
  // A blocked autoplay lands here; real failures also fire `error` below.
  player.play().catch(() => { if (listening === now && !now.failed) now.paint('Carry on', 'play'); });
}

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
  } else {
    now.paint('Try again', 'play', reason ?? 'The voice stopped. Check your connection, then try again.');
  }
});

function listenControl(id) {
  const status = h('p', { class: 'listen-status', role: 'status' });
  const btn = button('Read it to me', {
    onclick: () => {
      if (!listening) {
        listening = { id, chunk: 0, paint };
        playChunk();
      } else if (listening.failed) playChunk();
      else if (player.paused) player.play().catch(() => {});
      else player.pause();
    },
  }, icon('play'));
  function paint(label, iconName, message = '') {
    btn.replaceChildren(icon(iconName), label);
    status.textContent = message;
  }
  return { button: btn, status };
}

/* ---------- memory ---------- */

const forgotten = new Set();

async function memory() {
  const { notes, stats } = await api('/memory');
  const list = h('div', { class: 'notes' });

  const draw = () => {
    const books = new Map(); // not Map.groupBy: iPhones before iOS 17.4 do not have it
    for (const note of notes.filter(({ id }) => !forgotten.has(id)).sort((a, b) => b.at - a.at)) {
      books.set(note.bookTitle, [...(books.get(note.bookTitle) ?? []), note]);
    }
    list.replaceChildren(...[...books].map(([title, items]) => h('section', null,
      h('h2', null, title),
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
    toast('Note deleted.', 'Undo', restore, () => {
      // keepalive: closing the app inside the 4 seconds must still delete it.
      api(`/memory/${id}`, { method: 'DELETE', keepalive: true }).catch((err) => { restore(); toast(err.message); });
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

  return [h('section', { class: 'memory' },
    heading('What I remember about you'),
    h('p', { class: 'lead' }, 'Short notes, so I do not ask you the same thing twice. Audio from calls is not kept. Delete anything you like.'),
    list,
    h('dl', { class: 'stats' }, numbers.map(([label, value]) => h('div', null, h('dt', null, label), h('dd', { class: 'num' }, value)))),
    link('Carry on reading', '#/today', 'btn primary'))];
}

addEventListener('pagehide', () => closeToast());

/* ---------- plan ---------- */

const setting = (title, ...body) => h('section', { class: 'setting' }, h('h2', { tabindex: '-1' }, title), h('div', { class: 'setting-body' }, ...body));

async function plan() {
  const nextLine = h('p', null, nextCallText());
  const timeHint = `Between ${windowText()}, your time.`;
  const book = activeBook();
  let timer;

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
  });
  const lang = h('select', { onchange: () => save({ lang: lang.value }) }, options(config.languages, me.user.lang));

  return [h('div', { class: 'plan' },
    heading('Plan'),
    setting('Next call', nextLine, !voiceOff() && (book?.status === 'reading'
      ? button('Call me now', { class: 'btn primary', onclick: () => callNow(book.id) }, icon('phone'))
      : link('Pick a book', '#/start', 'btn primary'))),
    setting('How much of a push', plans),
    setting('Call time', field('Time', time, timeHint)),
    setting('Language', field('We talk in', lang, 'The book is always read in its own language.')),
    await notifications(),
    myBooks(),
    setting('Delete everything',
      h('p', null, 'This removes your books, notes, plan and call history from Adhoori for good.'),
      button('Delete everything', { class: 'btn danger', onclick: ({ currentTarget }) => act(currentTarget, eraseMe) })))];
}

let worker = null;

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

async function notifications() {
  const say = (text) => setting('Notifications', h('p', null, text));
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
    return say('On. Your phone or computer will tell you when I call, even if Adhoori is closed. You can turn them off in your browser’s site settings.');
  }
  const section = setting('Notifications',
    h('p', null, 'Calls ring only while Adhoori is open, unless you allow notifications.'),
    button('Allow notifications', { onclick: ({ currentTarget }) => act(currentTarget, allow) }));
  async function allow() {
    if (await Notification.requestPermission() === 'granted') {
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
    const fresh = await notifications();
    section.replaceWith(fresh);
    fresh.querySelector('h2').focus({ preventScroll: true });
  }
  return section;
}

function myBooks() {
  const change = (work) => async () => {
    await work();
    // Next call and the main button depend on the open book too.
    await render(false);
    [...main.querySelectorAll('h2')].find((title) => title.textContent === 'My books')?.focus();
  };
  const activate = (id) => api(`/userbooks/${id}/activate`, { method: 'POST' });
  const setStatus = (id, status) => api(`/userbooks/${id}`, { method: 'PATCH', body: { status } });
  const press = (text, work, cls = 'btn') => button(text, { class: cls, onclick: ({ currentTarget }) => act(currentTarget, change(work)) });

  const row = (book) => {
    const open = book === activeBook();
    const state = book.status === 'finished' ? (book.partial ? 'All added pages read' : 'Finished')
      : `${book.status === 'dropped' ? 'Stopped, ' : open ? 'Open now, ' : ''}${percentRead(book.percent)}`;
    return h('li', null,
      h('div', null, h('p', { class: 'choice-title' }, book.title), h('p', { class: 'meta' }, state)),
      h('div', { class: 'row-actions' },
        book.status === 'finished' && book.partial && nextPages(book, 'btn'),
        book.status !== 'reading' && press(book.status === 'dropped' ? 'Pick it up again' : 'Read it again', async () => {
          await setStatus(book.id, 'reading');
          await activate(book.id);
        }),
        book.status === 'reading' && !open && press('Switch to this', () => activate(book.id)),
        book.status === 'reading' && press('Stop reading', async () => {
          await setStatus(book.id, 'dropped');
          const undo = async () => {
            await setStatus(book.id, 'reading');
            if (open) await activate(book.id);
          };
          toast(`Stopped ${book.title}.`, 'Undo', () => change(undo)().catch((err) => toast(err.message)));
        }, 'btn quiet')));
  };
  return setting('My books',
    me.books.length > 0 && h('ul', { class: 'book-list' }, me.books.map(row)),
    link('Start another book', '#/start', 'btn', icon('plus')));
}

async function eraseMe() {
  if (!await ask({
    title: 'Delete everything?',
    text: 'Your books, notes, plan and call history will be deleted from Adhoori for good. This cannot be undone.',
    yes: 'Delete everything',
    no: 'Keep it',
    danger: true,
  })) return;
  await api('/me', { method: 'DELETE' });
  const registration = await worker?.catch(() => null);
  const subscription = await registration?.pushManager?.getSubscription();
  await subscription?.unsubscribe().catch(() => {});
  me = null;
  draft = {};
  tzSent = false;
  go('start');
  toast('Everything is deleted.');
}

/* ---------- calls ---------- */

let calls = null;

// Starts after /api/me, so the ring check cannot create a second reader before the cookie is set.
async function startCalls() {
  if (calls) return;
  calls = {};
  try {
    const module = await import('./call-ui.js');
    await module.initCalls({ onChange: refresh });
    calls = module;
  } catch (err) {
    console.error('Calls did not load', err);
  }
}

// A ring or a call must not talk over the book. The call screen is a dialog inside #call-root.
new MutationObserver(() => {
  if ($('call-root').querySelector('dialog[open]')) player.pause();
}).observe($('call-root'), { subtree: true, childList: true, attributeFilter: ['open'] });

function callNow(userBookId) {
  stopListening();
  if (calls?.startCallNow) calls.startCallNow(userBookId);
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
      main.querySelector('aside')?.lastElementChild.replaceWith(nextCallRow());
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
  if (now && me && (now.dropNotice !== me.dropNotice || now.nextCallAt !== me.nextCallAt)) refresh();
});

const SCREENS = { start, today, memory, plan };

worker = navigator.serviceWorker?.register('/sw.js') ?? null;
worker?.catch((err) => console.error('Ringing in the background is off', err));
addEventListener('hashchange', () => render());
render(false);
