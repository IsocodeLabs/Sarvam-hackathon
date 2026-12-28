import test from 'node:test';
import assert from 'node:assert/strict';
import { VoiceDetector, toWav } from '../public/recorder.js';
import { startCall, takeTurn } from '../server/call.js';

const sound = (ms, level) => Int16Array.from({ length: ms * 16 }, (_, i) => Math.sin(i * 0.06) * level * 32767 * Math.SQRT2);
const quiet = (ms) => sound(ms, 0.002);

function clipsFrom(parts, ownAudio = false) {
  const detector = new VoiceDetector();
  const clips = [];
  for (const part of [quiet(1000), ...parts, quiet(1500)]) {
    for (let at = 0; at < part.length; at += 320) {
      const { clip } = detector.push(part.slice(at, at + 320), ownAudio);
      if (clip) clips.push(clip);
    }
  }
  return clips;
}

test('a one-word "stop" is sent, also while the app is speaking', () => {
  assert.equal(clipsFrom([sound(200, 0.1)]).length, 1);
  assert.equal(clipsFrom([sound(200, 0.1)], true).length, 1);
});

test('silence and a click are not sent', () => {
  assert.equal(clipsFrom([]).length, 0);
  assert.equal(clipsFrom([sound(60, 0.3)]).length, 0);
});

test('a pause to think does not cut a sentence in two', () => {
  const [clip, ...more] = clipsFrom([sound(600, 0.1), quiet(600), sound(600, 0.1)]);
  assert.equal(more.length, 0);
  assert.ok(clip.length / 16 >= 1800);
});

test('a clip becomes a 16 kHz mono WAV file', async () => {
  const wav = Buffer.from(await toWav(sound(100, 0.1)).arrayBuffer());
  assert.equal(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 12), 'RIFFWAVE');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
});

// ---- the call screen, on a page just big enough to run it ----

class El {
  className = ''; children = []; dataset = {}; attributes = {}; hidden = false; disabled = false; scrollTop = 0; scrollHeight = 9999; offsetTop = 0;
  set textContent(text) { this.children = [text]; }
  get textContent() { return this.children.map((c) => c.textContent ?? c).join(''); }
  append(...nodes) { for (const node of nodes) if (node instanceof El) node.parentNode = this; this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute() {}
  addEventListener() {}
  focus() { document.activeElement = this; }
  all() { return [this, ...this.children.flatMap((c) => c.all?.() ?? [])]; }
  contains(node) { return this.all().includes(node); }
  closest() { return this.hidden ? this : this.parentNode?.closest() ?? null; } // only ever asked for [hidden]
  querySelector(query) { return this.all().find((e) => (query === 'button' ? e.tag === query : '#' + e.id === query)) ?? null; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  play() { screen.playing = this; return Promise.resolve(); }
  pause() {}
  load() {}
}

const body = new El();
const make = (tag) => Object.assign(new El(), { tag });
Object.assign(globalThis, {
  document: { head: new El(), activeElement: body, getElementById: () => body, createElement: make, createElementNS: (_, tag) => make(tag), addEventListener() {}, removeEventListener() {} },
  Audio: El, addEventListener() {}, removeEventListener() {},
});

const settle = () => new Promise((done) => setImmediate(done));
const find = (className) => body.all().filter((e) => e.className.split(' ').includes(className));
const tap = async (text) => { body.all().find((e) => e.onclick && e.textContent === text).onclick(); await settle(); };
const type = async (text) => { find('call-field')[0].value = text; find('call-field')[0].focus(); find('call-type')[0].onsubmit({ preventDefault() {} }); await settle(); };
const heard = async () => { screen.playing.onended(); await settle(); };
const says = (...list) => ({ says: list.map(([voice, text], n) => ({ n: `${text}${n}`, voice, text, chunk: voice === 'book' ? 0 : null })), ended: false });

/** Starts a call. `answers` are what the server says next, in order; an Error is a failed turn, a promise a slow one. */
async function call(t, { lang = 'en-IN', answers = [] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  screen.sent = [];
  screen.asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('/now')) return Response.json({ call: { id: 'c', title: 'The Hound', lang } });
    if (url.endsWith('/answer')) return Response.json(says(['caller', 'Hi, do you have 3 minutes?']));
    if (!url.includes('/turn')) return Response.json({});
    screen.sent.push(JSON.parse(body));
    screen.asked.push(url.split('/turn')[1]);
    const answer = await answers.shift();
    return answer instanceof Error ? Response.json({ error: answer.message }, { status: 502 }) : Response.json(answer ?? says());
  });
  t.after(async () => { find('call-btn-end')[0]?.onclick(); await settle(); find('call-btn').at(-1).onclick(); await settle(); });
  screen.startCallNow('book');
  await settle();
  t.mock.timers.tick(900); // pass the 900 ms opening audio settle delay
  await settle();
}
const screen = { sent: [], playing: null };
Object.assign(screen, await import('../public/call-ui.js'));

test('a tapped reply shows in the language of the call and reaches the server in words it knows without a model', async (t) => {
  const english = ['Yes, read', 'I am busy now', 'Tomorrow at 9 am', 'Stop'];
  await call(t, { lang: 'ta-IN' });
  await heard();
  const chips = find('call-btn-chip').map((e) => e.textContent);
  assert.equal(chips.length, 4);
  for (const chip of chips) {
    assert.match(chip, /\p{Script=Tamil}/u);
    await tap(chip);
  }
  assert.deepEqual(screen.sent.map((input) => input.text), english);
  assert.ok(find('call-line-you').at(-1).textContent.endsWith(chips[3]));

  const down = async () => { throw new Error('model down'); };
  const ctx = {
    user: { id: 'u', tz: 'Asia/Kolkata', lang: 'ta-IN', plan: 'plus' }, notes: [], kind: 'session', now: Date.parse('2026-12-28T18:00+05:30'), callsFrom: 0,
    book: { id: 'b', title: 'The Hound', author: 'A', kind: 'fiction', language: 'en-IN', chapters: [{ title: 'One', hook: 'Why?', summary: 'S.', askThis: 'Who?', tryThis: null, image: null, paras: Array(6).fill('He walked on. '.repeat(40)) }] },
    userBook: { id: 'ub', bookId: 'b', reasonKind: 'story', reasonText: '', chapter: 0, para: 1, bitWords: 300, finishedStreak: 0 },
    sarvam: { decide: down, chat: down, chatJson: down, translate: async ({ text }) => text },
  };
  const { state } = await startCall(ctx);
  const [yes, busy, tomorrow, stop] = await Promise.all(english.map((text) => takeTurn(ctx, state, { text })));
  assert.ok(!yes.ended && yes.state.step !== state.step);
  assert.equal(busy.state.step, 'when');
  assert.equal(tomorrow.effects.find((e) => e.type === 'promise').at, Date.parse('2026-12-29T09:00+05:30'));
  assert.ok(stop.ended);
  const { state: away } = await takeTurn(ctx, state, { event: 'silence' });
  assert.ok((await takeTurn(ctx, away, { text: english[2] })).effects.some((e) => e.type === 'promise'), 'also as the answer to "are you there?"');
});

test('the focus goes to the title when what had it is gone', async (t) => {
  await call(t, { answers: [new Error('no answer'), says(), { ...says(['caller', 'Bye!']), ended: true }] });
  await heard();
  await type('hello');
  body.all().find((e) => e.onclick && e.textContent === 'Try again').focus();
  await tap('Try again');
  assert.equal(document.activeElement.id, 'call-title');

  await type('bye');
  assert.equal(document.activeElement.id, 'call-title');
});

test('asking again for a lost answer uses the same number, so the server counts it once', async (t) => {
  await call(t, { answers: [new Error('Lost'), says(['caller', 'Good.'])] });
  await heard();
  await type('yes');
  await tap('Try again');
  await heard();
  await type('and then');
  const [first, again, next] = screen.asked.map((asked) => Number(asked.slice(3)));
  assert.deepEqual([again, next], [first, first + 1]);
});

test('a turn that fails twice leaves one note', async (t) => {
  await call(t, { answers: [new Error('no answer'), new Error('no answer')] });
  await heard();
  await type('hello');
  await tap('Try again');
  assert.equal(find('call-line-note').length, 1);
});

test('a "hmm" while the book is read does not lose the place on the page', async (t) => {
  await call(t, { answers: [says(['book', 'It was a dark night.'])] });
  await heard();
  await type('yes');
  const [scroller] = find('call-main');
  assert.equal(find('call-page')[0].hidden, false);
  scroller.scrollTop = 400;
  await type('hmm');
  assert.equal(find('call-page')[0].hidden, false);
  assert.equal(scroller.scrollTop, 400);

  await tap('End call');
  assert.equal(find('call-title')[0].textContent, 'You read a little');
});

test('a call that was already over on the server does not end with "that is fine"', async (t) => {
  await call(t, { answers: [{ says: [], ended: true }] });
  await heard();
  await type('yes');
  assert.equal(find('call-title')[0].textContent, 'The call ended early');
  assert.match(find('call-invite')[0].textContent, /already over/);
});

test('the helpline shows also when they hang up before the answer comes', async (t) => {
  let answer;
  await call(t, { answers: [new Promise((done) => { answer = done; })] });
  await heard();
  await type('I want to die');
  await tap('End call');
  assert.equal(find('call-title')[0].textContent, 'No reading this time');
  answer({ ...says(['caller', 'You matter more.']), ended: true, helpline: true });
  await settle();
  assert.ok(body.all().some((e) => e.href === 'tel:14416'));
});

test('choosing to type during the microphone question starts the call at once', async (t) => {
  globalThis.AudioContext = class { resume() {} close() {} };
  navigator.mediaDevices = { getUserMedia: () => new Promise(() => {}) };
  await call(t);
  assert.equal(find('call-state')[0].textContent, 'Connecting');
  await tap('Type');
  t.mock.timers.tick(900);
  await settle();
  assert.equal(find('call-state')[0].textContent, 'Speaking');
});
