import test from 'node:test';
import assert from 'node:assert/strict';
import { CALL_WINDOW, PLANS, REMINDER_AFTER_MIN, afterIgnored, clampToWindow, inWindow, isOnlyTime, localParts, nextCall, parseWhen, toUtc } from '../server/planner.js';

const IST = 'Asia/Kolkata';
const NY = 'America/New_York';
const MINUTE = 60_000;
const ist = (date, time) => toUtc(date, time, IST);

test('localParts and toUtc agree in Kolkata and New York', () => {
  assert.equal(toUtc('2026-12-28', '21:00', IST), Date.UTC(2026, 11, 28, 15, 30));
  assert.equal(toUtc('2026-12-28', '00:00', IST), Date.UTC(2026, 11, 27, 18, 30));
  assert.deepEqual(localParts(Date.UTC(2026, 11, 28, 18, 30), IST), { date: '2026-12-29', time: '00:00', weekday: 'Tuesday' });
  assert.equal(toUtc('2026-01-15', '21:00', NY), Date.UTC(2026, 0, 16, 2, 0));
  assert.equal(toUtc('2026-07-15', '21:00', NY), Date.UTC(2026, 6, 16, 1, 0));
});

test('a time zone gets one date formatter, however often it is asked for', (t) => {
  const made = t.mock.method(Intl, 'DateTimeFormat');
  for (let i = 0; i < 50; i++) localParts(i * 3_600_000, 'Asia/Tokyo');
  assert.equal(localParts(0, 'Asia/Dubai').time, '04:00');
  assert.equal(localParts(0, 'Asia/Tokyo').time, '09:00');
  assert.equal(made.mock.callCount(), 2);
});

test('isOnlyTime: a time and nothing else', () => {
  for (const text of ['raat ko 9 baje', 'kal subah saadhe saat baje', 'रात को 9 बजे', '9:30 pm', 'kal 9 baje, bye']) assert.ok(isOnlyTime(text), text);
  for (const text of ['8 baje match hai', 'raat 9 baje padha tha', 'phone band rakhunga shaam ko']) assert.ok(!isOnlyTime(text), text);
});

test('toUtc on the days New York changes its clocks', () => {
  assert.equal(toUtc('2026-03-08', '01:30', NY), Date.UTC(2026, 2, 8, 6, 30));
  assert.equal(toUtc('2026-03-08', '03:30', NY), Date.UTC(2026, 2, 8, 7, 30));
  assert.equal(toUtc('2026-03-08', '07:00', NY), Date.UTC(2026, 2, 8, 11, 0));
  assert.equal(localParts(toUtc('2026-03-08', '02:30', NY), NY).time, '03:30', 'a time the clocks skip');
  assert.equal(localParts(toUtc('2026-03-29', '02:30', 'Europe/Berlin'), 'Europe/Berlin').time, '03:30');
  assert.equal(toUtc('2026-11-01', '01:30', NY), Date.UTC(2026, 10, 1, 5, 30), 'the first of the two 01:30s');
  assert.equal(toUtc('2026-11-01', '07:00', NY), Date.UTC(2026, 10, 1, 12, 0));
});

test('the calling window includes 07:00 and 22:00 and nothing outside', () => {
  assert.deepEqual(CALL_WINDOW, { from: '07:00', to: '22:00' });
  for (const [time, ok] of [['00:00', false], ['06:59', false], ['07:00', true], ['14:00', true], ['22:00', true], ['22:01', false], ['23:59', false]]) {
    assert.equal(inWindow(ist('2026-12-28', time), IST), ok, time);
  }
  assert.equal(clampToWindow(ist('2026-12-28', '07:00'), IST), ist('2026-12-28', '07:00'));
  assert.equal(clampToWindow(ist('2026-12-28', '22:00'), IST), ist('2026-12-28', '22:00'));
  assert.equal(clampToWindow(ist('2026-12-28', '15:10') + 1234, IST), ist('2026-12-28', '15:10') + 1234);
  assert.equal(clampToWindow(ist('2026-12-28', '03:00'), IST), ist('2026-12-28', '07:00'));
  assert.equal(clampToWindow(ist('2026-12-31', '22:01'), IST), ist('2027-01-01', '07:00'));
  assert.equal(clampToWindow(toUtc('2026-03-07', '23:00', NY), NY), Date.UTC(2026, 2, 8, 11, 0), 'over a clock change');
});

const day = '2026-12-28';
const session = (status, from = '21:00', endedAt = ist(day, from) + MINUTE) => ({ kind: 'session', status, dueAt: ist(day, from), endedAt });
const call = ({ plan = 'plus', sessionTime = '21:00', tz = IST, now = ist(day, '10:00'), ...rest } = {}) =>
  nextCall({ user: { plan, sessionTime, tz }, readToday: false, callsToday: [], pending: [], now, ...rest });

test('nextCall: the session, for each plan', () => {
  assert.equal(call({ plan: 'read' }), null);
  for (const plan of ['sure', 'plus']) assert.deepEqual(call({ plan }), { kind: 'session', dueAt: ist(day, '21:00') });
  assert.equal(call({ tz: NY, now: toUtc(day, '10:00', NY) }).dueAt, toUtc(day, '21:00', NY));
  for (const edge of ['07:00', '22:00']) assert.equal(call({ sessionTime: edge, now: ist(day, '05:00') }).dueAt, ist(day, edge));
  for (const outside of ['06:59', '22:01']) assert.equal(call({ sessionTime: outside, now: ist(day, '05:00') }), null);
});

test('nextCall: already read, or a call is already waiting', () => {
  assert.equal(call({ readToday: true }), null);
  assert.equal(call({ readToday: true, callsToday: [session('missed')], now: ist(day, '21:10') }), null);
  assert.equal(call({ pending: [{ kind: 'promise', status: 'scheduled', dueAt: ist(day, '18:00') }] }), null);
});

test('nextCall: a session time that has passed is kept for a few minutes, never for hours', () => {
  assert.equal(call({ now: ist(day, '21:00') + 7000 }).dueAt, ist(day, '21:00'));
  assert.equal(call({ now: ist(day, '21:15') }).dueAt, ist(day, '21:00'));
  assert.equal(call({ now: ist(day, '21:16') }), null);
  assert.equal(call({ sessionTime: '22:00', now: ist(day, '22:05') }), null, 'late, and now outside the window');
});

test('nextCall: one reminder after a missed session', () => {
  const missed = session('missed');
  const due = missed.endedAt + REMINDER_AFTER_MIN * MINUTE;
  for (const plan of ['sure', 'plus']) assert.deepEqual(call({ plan, callsToday: [missed], now: ist(day, '21:02') }), { kind: 'reminder', dueAt: due });
  for (const status of ['ringing', 'active', 'ended', 'declined', 'cancelled']) assert.equal(call({ callsToday: [session(status)], now: ist(day, '21:02') }), null, status);
  const reminder = { kind: 'reminder', status: 'missed', dueAt: due, endedAt: due + MINUTE };
  assert.equal(call({ callsToday: [missed, reminder], now: due + 2 * MINUTE }), null);
  assert.equal(call({ plan: 'read', callsToday: [missed], now: ist(day, '21:02') }), null, 'the plan dropped after the miss');
});

test('nextCall: a reminder never falls after 22:00', () => {
  const at = (from, ended) => call({ callsToday: [session('missed', from, ist(day, ended))], now: ist(day, ended) });
  assert.equal(at('21:14', '21:15').dueAt, ist(day, '22:00'));
  assert.equal(at('21:15', '21:16'), null);
  assert.equal(at('21:30', '21:31'), null);
  assert.equal(call({ callsToday: [session('missed', '21:12', ist(day, '21:13'))], now: ist(day, '22:03') }), null, 'due at 21:58, but it is 22:03');
});

test('nextCall: daily limits, and a promise near the session', () => {
  const promise = (time) => ({ kind: 'promise', status: 'ended', dueAt: ist(day, time), endedAt: ist(day, time) + MINUTE });
  assert.equal(call({ plan: 'sure', callsToday: [promise('08:00'), promise('09:00')] }), null);
  assert.equal(call({ plan: 'plus', callsToday: [promise('08:00'), promise('09:00')] }).kind, 'session');
  assert.equal(call({ plan: 'plus', callsToday: [promise('08:00'), promise('09:00'), promise('09:30')] }), null);
  assert.equal(call({ plan: 'sure', callsToday: [promise('08:00'), session('missed')], now: ist(day, '21:02') }), null);
  assert.equal(call({ plan: 'plus', callsToday: [promise('08:00'), session('missed')], now: ist(day, '21:02') }).kind, 'reminder');
  assert.equal(call({ callsToday: [promise('21:05')], now: ist(day, '21:07') }), null, 'the promise stood in for the session');
});

test('afterIgnored drops one level after 3 in a row, never below read', () => {
  assert.deepEqual(PLANS.plus, { label: 'ReadSure+', callsPerDay: 3, maxPushes: 3 });
  assert.deepEqual(afterIgnored({ plan: 'plus', ignoredStreak: 0 }), { plan: 'plus', ignoredStreak: 1, dropped: false });
  assert.deepEqual(afterIgnored({ plan: 'plus', ignoredStreak: 1 }), { plan: 'plus', ignoredStreak: 2, dropped: false });
  assert.deepEqual(afterIgnored({ plan: 'plus', ignoredStreak: 2 }), { plan: 'sure', ignoredStreak: 0, dropped: true });
  assert.deepEqual(afterIgnored({ plan: 'sure', ignoredStreak: 2 }), { plan: 'read', ignoredStreak: 0, dropped: true });
  assert.deepEqual(afterIgnored({ plan: 'read', ignoredStreak: 2 }), { plan: 'read', ignoredStreak: 3, dropped: false });
});

// Monday 28 December 2026, 14:20 in Kolkata, unless a row says otherwise.
const NOW = ist(day, '14:20');
const local = (ms, tz = IST) => {
  const { date, time } = localParts(ms, tz);
  return `${date.slice(5)} ${time}`;
};
const heard = (text, now = NOW) => {
  const ms = parseWhen(text, now, IST);
  return ms && local(ms);
};

const PHRASES = {
  // English
  'in half an hour': '12-28 14:50',
  'half an hour': '12-28 14:50',
  'in three quarters of an hour': '12-28 15:05',
  'in a quarter of an hour': '12-28 14:35',
  'In 10 minutes.': '12-28 14:30',
  'in twenty five minutes': '12-28 14:45',
  'in about 10 to 15 minutes': '12-28 14:35',
  'in an hour': '12-28 15:20',
  'after 2 hours': '12-28 16:20',
  'an hour and a half later': '12-28 15:50',
  'one and a half hours from now': '12-28 15:50',
  'in 1.5 hours': '12-28 15:50',
  'in 1 hour 30 minutes': '12-28 15:50',
  'in a little while': '12-28 14:50',
  'give me 10 minutes': '12-28 14:30',
  '9:30 pm': '12-28 21:30',
  '9.30 p.m.': '12-28 21:30',
  '9:30': '12-28 21:30',
  '19:45': '12-28 19:45',
  "9 o'clock": '12-28 21:00',
  "call me at nine o'clock": '12-28 21:00',
  'at 11': '12-29 11:00',
  'at 7 in the evening': '12-28 19:00',
  'seven thirty pm': '12-28 19:30',
  'tomorrow at nine thirty': '12-29 09:30',
  'half past eight': '12-28 20:30',
  'nine thirty': '12-28 21:30',
  '9 at night': '12-28 21:00',
  'tomorrow around noon': '12-29 12:00',
  'in a couple of hours': '12-28 16:20',
  'quarter to nine tonight': '12-28 20:45',
  'quarter past 6 pm': '12-28 18:15',
  '12 pm tomorrow': '12-29 12:00',
  '12 am': '12-29 00:00',
  'tomorrow morning': '12-29 09:00',
  'tomorrow morning would be great': '12-29 09:00',
  'Yes, tomorrow evening is fine, thanks!': '12-29 18:00',
  tomorrow: '12-29 14:20',
  tonight: '12-28 21:00',
  'day after tomorrow at 8 pm': '12-30 20:00',
  'in two days at 6 pm': '12-30 18:00',
  'Wednesday at 5': '12-30 17:00',
  'on Monday at 9 am': '01-04 09:00',
  'I am busy, call at 9 pm': '12-28 21:00',
  "I'm in a meeting till 6": '12-28 18:00',
  'not today, tomorrow at 9 am': '12-29 09:00',
  "I can't talk right now, call me at 8 pm": '12-28 20:00',
  'good evening, call me tomorrow at 10': '12-29 10:00',
  "let's do 9 pm": '12-28 21:00',
  // Roman Hinglish
  'kal 9 baje': '12-29 09:00',
  'kal nau baje': '12-29 09:00',
  'haan theek hai, kal nau baje kar lena': '12-29 09:00',
  'kal subah': '12-29 09:00',
  'kal subah 8 baje': '12-29 08:00',
  'kal raat': '12-29 21:00',
  'kal shaam ko 7': '12-29 19:00',
  'kal raat 12 baje': '12-30 00:00',
  kal: '12-29 14:20',
  parso: '12-30 14:20',
  'kal isi time': '12-29 14:20',
  'kal mat karna, parso karna': '12-30 14:20',
  'parso subah saat baje': '12-30 07:00',
  'aaj raat': '12-28 21:00',
  'aaj raat 9 baje': '12-28 21:00',
  'aaj raat 1 baje': '12-29 01:00',
  'raat ko 9 baje': '12-28 21:00',
  'shaam ko 7': '12-28 19:00',
  'shaam ko saat baje call karna': '12-28 19:00',
  '7 baje shaam': '12-28 19:00',
  '9baje': '12-28 21:00',
  'chhe baje': '12-28 18:00',
  '3 baje': '12-28 15:00',
  '2 baje': '12-29 14:00',
  'dopahar 1 baje': '12-29 13:00',
  'subah subah 7 baje': '12-29 07:00',
  'saadhe saat baje': '12-28 19:30',
  'saadhe saat': '12-28 19:30',
  'sava aath': '12-28 20:15',
  'paune nau': '12-28 20:45',
  'dhai baje': '12-28 14:30',
  'dedh baje': '12-29 13:30',
  'nau baj ke tees minute': '12-28 21:30',
  'raat nau tees': '12-28 21:30',
  '9 baje ke 10 minute baad': '12-28 21:10',
  '10 minute mein': '12-28 14:30',
  '10 minute': '12-28 14:30',
  'das pandrah minute mein': '12-28 14:35',
  'aadhe ghante baad': '12-28 14:50',
  'ek ghante mein': '12-28 15:20',
  'ghante bhar baad': '12-28 15:20',
  'dedh ghante baad': '12-28 15:50',
  'paune do ghante baad': '12-28 16:05',
  'paune ghante mein': '12-28 15:05',
  'saadhe teen ghante baad': '12-28 17:50',
  'thodi der baad': '12-28 14:50',
  'thodi der mein karna': '12-28 14:50',
  'gaadi chala raha hoon, ghante baad': '12-28 15:20',
  'abhi meeting mein hoon, 1 ghante baad call karo': '12-28 15:20',
  '2 din baad 9 baje': '12-30 09:00',
  'ek hafte baad': '01-04 14:20',
  'somvar ko 8 baje': '01-04 08:00',
  'shanivar subah 10 baje': '01-02 10:00',
  'abhi nahi, 9 baje karna': '12-28 21:00',
  'aaj nahi kal 9 baje': '12-29 09:00',
  'nahi nahi, kal shaam ko': '12-29 18:00',
  'call kar do 9 baje': '12-28 21:00',
  'call kar do kal subah': '12-29 09:00',
  'abhi busy hoon, 9 baje call karo': '12-28 21:00',
  '9 baje tak busy hoon': '12-28 21:00',
  'ek baar 9 baje call karna': '12-28 21:00',
  // Devanagari
  'कल सुबह 8 बजे': '12-29 08:00',
  'कल सुबह ८ बजे': '12-29 08:00',
  'आधे घंटे बाद': '12-28 14:50',
  'साढ़े सात बजे': '12-28 19:30',
  'साढ़े सात': '12-28 19:30',
  'शाम को साढ़े पाँच बजे': '12-28 17:30',
  'सवा आठ बजे': '12-28 20:15',
  'पौने नौ बजे': '12-28 20:45',
  'डेढ़ घंटे बाद': '12-28 15:50',
  'ढाई बजे': '12-28 14:30',
  'आज रात नौ बजे।': '12-28 21:00',
  'आज रात': '12-28 21:00',
  'शाम को सात बजे': '12-28 19:00',
  'दस मिनट में': '12-28 14:30',
  'दो घंटे बाद': '12-28 16:20',
  'थोड़ी देर बाद': '12-28 14:50',
  'परसों सुबह': '12-30 09:00',
  'पौन घंटे में': '12-28 15:05',
  'पंद्रह बीस मिनट में': '12-28 14:40',
  'कल शाम को call कर सकते हैं आप': '12-29 18:00',
  'हाँ ठीक है, कल नौ बजे कर लेना': '12-29 09:00',
  'आज नहीं, कल शाम 6 बजे': '12-29 18:00',
  'कॉल कर दो 9 बजे': '12-28 21:00',
  'रविवार को 11 बजे': '01-03 11:00',
  'कल 9 pm': '12-29 21:00',
  'रात को 9 पी.एम.': '12-28 21:00',
  // Unsure
  '': null,
  haan: null,
  '3 log the': null,
  '9': null,
  nau: null,
  'नौ': null,
  'shaam ko 7 log aayenge': null,
  'aaj 3 chapters padhe': null,
  'office ke baad': null,
  'kal office ke baad': null,
  'kal office ke baad, 7 baje': '12-29 19:00',
  'office के बाद 8 बजे': '12-28 20:00',
  'after work at 7': '12-28 19:00',
  'kal chalega': '12-29 14:20',
  'kal dekhte hain': null,
  'kal exam hai': null,
  'kal 9 baje exam hai': null,
  'I have a meeting at 9': null,
  'at 9 I have a meeting': null,
  '1 ghante mein meeting hai': null,
  'meeting in 10 minutes': null,
  'I have a meeting in 10 minutes': null,
  'chaudah ghante baad': null,
  'kal padha tha': null,
  'कल पढ़ा था': null,
  'kal 9 baje nahi kar paunga': null,
  "don't call me tomorrow at 9": null,
  "don't call at 9": null,
  'call mat karo': null,
  nahi: null,
  'abhi nahi': null,
  'baad mein': null,
  later: null,
  aaj: null,
  'aaj ya kal': null,
  'shaam ya raat ko': null,
  '8 baje ya 9 baje': null,
  '9-10 baje': null,
  'ek do baje': null,
  'subah 12 baje': null,
  'das pandrah': null,
  '9 pm se pehle': null,
  'aaj subah 9 baje': null,
  '25 baje': null,
  '9:75 pm': null,
  '10 minute pehle': null,
  '10 minute padha maine': null,
  'ek minute': null,
  '0 minute mein': null,
  'kuch ghante baad': null,
  'next week': null,
  'agle hafte 9 baje': null,
  '2 weeks later': null,
  '10 din baad': null,
  '200 ghante baad': null,
  '1 January 9 pm': null,
  '29 tarikh ko 9 baje': null,
  'saadhe saat sau rupaye': null,
  'நாளை 9 pm': null,
};

for (const [text, expected] of Object.entries(PHRASES)) {
  test(`parseWhen: "${text}"`, () => assert.equal(heard(text), expected));
}

test('parseWhen depends on the time it is said', () => {
  const at = (time, text) => heard(text, ist(day, time));
  assert.equal(at('08:00', '9 baje'), '12-28 09:00');
  assert.equal(at('09:00', '9 baje'), '12-28 21:00', 'never the present moment');
  assert.equal(at('21:30', '9 baje'), '12-29 09:00');
  assert.equal(at('21:30', '10 baje'), '12-28 22:00');
  assert.equal(at('12:30', '11 baje'), '12-29 11:00', 'a bare 11 is never 23:00');
  assert.equal(at('21:30', 'raat ko 9 baje'), '12-29 21:00');
  assert.equal(at('21:30', 'aaj raat'), null);
  assert.equal(at('21:30', 'subah'), '12-29 09:00');
  assert.equal(at('18:30', 'shaam ko'), null, 'today or tomorrow is unclear');
  assert.equal(at('00:20', 'raat ko 1 baje'), '12-28 01:00');
  assert.equal(at('23:30', 'kal'), '12-29 22:00', 'a day with no time stays inside the window');
  assert.equal(at('23:50', '20 minute mein'), '12-29 00:10');
});

test('parseWhen works in the reader\'s own time zone, across a clock change', () => {
  const saturday = toUtc('2026-03-07', '20:00', NY);
  assert.equal(parseWhen('tomorrow at 9 am', saturday, NY), Date.UTC(2026, 2, 8, 13, 0));
  assert.equal(parseWhen('in 2 hours', saturday, NY), saturday + 120 * MINUTE);
});

test('parseWhen never gives a past time or one more than 8 days ahead', () => {
  for (const text of Object.keys(PHRASES)) {
    for (let hour = 0; hour < 24 * 7; hour += 7) {
      const now = NOW + hour * 60 * MINUTE + 12_345;
      const ms = parseWhen(text, now, IST);
      assert.ok(ms === null || (ms > now && ms <= now + 8 * 24 * 60 * MINUTE), `"${text}" at ${local(now)} gave ${ms && local(ms)}`);
    }
  }
});
