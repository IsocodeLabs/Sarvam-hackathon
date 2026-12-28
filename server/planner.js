export const PLANS = {
  read: { label: 'Read', callsPerDay: 0, maxPushes: 0 },
  sure: { label: 'ReadSure', callsPerDay: 2, maxPushes: 1 },
  plus: { label: 'ReadSure+', callsPerDay: 3, maxPushes: 3 },
};
export const CALL_WINDOW = { from: '07:00', to: '22:00' };
export const REMINDER_AFTER_MIN = 45;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// A restart must not lose a call, but one much later than promised is worse than none.
const LATE_OK = 15 * MINUTE;
const IGNORED_LIMIT = 3;

// Building a formatter is slow, and the scheduler asks for the time of every reader on every tick.
const formatters = new Map();
function formatterFor(tz) {
  if (!formatters.has(tz)) {
    // "asia/kolkata" and "ASIA/Kolkata" are one zone but two keys, so the list is kept from growing without end.
    if (formatters.size >= 500) formatters.clear();
    formatters.set(tz, new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }
  return formatters.get(tz);
}

export function localParts(ms, tz) {
  const p = Object.fromEntries(formatterFor(tz).formatToParts(ms).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: p.weekday };
}

export function toUtc(date, time, tz) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const shifted = (guess) => {
    const p = localParts(guess, tz);
    return wanted - (Date.parse(`${p.date}T${p.time}:00Z`) - guess);
  };
  const first = shifted(wanted);
  const second = shifted(first);
  // When the clocks jump over this time, take the moment just after the jump.
  return localParts(second, tz).time === time ? second : Math.max(first, second);
}

const addDays = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

const isAllowed = (time) => time >= CALL_WINDOW.from && time <= CALL_WINDOW.to;

export const inWindow = (ms, tz) => isAllowed(localParts(ms, tz).time);

export function clampToWindow(ms, tz) {
  const { date, time } = localParts(ms, tz);
  if (isAllowed(time)) return ms;
  return toUtc(addDays(date, time < CALL_WINDOW.from ? 0 : 1), CALL_WINDOW.from, tz);
}

export function nextCall({ user, readToday, callsToday, pending, now }) {
  if (readToday || pending.length || callsToday.length >= PLANS[user.plan].callsPerDay) return null;
  const session = callsToday.find((c) => c.kind === 'session');
  const sessionAt = session?.dueAt ?? toUtc(localParts(now, user.tz).date, user.sessionTime, user.tz);
  // A call after the session time, such as the reminder or a promise, stands in for whatever was left today.
  if (callsToday.some((c) => c !== session && c.dueAt >= sessionAt)) return null;
  if (session && session.status !== 'missed') return null;
  // A time they chose after missing the first call is the better moment for the second one.
  const chosenAt = toUtc(localParts(now, user.tz).date, user.sessionTime, user.tz);
  const dueAt = !session ? sessionAt : chosenAt > session.endedAt && now - chosenAt <= LATE_OK ? chosenAt : session.endedAt + REMINDER_AFTER_MIN * MINUTE;
  if (now - dueAt > LATE_OK || !inWindow(dueAt, user.tz) || !inWindow(Math.max(dueAt, now), user.tz)) return null;
  return { kind: session ? 'reminder' : 'session', dueAt };
}

export function afterIgnored({ plan, ignoredStreak }) {
  const streak = ignoredStreak + 1;
  if (streak < IGNORED_LIMIT || plan === 'read') return { plan, ignoredStreak: streak, dropped: false };
  return { plan: plan === 'plus' ? 'sure' : 'read', ignoredStreak: 0, dropped: true };
}

// --- parseWhen: words -> tokens in capitals -> one day, one part of the day, one clock time or wait. Two of any of them is unsure.

const VOCAB = {
  TODAY: 'today aaj aj आज',
  TOMORROW: 'tomorrow tmrw kal कल टुमॉरो उद्या',
  PARSO: 'parso parson parsoon परसों परसो',
  Sunday: 'sunday ravivar raviwar itvaar itwaar itvar itwar रविवार इतवार संडे',
  Monday: 'monday mon somvar somwar somvaar somwaar सोमवार मंडे',
  Tuesday: 'tuesday tue mangalvar mangalwar mangalvaar mangalwaar मंगलवार ट्यूसडे',
  Wednesday: 'wednesday wed budhvar budhwar budhvaar budhwaar बुधवार वेडनेसडे',
  Thursday: 'thursday thu guruvar guruwar guruvaar guruwaar veervar brihaspativar गुरुवार गुरूवार वीरवार बृहस्पतिवार थर्सडे',
  Friday: 'friday fri shukravar shukrawar shukravaar shukrawaar शुक्रवार फ्राइडे',
  Saturday: 'saturday shanivar shaniwar shanivaar shaniwaar शनिवार सैटरडे',
  MORNING: 'morning subah subha savere सुबह सवेरे मॉर्निंग',
  AFTERNOON: 'afternoon dopahar dopeher dopahr दोपहर दुपहर आफ्टरनून',
  EVENING: 'evening shaam sham शाम इवनिंग ईवनिंग',
  NIGHT: 'night raat रात नाइट',
  NOON: 'noon midday',
  MIDNIGHT: 'midnight',
  NOW: 'now abhi abi अभी',
  AM: 'am एएम',
  PM: 'pm पीएम',
  BAJE: 'baje bajey bje baj oclock बजे बज',
  BAJKAR: 'bajkar bajke बजकर बजके',
  MIN: 'minute minutes min mins minat मिनट मिनिट मिनटों',
  HOUR: 'hour hours hr hrs ghanta ghante ghanton ghantey घंटा घंटे घंटों घण्टा घण्टे घन्टा घन्टे',
  DAY: 'day days din dino दिन दिनों',
  WEEK: 'week weeks hafta hafte haftey हफ्ता हफ्ते',
  HALF: 'half aadha aadhe aadhi adha adhe adhi आधा आधे आधी',
  QUARTER: 'quarter quarters',
  SAADHE: 'saadhe sadhe saade sade saadhey साढे साडे',
  SAVA: 'sava sawa savva सवा',
  PAUNE: 'paune pauney pone paun पौने पौन',
  '1h30': 'dedh derh ded डेढ',
  '2h30': 'dhai dhaai adhai ढाई अढाई',
  FEW: 'few some several little thodi thoda thode kuch kuchh kai थोडी थोडा थोडे कुछ कई',
  DER: 'der while bit देर',
  IN: 'in within',
  AFTER: 'after',
  BAAD: 'baad bad later ruk ruko rukke बाद रुक रुको रुककर',
  MEIN: 'mein me andar में अंदर',
  AT: 'at by around',
  TILL: 'till until tak तक',
  NAHI: 'nahi nahin nahii nhi nai no nope नहीं नही',
  MAT: 'mat मत',
  NOT: 'not dont cant cannot couldnt shouldnt wont wouldnt isnt never',
  BUSY: 'busy meeting meetings exam class interview appointment flight train shaadi बिजी व्यस्त मीटिंग एग्जाम परीक्षा क्लास शादी फ्लाइट ट्रेन',
  // The past, dates by number, and stretches longer than we ever promise.
  UNSURE: 'tha thi था थी थे yesterday ago last pichli pichle पिछली पिछले before pehle pahle पहले sat date tarikh tareekh taarikh तारीख '
    + 'weekend month months mahine mahina महीने महीना year saal साल january february march april june july august september october november december '
    + 'जनवरी फरवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर',
  1: 'one ek एक', 2: 'two do couple दो', 3: 'three teen तीन', 4: 'four char chaar चार', 5: 'five paanch panch पांच', 6: 'six chhe chhah chah che cheh छह छ छः छे',
  7: 'seven saat सात', 8: 'eight aath ath आठ', 9: 'nine nau नौ', 10: 'ten das dus दस', 11: 'eleven gyarah gyaarah gyara ग्यारह', 12: 'twelve barah baarah bara बारह',
  15: 'fifteen pandrah pandra पंद्रह पन्द्रह', 20: 'twenty bees बीस', 25: 'pachees pachchees pachis पच्चीस', 30: 'thirty tees तीस', 35: 'paintees पैंतीस',
  40: 'forty chalis chalees चालीस', 45: 'paintalis paintaalis pentalis पैंतालीस', 50: 'fifty pachas pachaas पचास',
};

// Words that change nothing about the time. A vague answer such as "kal" only counts when nothing else was said.
const LINK = 'ko ke ki ka k the a an of about approx roughly maybe like just karib kareeb lagbhag se to toh or ya and aur on pe par hi bhi को के की का करीब लगभग से तो या और पर ही भी IN MEIN';
const FILLER = `${LINK} AT AM 1 haan han haa ha ji yes yeah yep ok okay theek thik hai hain h sure fine good great perfect works please plz bye thanks thank shukriya dhanyavad
  na naa call calls phone ring talk baat try karna karo kar karna karke karlo kare karein karen karenge karte karunga karungi kijiye kijiyega lena lo dena do de dijiye give
  i im ill id we you u your can could will would lets let be is it its that this next coming agle agla is again back wapas dobara fir phir then so mujhe mujhko main mai hum aap tum
  free available make hoon hu hun ho hoga rahega rahunga rahungi time waqt isi same right actually um uh hmm acha accha achha chalo bhai yaar with for pakka sakte sakta sakti
  हां हा जी ठीक है हैं ना न कॉल फोन बात करना करो कर करें करेंगे करते करूंगा करूंगी कीजिए कीजिएगा लेना लो देना दो दे दीजिए मुझे मुझको मैं हम आप तुम फिर वापस दोबारा
  chalega chalegi done चलेगा चलेगी फ्री हूं हो होगा रहूंगा रहूंगी समय टाइम वक्त इसी अच्छा चलो बाय प्लीज ओके यार पक्का रहेगा सकते सकता सकती`;

// Nukta, joiners, apostrophes and the two nasal signs are typed inconsistently, so they are made one before comparing.
const clean = (text) => ` ${text} `.normalize('NFC').toLowerCase()
  .replace(/[\u093C\u200B-\u200D'’‘]/g, '')
  .replaceAll('ँ', 'ं')
  .replace(/[०-९]/g, (d) => d.codePointAt(0) - 0x966)
  .replace(/(\d)\.(\d\d)(?!\d)/g, '$1:$2')
  .replace(/(?<!\d)[.:]|[.:](?!\d)|[^\p{L}\p{M}\p{N}.:]+/gu, ' ')
  .replace(/(\d)(?=\p{L})/gu, '$1 ')
  .replace(/ ([ap]) m(?= )/g, ' $1m').replace(/ ([पए]ी?) एम(?= )/g, ' $1एम').replace(/ o clock(?= )/g, ' oclock');

const wordsOf = (list) => clean(list).trim().split(/\s+/);
const TOKENS = new Map(Object.entries(VOCAB).flatMap(([token, list]) => wordsOf(list).map((word) => [word, token])));
const links = new Set([...wordsOf(LINK), 'IN', 'MEIN']);
const fillers = new Set([...wordsOf(FILLER), ...links, 'AT', 'AM']);

// `at` is the hour meant when no hour is said. Hours past 24 are the small hours of the next date, as in "raat ko 1 baje".
const PARTS = {
  MORNING: { from: 1, to: 12, at: 9 },
  NOON: { from: 12, to: 13, at: 12 },
  AFTERNOON: { from: 11, to: 18, at: 14 },
  EVENING: { from: 15, to: 23, at: 18 },
  NIGHT: { from: 18, to: 29, at: 21 },
  MIDNIGHT: { from: 24, to: 25, at: 24 },
};
const HALVES = { AM: { from: 0, to: 12 }, PM: { from: 12, to: 24 } };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Fractions become 7h30, waits become #minutes, "3 din baad" becomes +3. Order matters.
const REWRITES = [
  [/ tonight(?= )/g, ' TODAY NIGHT'],
  [/ (?:good|shubh) (?:MORNING|AFTERNOON|EVENING|NIGHT)(?= )/g, ''],
  [/ DAY AFTER TOMORROW(?= )/g, ' PARSO'],
  [/ (?:next|agle|अगले) DAY(?= )/g, ' TOMORROW'],
  [/ (?:office|kaam|college|school|dinner|khan[ae]|ऑफिस|काम|कॉलेज|स्कूल|डिनर|खान[ाे]) (?:ke|के) BAAD(?= )| AFTER (?:work|office|college|school|dinner)(?= )/g, ' AFTERWORK'],
  [/ from NOW(?= )/g, ' BAAD'],
  [/ AT(?= (?:NIGHT|NOON|MIDNIGHT) )/g, ''],
  [/ a (\d+)(?: of)?(?= (?:HOUR|DAY) )/g, ' $1'],
  [/ HALF NIGHT(?= )/g, ' MIDNIGHT'],
  // The "do" of "kar do" and "let's do" is not a two.
  [/ (kar|bata|de|rakh|laga|lets|can|could|will|we|कर|बता|दे|रख|लगा) 2(?= (?!BAJE|AM|PM|MIN|HOUR|DAY))/g, ' $1'],
  [/ ([2-5])0 ([1-9])(?= )/g, ' $1$2'],
  [/ (\d+) and (?:a )?HALF(?= )/g, ' SAADHE $1'],
  [/ (?:an?|1) HOUR and (?:a )?HALF(?= )/g, ' 1h30 HOUR'],
  [/ HALF past (\d+)(?= )/g, ' $1h30'],
  [/ QUARTER past (\d+)(?= )/g, ' $1h15'],
  [/ QUARTER to(?= \d)/g, ' PAUNE'],
  [/ 3 QUARTER (?:of )?(?:an? )?(?=HOUR )/g, ' 0h45 '],
  [/ (?:an? )?QUARTER (?:of )?(?:an? )?(?=HOUR )/g, ' 0h15 '],
  [/ HALF (?:an? )?(?=HOUR )/g, ' 0h30 '],
  [/ PAUNE (?:1 )?(?=HOUR )/g, ' 0h45 '],
  [/ PAUNE (?=BAJE )/g, ' 12h45 '],
  [/ PAUNE (\d+)(?= )/g, (_, n) => ` ${n - 1 || 12}h45`],
  [/ SAADHE (\d+)(?= )/g, ' $1h30'],
  [/ SAVA (\d+)(?= )/g, ' $1h15'],
  [/ SAVA (?=(?:HOUR|BAJE) )/g, ' 1h15 '],
  [/ (\d+) (?:BAJKAR|BAJE (?:ke|kar|के|कर)) (\d+) MIN(?= )/g, (_, h, m) => ` ${h}:${m.padStart(2, '0')}`],
  [/ (?:a )?FEW (?:DER|time|samay|समय|टाइम)(?= )| a DER(?= )| (?:a )?FEW(?= BAAD )/g, ' #30'],
  [/(?: \d+(?: (?:to|or|ya|se|या|से))?(?= \d))*(?: (\d\S*|an?)(?: (?:more|aur|और))?)? (HOUR|MIN)(?: (?:bhar|भर))?(?= )/g, (all, n, unit, offset, line) => {
    // "Ghante baad" means one hour, but after a word we do not know ("chaudah ghante") it is some other number.
    const before = line.slice(0, offset).split(' ').at(-1);
    if (!n && (unit === 'MIN' || (before && !fillers.has(before) && before !== 'NOW'))) return all;
    const [whole, minutes = 0] = (/\d/.test(n) ? n : '1').split(/[h:]/);
    return ` #${(+whole + minutes / 60) * (unit === 'HOUR' ? 60 : 1)}`;
  }],
  [/ #(\S+)(?: (?:and|aur|और))? #(\S+)(?= )/g, (_, a, b) => ` #${+a + +b}`],
  [/( (?:IN|AFTER))? (\d+|an?) (DAY|WEEK)(?: (?:ke|के))?( (?:BAAD|MEIN))?(?= )/g, (all, pre, n, unit, post) =>
    pre || post ? ` +${(+n || 1) * (unit === 'WEEK' ? 7 : 1)}` : all],
];

const WAIT = / (?:IN|AFTER)(?: (?:AT|about|the|another|maybe|like|approx|just))* #(\S+)(?= )| #(\S+)(?: (?:ke|के|time|टाइम))*(?= (?:BAAD|MEIN) )/g;
// "9 baje meeting hai" names a time to avoid; "9 baje tak meeting hai" and "abhi meeting hai, 9 baje" do not.
const BUSY_THEN = / [#\d]\S*(?: (?:BAJE|AM|PM|MEIN|BAAD))?(?: i have)?(?: (?!TILL |NOW )\S+){0,2} BUSY | BUSY(?: (?:is|starts|hai|है))? (?:AT \d|IN #)/;

const isDay = (w) => /^(?:TODAY|TOMORROW|PARSO|\+\d+)$/.test(w) || WEEKDAYS.includes(w);

// "Not today, tomorrow at 9" means tomorrow. Any other "no" near a time is too risky to guess at, so it gives null.
function afterRefusal(said) {
  const at = said.findIndex((w) => ['NAHI', 'MAT', 'NOT'].includes(w));
  if (at < 0) return said;
  let refused = said.slice(0, at);
  let rest = said.slice(at + 1);
  if (said[at] === 'NOT') {
    const end = rest.findIndex((w) => w === 'NOW' || isDay(w)) + 1;
    if (!end) return null;
    refused = refused.concat(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (refused.some((w) => w in PARTS || /^[#\d]/.test(w))) return null;
  const refusedDay = refused.some(isDay);
  if (said[at] === 'MAT' && !refusedDay && !refused.includes('NOW')) return null;
  if (refusedDay && !rest.some(isDay)) return null;
  return afterRefusal(rest);
}

// Every "9 baje", "9:30", "shaam ko 7" in what was said, or null when a number is there that we cannot place.
function readClocks(said) {
  const words = said.filter((w) => !links.has(w));
  const clocks = new Map();
  for (let i = 0; i < words.length; i++) {
    const [, h, mark, m] = /^(\d+)(?:([:h])(\d\d))?$/.exec(words[i]) ?? [];
    if (!h) {
      if (/^\d/.test(words[i])) return null;
      continue;
    }
    const before = words[i - 1];
    let minutes = m;
    if (!mark && /^(?:15|20|25|30|35|40|45|50|55)$/.test(words[i + 1])) minutes = words[++i];
    const next = words[i + 1];
    if (/^\d/.test(next)) return null;
    const half = [next, next === 'BAJE' && words[i + 2]].find((w) => w in HALVES);
    // "Nine thirty" alone is a time, but "das pandrah" (10 15) alone is a rough count.
    const hinted = mark || (h <= 12 && minutes >= 30) || next in PARTS || before in PARTS || isDay(before) || ['AT', 'AFTER', 'TILL'].includes(before);
    const ends = !next || fillers.has(next) || /^[A-Z]/.test(next) && !['MIN', 'HOUR', 'DAY'].includes(next);
    if (mark === ':' || next === 'BAJE' || half || (hinted && ends)) {
      if (h > 23 || minutes > 59) return null;
      const key = `${+h}:${minutes ?? '00'}`;
      const known = clocks.get(key);
      if (known?.half && half && known.half !== half) return null;
      clocks.set(key, { hour: +h, minutes: minutes ?? '00', half: half ?? known?.half });
    } else if (h > 2 && !['MIN', 'HOUR', 'DAY'].includes(next)) {
      return null;   // 1 and 2 are also the "ek" and "do" of ordinary talk
    }
  }
  return [...clocks.values()];
}

// "Raat ko 9 baje" says a time and nothing more, "8 baje match hai" does not.
export const isOnlyTime = (text) => wordsOf(text).every((w) => TOKENS.has(w) || fillers.has(w) || /^\d/.test(w));

export function parseWhen(text, now, tz) {
  // In another script we might catch "9 pm" and miss the word for tomorrow.
  if (/[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]/u.test(text)) return null;
  let line = ` ${wordsOf(text).map((w) => TOKENS.get(w) ?? w).join(' ')} `;
  for (const [pattern, to] of REWRITES) line = line.replace(pattern, to);
  if (/ (?:UNSURE|WEEK) /.test(line) || BUSY_THEN.test(line)) return null;
  const said = afterRefusal(line.trim().split(' '));
  if (!said) return null;

  const today = localParts(now, tz);
  const only = (list) => [...new Set(list)];
  const days = only(said.filter(isDay).map((w) => ({ TODAY: 0, TOMORROW: 1, PARSO: 2 })[w]
    ?? (w[0] === '+' ? +w : (WEEKDAYS.indexOf(w) - WEEKDAYS.indexOf(today.weekday) + 7) % 7 || 7)));
  const parts = only(said.filter((w) => w in PARTS));
  const clocks = readClocks(said);
  if (!clocks || days.length > 1 || parts.length > 1 || clocks.length > 1) return null;
  const [day] = days;
  const part = PARTS[parts[0]];
  const [clock] = clocks;

  const promise = (ms) => (ms > now && ms <= now + 8 * DAY ? ms : null);
  const at = (d, hour, minutes = '00') =>
    toUtc(addDays(today.date, d + Math.floor(hour / 24)), `${String(hour % 24).padStart(2, '0')}:${minutes}`, tz);

  const waits = only([...` ${said.join(' ')} `.matchAll(WAIT)].map((m) => +(m[1] ?? m[2])));
  const spans = said.filter((w) => w[0] === '#');
  // "10 minute" on its own is an answer, "ek minute" on its own is "hold on".
  if (!waits.length && spans.length === 1 && +spans[0].slice(1) >= 5 && said.every((w) => w === spans[0] || fillers.has(w))) waits.push(+spans[0].slice(1));
  if (waits.length) return waits.length > 1 || clock || part || day ? null : promise(now + waits[0] * MINUTE);

  if (clock) {
    const { hour, minutes, half } = clock;
    // "Office ke baad" is no time by itself, but the seven in it is not seven in the morning.
    const range = HALVES[half] ?? part ?? (said.includes('AFTERWORK') ? PARTS.EVENING : undefined);
    let hours = [hour];
    if (hour >= 1 && hour <= 12) {
      hours = [hour % 12, hour % 12 + 12, hour % 12 + 24].filter((h) =>
        range ? h >= range.from && h < range.to : h < 24 && isAllowed(`${String(h).padStart(2, '0')}:${minutes}`));
    }
    // Yesterday is tried too: just after midnight, "raat ko 1 baje" still belongs to the night before.
    const times = (day === undefined ? [-1, 0, 1] : [day]).flatMap((d) => hours.map((h) => at(d, h, minutes)));
    return promise(times.find((ms) => ms > now));
  }

  if (!said.every((w) => fillers.has(w) || w in PARTS || isDay(w))) return null;
  if (part) {
    const first = at(day ?? 0, part.at);
    if (day !== undefined || first > now) return promise(first);
    // "Shaam ko" said at half past six could be today or tomorrow.
    return today.time.slice(0, 2) < part.to ? null : promise(at(1, part.at));
  }
  if (!day) return null;
  const { from, to } = CALL_WINDOW;
  const time = today.time < from ? from : today.time > to ? to : today.time;
  return promise(toUtc(addDays(today.date, day), time, tz));
}
