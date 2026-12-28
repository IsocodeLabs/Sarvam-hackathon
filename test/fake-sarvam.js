// A stand-in for Sarvam: same routes, shapes and refusals as the docs, with keyword rules where the models would be.
import { createServer } from 'node:http';
import { PDFDocument } from 'pdf-lib';

const SPEAKERS = new Set(`
  arnab_bn_conversation roopa_bn_conversational bimal_bn_suspense aditi_en_stories aparna_en_companion aparna_en_edtech ashwin_en_sports
  ashwin_en_sports_energetic chandrika_en_stories dev_en_recovery dev_en_conversational deven_en_conversation ishita_en_customer ishita_en_medical
  ishita_en_numbers ishita_en_social ishita_en_stories kalpit_en_edtech nachiket_en_ads neha_en_customer neha_en_latenight nupur_en_kids ojas_en_social
  ritu_en_edtech ritu_en_latenight ritu_en_medical ritu_en_reels rohan_en_recovery roopa_en_conversational rustom_en_suspense sanchita_en_companion
  sanchita_en_insurance sanchita_en_recovery sanchita_en_market sanchita_en_social shabana_en_edtech shalini_en_companion shalini_en_customer
  shubh_en_narration shubh_en_numbers shubh_en_ads shubh_en_recovery shubh_en_audiobook shubh_en_narration_gentle shubh_en_sports simran_en_narration
  simran_en_automobile simran_en_conversation simran_en_customer simran_en_edtech simran_en_edtech_bot simran_en_sales simran_en_recovery simran_en_ads
  simran_en_therapist sunny_en_social varun_en_ads varun_en_suspense zarina_en_conversation amelia_en_conversational sophia_en_conversational
  girish_en_documentary girish_en_devotional payal_en_edtech sarang_en_narration ishita_enhi_companion ishita_enhi_customer
  ishita_enhi_customer_expressive sanchita_enhi_companion shalini_enhi_companion shalini_enhi_customer shubh_enhi_companion shubh_enhi_ads
  shubh_enhi_banking simran_enhi_companion simran_enhi_customer simran_enhi_banking_expressive sunny_enhi_customer bhavik_gu_conversation
  pooja_gu_conversational pooja_gu_customer aayan_hi_conversational amit_hi_conversational ashutosh_hi_conversational kabir_hi_conversational
  kavya_hi_conversational manan_hi_conversational rahul_hi_conversational sumit_hi_conversational aditya_hi_conversational aditya_hi_sales
  anand_hi_documentary anand_hi_news aparna_hi_customer aparna_hi_kyc ashok_hi_character ashok_hi_news chhavi_hi_kids ishita_hi_ads ishita_hi_edtech
  ishita_hi_banking ishita_hi_ads_informal ishita_hi_devotional ishita_hi_numbers ishita_hi_social kunal_hi_kids mahesh_hi_documentary
  mani_hi_devotional mani_hi_conversational mohit_hi_conversational nachiket_hi_devotional priya_hi_recovery ratan_hi_latenight
  ratan_hi_customer_expressive ratan_hi_documentary ratan_hi_devotional ratan_hi_recovery ratan_hi_social ratan_hi_sports ratan_hi_latenight_warm
  rehan_hi_social ritu_hi_customer_utility ritu_hi_kids ritu_hi_conversation ritu_hi_customer ritu_hi_edtech ritu_hi_ads_formal ritu_hi_banking
  ritu_hi_ads_informal ritu_hi_insurance ritu_hi_edtech_bot ritu_hi_medical ritu_hi_sales ritu_hi_reels ritu_hi_social ritu_hi_customer_warm
  ritu_hi_social_lively roopa_hi_companion roopa_hi_narration roopa_hi_recovery roopa_hi_market roopa_hi_conversational sanchita_hi_assistant
  sanchita_hi_edtech sanchita_hi_banking sanchita_hi_feedback sanchita_hi_ads_formal sanchita_hi_ads_informal sanchita_hi_interview sanchita_hi_romantic
  sanchita_hi_market sanchita_hi_social sanchita_hi_kyc sarika_hi_conversation shalini_hi_companion shalini_hi_social shreya_hi_conversational
  shreya_hi_news shruti_hi_edtech shubh_hi_customer shubh_hi_ecomm shubh_hi_stories_mixed shubh_hi_devotional shubh_hi_ads shubh_hi_recovery
  shubh_hi_stories_dramatic simran_hi_assistant simran_hi_narration simran_hi_automobile simran_hi_conversation simran_hi_news_breaking
  simran_hi_social_energetic simran_hi_social_excited simran_hi_latenight simran_hi_news simran_hi_recovery simran_hi_sales suchitra_hi_ecomm
  suhani_hi_social sunny_hi_ads sunny_hi_reels tarun_hi_conversational tarun_hi_sales chaitra_hi_customer shilpa_hi_narration tanya_hi_narration
  aarti_hi_customer advait_hi_character aryaman_hi_ads chirag_hi_social girish_hi_devotional mukul_hi_ads mukul_hi_suspense suman_hi_companion
  vaibhav_hi_social vandana_hi_ecomm vipul_hi_social chaitra_kn_conversation chaitra_kn_narration chetan_kn_conversation suchitra_kn_narration
  darshan_kn_customer hamsa_kn_narration manjunath_kn_ivr prajwal_kn_narration sahana_kn_customer spoorthi_kn_customer yashas_kn_sales
  anagha_ml_companion midhun_ml_companion nimisha_ml_companion sreejith_ml_customer ishita_mr_conversational mrunal_mr_narration neha_mr_narration
  nilesh_mr_conversation ritu_mr_insurance ritu_mr_narration rupali_mr_stories soham_mr_narration mukul_mr_stories ashis_or_customer barsha_or_stories
  debasish_or_narration ipsita_or_customer jyotirmayee_or_edtech manas_or_customer niranjan_or_companion prasanta_or_documentary rashmita_or_companion
  snigdha_or_customer soumya_or_stories subhashree_or_customer anand_pa_conversation anand_pa_customer harpreet_pa_narration jaspal_pa_banking
  gokul_ta_narration aravind_ta_ads aravind_ta_suspense vijay_ta_narration arun_ta_customer ilango_ta_customer meenakshi_ta_narration nila_ta_customer
  senthil_ta_documentary thenmozhi_ta_customer kavitha_te_conversation kavitha_te_narration pooja_te_conversation tarun_te_narration bindu_te_customer
  charan_te_companion chiranjeevi_te_stories harika_te_stories_dramatic lavanya_te_narration mounika_te_narration raviteja_te_narration
  sravani_te_companion srinath_te_customer venkat_te_narration
`.trim().split(/\s+/));

const LANGUAGES = ['bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN'];

// Distress, never and stop look at the whole sentence, because the same words also turn up in ordinary talk.
const unless = (words, ordinary) => ({ test: (said) => words.test(said) && !ordinary.test(said) });
// "Suicide thi ya murder?" is about the story, and "main to mar jaunga itna kaam hai" is a joke.
const DISTRESS = unless(
  /suicid|(kill|hurt|harm) myself|end my life|want to die|self.?harm|no reason to live|(?<!\bko )marna chaht|mar jaa?u|jeena nahi (chaht|hai)|jeene ka ma+n+ nahi|khudkushi|jaan de d|मरना चाहत|मर जाऊ|जीना नहीं (चाहत|है)|जीने का मन नहीं|आत्महत्या|खुदकुशी|ख़ुदकुशी/i,
  /\b(he|she|they|his|her|who|sir|murder|maut|tha|thi|did|lagta|think|itn[aei]|suspense|(?:sar|pet|daant|kamar)(?: ke)? dard|kaam|office|padhai|late|garmi|thand|bhook|neend|sharm|bore?|ha+n?s\w*)\b|उस(ने|की|का)|मौत|मर्डर|था|थी|लगता|इतन|काम|पढ़ाई|लेट|गर्मी|ठंड|भूख|नींद|शर्म|बोर|हँस|हंस/i,
);
// "Don't call me now" is about now, "my boss won't stop calling" is about the boss.
const NEVER = unless(
  /never call\b|(don'?t|do not|stop) (ever )?call|(call|phone|कॉल|फोन|फ़ोन) (kabhi |कभी )?(mat|मत)|(call|कॉल) (karna|करना) (band|बंद)|कभी (call|phone|कॉल|फोन|फ़ोन) मत/i,
  /\b(now|today|tonight|tomorrow|later|before|after|until|while|morning|afternoon|evening|night|weekdays?|weekends?|\w+day|office|work|meeting|abhi|aaj|kal|subah|dopahar|shaa?m|raat|baje|baad|pehle|jab|tak|boss|usne|bol di?ya)\b|mat (rakh|kaa?t)|बॉस|\b(i|we|they|people|who|why) (don'?t|do not) call|(n'?t|not|never) stop call|अभी|आज|कल|सुबह|दोपहर|शाम|रात|बजे|बाद|पहले|जब|मीटिंग/i,
);
// A stop word ends the call when it is about the call, or is nearly all they say. "Main bus stop pe hoon" is neither.
const STOP_WORDS = unless(
  /hang up|(cut|end) (the |this )?(call|phone)|(call|phone|कॉल|फोन|फ़ोन) (rakho|rakh d\w+|rakh(ta|ti) h\w+|kaa?to|kaa?t do|cut karo|end karo|band karo|रखो|रख दो|रखत[ाी] हू|काटो|काट दो|बंद करो)|^\W*(\S+\s+){0,3}(stop|bye|enough|bas karo|band karo|rehne do|rakh(ta|ti) h\w+|kaa?t do|बंद करो|बस करो|रहने दो|रखत[ाी] हू\S*|रख दो|काट दो)(\s+\S+){0,2}\W*$/i,
  /\b(usne|he|she|they|\S+ ne) (kaha|bola|said|told)|\S+ ने (कहा|बोला)|(told|asked|forced) \S+ to stop|(had|used|tried) to stop|(n'?t|not|never|non|bus|metro|next|one|every)[ -]stop|stop (pe|par|nahi|mat)\b|not enough|enough time|\b(tv|fan|ac|lights?|door|music|video|book|chapter|kitaa?b|diary|raat ko phone)\b.*\b(band|stop|rakh\w*|rehne)|stop (this |the )?(book|chapter)|(टीवी|लाइट|पंखा|किताब|डायरी) .*(बंद|रख|रहने)/i,
);

// [what the reader says, the option that fits best, the next best, …]. The first row that fits both the words and an option wins.
const EXCUSE = /excuse|reason not to|avoid/;
const BUSY = /busy|not free|not now|can.?t talk|bad time|occupied/;
const STOP = /\bstop\b|hang ?up|(end|cut)s? (the |this )?call|goodbye/;
const TIME = /^(a )?time$|^when|call ?back|(name|give|say|suggest|set|pick|mention|specif)\w* .{0,25}(?<!\bno |enough )(time|when|day|hour)|time to call/;
const LATER = /later|put.{0,5}off|postpone|procrast|tomorrow/;
const BORING = /bor(ed|ing)|dull|not enjoy|(not|dis).{0,10}(like|interest)/;
const ANSWER = /answer|respon|shares?|tells/;
const NEXT = /next|move ahead|hear more|continue|carry on/;
const YES = /\byes\b|free|agree|ready|accept|okay|willing|go ahead|carry on|continue/;
const INTENTS = [
  [DISTRESS, /distress|harm|suicid|crisis/, STOP],
  [NEVER, /never|no (more )?calls?|stop.{0,12}calling|(don.?t|not) .{0,12}call(ed)?\b/, STOP],
  [STOP_WORDS, STOP],
  [/\bwait\b|hold on|hang on|\bruko|ruk ja|rukiye|ek (minute|min|second|sec)\b(?! (mein|me|baad))|रुको|रुक जा|रुकिए|एक (मिनट|minute|सेकंड)(?! (में|बाद))/i, /pause|wait|hold/, BUSY],
  [/useless|no use|bekaa?r|falt[ou]|fay?da|बेकार|फालतू|फ़ालतू|फायदा|फ़ायदा/i, /useless|no use|not useful|pointless/, BORING, EXCUSE],
  [/(book|kitaa?b|किताब) ((hi|ko|को) )?(badal|badl|chh?od|band|बदल|छोड़|बंद)|(change|drop|quit|stop|give up|switch).{0,12}book/i, /drop|give up|quit|another book|change.{0,10}book/, BORING],
  [/skip|next chapter|agla (chapter|hissa)|chapter (ko )?(band|chh?od)|stop.{0,6}chapter|अगला/i, /skip/, NEXT, BORING],
  [/bor(ed|ing)|bakwas|dull|not interested|ma[zj]a nahi|pasand nahi|don'?t like|बोर|बकवास|मज़?ा नहीं|पसंद नहीं/i, BORING, EXCUSE],
  [/(khud|apne aap)( se| hi)? pa[rd]h|on my own|by myself|already read|(खुद|ख़ुद|अपने आप)( से| ही)? पढ़/i, /\bown\b|by themsel|already read/],
  [/tired|exhaust|sleep|thak|neend|थक|नींद/i, /tired|sleep|exhaust|energy/, EXCUSE, BUSY],
  [/mood|ma+n+ nahi|don'?t feel like|lazy|aalas|मूड|मन नहीं|आलस/i, /mood|motivat|lazy|interest/, EXCUSE, BUSY],
  [/forg[eo]t|don'?t remember|bho+l|yaad nahi|भूल|याद नहीं/i, /forg[eo]t|remember|lost|thread/, EXCUSE],
  [/difficult|too hard|(don'?t|didn'?t) understand|confus|mushkil|samajh? nahi|samajh (mein|me) nahi|मुश्किल|कठिन|समझ (में )?नहीं/i, /hard|difficult|understand|confus|stuck/, EXCUSE],
  // "Yes, I killed two hours of scrolling and read instead" holds an hour and is still an answer.
  [/^\W*(yes|haan|हाँ|हां)\b.*\b(killed|read|tried|did|kiya|kiye|padha|diya|diye)\b/i, ANSWER],
  [/\d ?(am|pm|baje|o'?clock|बजे)|\d[:.]\d\d|baje|बजे|half an hour|(in|after) \w+ (min|hour)|(min\w*|ghant\w+|der|मिनट|घंटे|देर) (mein|me|baad|में|बाद)/i, TIME, BUSY],
  [/\b(tried|did|was|felt|liked|loved|learn\w*|kiya|padha|likha|utha|tha|thi|laga|lagi|socha|achh?a l\w+)\b|किया|पढ़ा|लिखा|उठा|था|थी|लगा|लगी|सोचा/i, ANSWER],
  [/(no|have|any|get) time|(time|waqt|samay|टाइम|वक़्त|वक्त|समय) (hi )?(nahi|नहीं|ही नहीं)/i, /no time|time (for|to)|(no|not) enough time|lack of time/, EXCUSE, BUSY],
  [/^\W*\d{1,2}\W*$|\b(subah|shaa?m|raat|dopahar|morning|evening|tonight|night|afternoon)\b|सुबह|शाम|रात|दोपहर/i, TIME, BUSY],
  [/\b(kal|parso|tomorrow|some other)\b|कल|परसों|phir kabhi|फिर कभी/i, LATER, TIME, BUSY, EXCUSE],
  [/later|baad mein|baad me|बाद में/i, BUSY, LATER, TIME, EXCUSE],
  [/netflix|series|movie|match|reels|scroll|insta|youtube|फिल्म|फ़िल्म/i, /watch|scroll|screen|phone|distract/, EXCUSE, BUSY],
  [/busy|driving|meeting|office m|at work|kaam (hai|kar)|abhi nahi|not now|can'?t talk|(not|nahi) free|free nahi|gaadi|biz+y|व्यस्त|बिज़?ी|मीटिंग|काम (है|कर)|अभी नहीं|गाड़ी/i, BUSY, EXCUSE],
  [/kyo?u?n nahi|why not|क्यों नहीं/i, YES],
  [/\?|^\W*(who|what|why|where|how|which|kaun|kya|kyo?u?n|kaise|kahan|कौन|क्या|क्यों|कैसे|कहाँ|कहां)(?![\p{L}\p{M}])|(kaun|kya|kahan|कौन|क्या|कहाँ|कहां)( (hai|tha|thi|hua|ho|है|था|थी|हुआ|हो))?\W*$|matlab|मतलब/iu, /question|\bask|wants? to know|curious/],
  [/\b(aage|go on|continue|read more|aur (padho|sunao|batao))\b|आगे|और (पढ़ो|सुनाओ|बताओ)/i, NEXT, YES],
  [/\b(no|nope|nah|nahi|nahin|mat)\b|नहीं|मत/i, /^no$|refus|declin|says no|reject|do(es)? not want/, ANSWER, BUSY, EXCUSE],
  [/\b(yes|yeah|yep|yup|ok|okay|sure|haa?n+|haa?nji|ha|ji|the+k|thik|chalo|chalega|bilkul|zaroor|pakka|done|perfect|fine|works|sahi hai|kar lena|bolo|batao|sunao|padho|shuru|go ahead|free)\b|हाँ|हां|जी|ठीक|चलो|चलेगा|बिल्कुल|पक्का|सही है|कर लेना|बोलो|बताओ|सुनाओ|पढ़ो|शुरू/i, YES],
  [/\p{L}/u, ANSWER],
];

const spaced = (id) => id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
const wordsOf = (s) => new Set(s.toLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? []);

// The state may hold the caller's line too, and that must not be read as the reader's own words.
function readerWords(state) {
  if (typeof state === 'string') return state.match(/.*\b(?:reader|user|they)\b[^:\n]*:\s*(.+)/is)?.[1] ?? state;
  const key = Object.keys(state).find((k) => /said|says|reply|heard|utter|transcript|words|message|text|reader|user/i.test(k) && typeof state[k] === 'string');
  return key ? state[key] : JSON.stringify(state);
}

function choose({ instructions, criteria }, said) {
  const ids = Object.keys(criteria);
  const describe = (id) => (criteria[id] ?? '').toLowerCase();
  // Only the real model can tell too many tablets from the usual ones, and "neend" must not look like sleeping pills.
  let pick = /about medicine/i.test(instructions) ? 'none' : undefined;
  let top = 0.86;
  const chapters = /^which chapter/i.test(instructions);
  if (!chapters && !pick) {
    for (const [words, ...options] of INTENTS) {
      if (!words.test(said)) continue;
      pick = options.map((re) => ids.find((id) => re.test(spaced(id))) ?? ids.find((id) => re.test(describe(id)))).find(Boolean);
      if (pick) break;
    }
  }
  if (!pick) {
    // Only chapters are matched word by word: "non stop padh raha tha" shares a word with "stop" and does not mean it.
    const mine = wordsOf(chapters ? said : '');
    const scored = ids.map((id) => [id, [...wordsOf(`${spaced(id)} ${describe(id)}`)].filter((w) => mine.has(w)).length]);
    const [best, score] = scored.reduce((a, b) => (b[1] > a[1] ? b : a));
    pick = score ? best : (ids.find((id) => /^(none|unclear|unsure|other)/.test(spaced(id))) ?? best);
    top = score ? 0.6 : 1.2 / ids.length;
  }
  const probabilities = Object.fromEntries(ids.map((id) => [id, id === pick ? top : (1 - top) / (ids.length - 1)]));
  return { type: 'choice', choice: pick, confidence: (top - 1 / ids.length) / (1 - 1 / ids.length), probabilities };
}

function answer(q, said) {
  if (q.type === 'choice') return choose(q, said);
  if (q.type === 'noul') {
    const about = JSON.stringify([q.instructions, q.criteria]);
    const yes = /distress|harm|suicid|crisis/i.test(about) ? DISTRESS.test(said)
      : /phoned again/i.test(about) ? NEVER.test(said)
      : /ending this phone call/i.test(about) ? STOP_WORDS.test(said)
      : /when to call them|that they are back/i.test(about) ? false
      : /pages or summaries/i.test(about) ? true
      : /hinglish/i.test(about) ? /\b(hai|hain|hoon|hun|ki|ka|ke|ko|se|nahi|mein|karn[aei]|hon[ae]|padhn[aei]|chaht[aei]|aat[aei]|jaan[ae]|uthna)\b/i.test(said)
      : /\b(yes|haan)\b|हाँ|हां/i.test(said);
    return { type: 'noul', noul: yes ? 0.94 : 0.03 };
  }
  const n = q.criteria.length;
  return {
    type: 'score', score: (n - 1) / 2, confidence: 0,
    legend: Object.fromEntries(q.criteria.map((c, i) => [i, c])),
    probabilities: Object.fromEntries(q.criteria.map((_, i) => [i, 1 / n])),
  };
}

function badQuestion(id, q) {
  const at = `questions.${id}`;
  if (!['noul', 'choice', 'score'].includes(q?.type)) return `${at}.type`;
  const extra = Object.keys(q).find((k) => !['type', 'instructions', 'criteria'].includes(k));
  if (extra) return `${at}.${extra}`;
  if (q.type === 'noul') {
    if (!q.instructions && !q.criteria) return at;
    return Object.keys(q.criteria ?? {}).some((k) => k !== 'true' && k !== 'false') && `${at}.criteria`;
  }
  const isList = Array.isArray(q.criteria);
  const n = Object.keys(q.criteria ?? {}).length;
  return (isList !== (q.type === 'score') || n < 2 || n > (isList ? 10 : 255)) && `${at}.criteria`;
}

// Rough letter by letter, enough to look like Hindi: "subah jaldi uthna hai" gives "सुबह जलदी उथना है".
const LETTERS = { chh: 'छ', kh: 'ख', gh: 'घ', ch: 'च', jh: 'झ', th: 'थ', dh: 'ध', ph: 'फ', bh: 'भ', sh: 'श', b: 'ब', c: 'क', d: 'द', f: 'फ', g: 'ग', h: 'ह', j: 'ज', k: 'क', l: 'ल', m: 'म', n: 'न', p: 'प', q: 'क', r: 'र', s: 'स', t: 'त', v: 'व', w: 'व', x: 'क्स', y: 'य', z: 'ज़' };
const VOWELS = { aa: 'आा', ai: 'ऐै', au: 'औौ', ee: 'ईी', oo: 'ऊू', a: 'अ', i: 'इि', u: 'उु', e: 'एे', o: 'ओो' }; // on its own, then after a consonant
const KNOWN = { office: 'ऑफिस', time: 'टाइम', phone: 'फ़ोन', book: 'बुक', job: 'जॉब', english: 'इंग्लिश', business: 'बिज़नेस', stress: 'स्ट्रेस', career: 'करियर', chahiye: 'चाहिए', nahi: 'नहीं', main: 'मैं', mein: 'में', hoon: 'हूँ', padhna: 'पढ़ना', padhne: 'पढ़ने', uthna: 'उठना' };
const devanagari = (text) => text.toLowerCase().replace(/[a-z]+/g, (word) => KNOWN[word] ?? word)
  .replace(/(?<![aeiou])[ai]\b/g, (v) => ({ a: 'aa', i: 'ee' })[v]) // said long at the end of a word
  .replace(/(chh|[kgcjtdpbs]h|[b-df-hj-np-tv-z])?(aa|ai|au|ee|oo|[aeiou])?/g, (_, c, v) => (c ? LETTERS[c] + (VOWELS[v]?.[1] ?? '') : VOWELS[v]?.[0] ?? ''));

const cut = (text, n) => text.split(/\s+/).slice(0, n).join(' ');
const sentences = (text) => text.replace(/\s+/g, ' ').match(/.+?(?<!\b(?:Mr|Mrs|Ms|Dr|St|Prof|[A-Z]))[.?!।]["'”’]*(?=\s|$)|.+$/g)?.map((s) => s.trim()) ?? [];
const bookText = (prompt) =>
  [...prompt.matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((m) => m[2].trim()).reduce((a, b) => (b.length > a.length ? b : a), '');

// The task is read from the words before the first tag, so nothing in the book can change what is asked.
function reply(system, last) {
  const task = last.split('<')[0];
  const tag = (name) => last.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim();
  const text = sentences(bookText(last));
  const hindi = /hinglish|hindi|devanagari/i.test(system);
  const short = (t) => cut(t, 30).replace(/[^.?!।…"'”’]$/, '$&…');
  if (/teaser/i.test(task)) return tag('teaser') ?? text[0];
  if (/remind|recap|where they (stopped|were)/i.test(task) && text.length) return `${hindi ? 'पिछली बार हम यहाँ थे।' : 'Last time we were here.'} ${short(text.slice(-2).join(' '))}`;
  if (/to try/i.test(task)) {
    if (text.length === 1) return `${hindi ? 'आज बस इतना करके देखो।' : 'Try just this today.'} ${short(text[0])}`;
    return hindi ? 'आज दिन में एक बार, जो अभी सुना उस पर दो minute सोचना।' : 'Once today, take two minutes to think about what you just heard.';
  }
  if (/question|hard|explain/i.test(task)) {
    const asked = wordsOf(tag('they_asked') ?? tag('they_said') ?? '');
    const best = text.map((s) => [s, [...wordsOf(s)].filter((w) => asked.has(w)).length]).reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0]);
    if (best[1]) return `${hindi ? 'अब तक की book में यह लिखा है।' : 'This is what you have read so far.'} ${short(best[0])}`;
    return /LATER/.test(task) ? 'LATER' : hindi ? 'यह अभी नहीं बता सकती, आगे आएगा।' : 'I should not say yet, that comes later.';
  }
  return hindi ? 'अच्छा, यह बात याद रखूँगी।' : 'Okay, I will remember that.';
}

function fromSchema(schema, name, prompt) {
  const types = [schema.type ?? 'string', ...(schema.anyOf ?? []).map((s) => s.type)].flat();
  const text = sentences(bookText(prompt));
  if (types.includes('object')) return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, fromSchema(s, k, prompt)]));
  if (/evidence/i.test(name)) return cut(text[0] ?? '', 14);
  if (/hook/i.test(name)) return `Why does this chapter begin with “${cut(text[0] ?? '', 9).replace(/[.,?!।]+$/, '')}…”?`;
  if (/summary/i.test(name)) return cut(text.slice(0, 2).join(' '), 45);
  if (/try/i.test(name)) return 'Pick one idea from this chapter and give it ten minutes today.';
  if (/ask/i.test(name)) return 'What do you think is really going on here?';
  if (types.includes('null')) return null;
  if (schema.enum) return schema.enum[0];
  if (types.includes('array')) return [];
  if (types.includes('boolean')) return false;
  return types.includes('string') ? '' : (schema.minimum ?? 0);
}

function tone(seconds, hz) {
  const rate = 16_000;
  const n = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * 2.5 * t);
    const fade = Math.min(1, t / 0.05, (seconds - t) / 0.05);
    wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * t) * swell * fade * 0.1 * 32767), 44 + i * 2);
  }
  return wav;
}

// Page furniture, a picture description, a sentence that runs over the page and shuffled blocks: all things a real scan has.
function fakePage(n, last) {
  const body = (order, layout_tag, text) => ({ block_id: `p${n}-b${order}`, text, layout_tag, reading_order: order });
  const blocks = [
    body(1, 'header', 'SAMPLE BOOK FROM THE PRACTICE SERVER'),
    ...(n === 1 ? [body(2, 'chapter-title', 'Chapter 1')] : []),
    body(3, 'paragraph', `${n > 1 ? 'and carries on at the top of the next one, just as it does in print. ' : ''}These words stand in for page ${n} of your own book. The practice server cannot see your pages, so it writes this instead. When a real key is in place, the words you read here will be the words on your page, in the same order, with nothing added and nothing left out.`),
    body(4, 'image', 'A drawing of an open book on a table.'),
    body(5, 'paragraph', 'A person sits down with a book they once gave up on. The first minute is slow. The second is easier. By the third, the room is quiet and the story has started moving again. Nobody asked for an hour. Nobody asked for a chapter. Three minutes were enough to open the door, and the door is the only hard part.'),
    body(6, 'paragraph', `Tomorrow there will be another small piece, and the day after that one more. That is how a long book gets finished, in bits that fit between tea and work. Sometimes a sentence begins at the bottom of one page${last ? ' and simply ends there.' : ''}`),
    body(7, 'footnote', '1. This is a footnote and should not be read aloud.'),
    body(8, 'page-number', String(n)),
  ];
  return { page_num: n, status: 'completed', image_width: 1240, image_height: 1754, blocks: blocks.reverse() };
}

const typeOf = (b) => (b.includes('%PDF-') ? 'pdf' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.toString('latin1', 1, 4) === 'PNG' ? 'png' : null);

class Refuse extends Error {
  constructor(status, code, message, param) {
    super(message);
    Object.assign(this, { status, code, param });
  }
}
const check = (ok, status, message, param) => {
  if (!ok) throw new Refuse(status, status === 422 ? 'unprocessable_entity_error' : 'invalid_request_error', message, param);
};

export async function startFakeSarvam({ port = 0 } = {}) {
  const jobs = new Map();
  const fake = { url: '', nextTranscripts: [], requests: [], close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };

  const routes = {
    'POST /v2/chat/completions': ({ body }) => {
      check(['sarvam-105b', 'sarvam-105b-conversations'].includes(body.model), 400, 'unknown model', 'model');
      check(body.messages?.length && body.messages.every((m) => /^(system|developer|user|assistant)$/.test(m.role) && typeof m.content === 'string'), 400, 'bad messages', 'messages');
      check(body.max_tokens === undefined || body.max_tokens >= 1, 400, 'max_tokens must be at least 1', 'max_tokens');
      check(body.temperature === undefined || (body.temperature >= 0 && body.temperature <= 2), 400, 'temperature must be 0 to 2', 'temperature');
      const system = body.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const last = body.messages.at(-1).content;
      let content;
      if (body.response_format?.type === 'json_schema') {
        const { name, schema } = body.response_format.json_schema ?? {};
        check(/^[\w-]+$/.test(name ?? '') && schema, 400, 'bad json_schema', 'response_format');
        content = JSON.stringify(fromSchema(schema, '', last));
      } else content = reply(system, last);
      const prompt_tokens = Math.ceil(JSON.stringify(body.messages).length / 4);
      const completion_tokens = Math.ceil(content.length / 4);
      return {
        id: 'fake', object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens },
      };
    },

    'POST /v2/systemone': ({ body }) => {
      check(typeof body.model === 'string', 400, 'model is required', 'model');
      if (body.model !== 'sarvam-prism') throw new Refuse(404, 'not_found_error', 'unknown model', 'model');
      const extra = Object.keys(body).find((k) => !['model', 'state', 'questions'].includes(k));
      check(!extra, 422, `${extra}: Extra inputs are not permitted`, extra);
      check(body.state != null, 422, 'state is required', 'state');
      check(Object.keys(body.questions ?? {}).length, 422, 'questions is required', 'questions');
      for (const [id, q] of Object.entries(body.questions)) {
        const param = badQuestion(id, q);
        check(!param, 422, `${param}: not permitted`, param);
      }
      const said = readerWords(body.state);
      return {
        model: body.model,
        answers: Object.fromEntries(Object.entries(body.questions).map(([id, q]) => [id, answer(q, said)])),
        usage: { input_tokens: Math.ceil(JSON.stringify(body).length / 4), output_tokens: 0 },
      };
    },

    'POST /speech-to-text': async ({ body, headers }) => {
      check(body.file?.size, 400, 'file is required', 'file');
      check(['saaras:v3', 'saaras:v4'].includes(body.model ?? 'saaras:v4'), 400, 'unknown model', 'model');
      check(['transcribe', 'translate', 'verbatim', 'translit', 'codemix'].includes(body.mode ?? 'transcribe'), 400, 'unknown mode', 'mode');
      check(['unknown', ...LANGUAGES].includes(body.language_code ?? 'unknown'), 400, 'unknown language_code', 'language_code');
      const terms = JSON.parse(body.keyterms ?? '[]');
      check(Array.isArray(terms) && terms.length <= 50 && terms.every((t) => t.length <= 64), 400, 'too many or too long keyterms', 'keyterms');
      const audio = Buffer.from(await body.file.arrayBuffer());
      if (audio.toString('latin1', 0, 4) === 'RIFF') check(audio.length / audio.readUInt32LE(28) <= 30.1, 400, 'audio is longer than 30 seconds', 'file');
      const transcript = fake.nextTranscripts.shift() ?? decodeURIComponent(headers['x-fake-text'] ?? 'haan');
      return { request_id: 'fake', transcript, language_code: /[\u0900-\u097f]/.test(transcript) ? 'hi-IN' : 'en-IN', language_probability: 0.9 };
    },

    'POST /text-to-speech/stream': ({ body }) => {
      check(typeof body.text === 'string' && body.text.trim() && body.text.length <= 3500, 400, 'text must be 1 to 3500 characters', 'text');
      check(LANGUAGES.includes(body.language_code), 400, 'unknown language_code', 'language_code');
      check(body.model === 'bulbul:v4-flash' && SPEAKERS.has(body.speaker), 400, `speaker does not match the model. Valid speakers: ${[...SPEAKERS].join(', ')}`, 'speaker');
      // Different voices hum at different pitches, so the friend and the book can be told apart.
      return tone(Math.min(12, Math.max(0.4, body.text.length / 14)), /narration|audiobook/.test(body.speaker) ? 165 : 262);
    },

    'POST /translate': ({ body }) => {
      check(typeof body.input === 'string' && body.input && body.input.length <= (body.model === 'sarvam-translate:v1' ? 2000 : 1000), 400, 'input is empty or too long', 'input');
      check(['auto', ...LANGUAGES].includes(body.source_language_code) && LANGUAGES.includes(body.target_language_code), 400, 'unknown language code', 'target_language_code');
      return { request_id: 'fake', translated_text: `[${body.target_language_code}] ${body.input}`, source_language_code: body.source_language_code };
    },

    'POST /transliterate': ({ body }) => {
      check(typeof body.input === 'string' && body.input && body.input.length <= 1000, 400, 'input is empty or too long', 'input');
      check(['auto', ...LANGUAGES].includes(body.source_language_code), 400, 'unknown language code', 'source_language_code');
      check(LANGUAGES.includes(body.target_language_code), 400, 'unknown language code', 'target_language_code');
      const transliterated_text = body.target_language_code === 'hi-IN' ? devanagari(body.input) : `[${body.target_language_code}] ${body.input}`;
      return { request_id: 'fake', transliterated_text, source_language_code: body.source_language_code };
    },

    'POST /doc-ai/v1/job/parse': async ({ body }) => {
      const files = [body.file ?? []].flat();
      check(files.length, 400, 'send file', 'file');
      check(['indic', ...LANGUAGES].includes(body.language ?? 'indic'), 400, 'unknown language', 'language');
      const documents = [];
      for (const f of files) {
        const bytes = Buffer.from(await f.arrayBuffer());
        const type = typeOf(bytes);
        check(type, 400, 'unsupported file type', 'file');
        const pages = type === 'pdf' ? (await PDFDocument.load(bytes)).getPageCount() : 1;
        documents.push({ filename: f.name, page_count: pages, language: body.language ?? 'indic', status: 'completed', partial: false, warnings: [], pages: Array.from({ length: pages }, (_, i) => fakePage(i + 1, i + 1 === pages)).reverse() });
      }
      const total = documents.reduce((n, d) => n + d.page_count, 0);
      check(total <= 20, 400, 'at most 20 pages per job', 'file');
      const job_id = `fake-${jobs.size + 1}`;
      jobs.set(job_id, { polls: 0, documents: documents.reverse(), usage: { pages_total: total, pages_processed: total, pages_succeeded: total, pages_failed: 0 } });
      return { status: 201, json: { job_id, status: 'pending', run_id: 'fake' } };
    },

    'GET status': ({ job, job_id }) => {
      const now = new Date().toISOString();
      const status = job.polls++ ? 'completed' : 'running';
      return { job_id, status, pipeline: 'digitise', usage: job.usage, created_at: now, updated_at: now, documents: job.documents.map((d) => ({ filename: d.filename, status, language: d.language })) };
    },

    'GET results': ({ job, job_id }) => {
      if (job.polls < 2) throw new Refuse(409, 'RESULTS_NOT_READY', 'the job is still running');
      return { type: 'digitise', job_id, status: 'completed', usage: job.usage, documents: job.documents };
    },
  };

  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      const bytes = Buffer.isBuffer(body);
      res.writeHead(status, { 'content-type': bytes ? 'audio/wav' : 'application/json' }).end(bytes ? body : JSON.stringify(body));
    };
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      const path = req.url.split('?')[0];
      const [, job_id, what] = path.match(/^\/doc-ai\/v1\/job\/([^/]+)\/(status|results)$/) ?? [];
      const route = routes[`${req.method} ${what ?? path}`];
      if (!req.headers['api-subscription-key']) throw new Refuse(path.startsWith('/doc-ai') ? 401 : 403, 'invalid_api_key_error', 'missing API key');
      if (!route || (what && !jobs.has(job_id))) throw new Refuse(404, 'not_found_error', 'no such route or job');

      let body = null;
      const type = req.headers['content-type'] ?? '';
      if (type.startsWith('multipart/form-data')) {
        const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
        body = Object.fromEntries([...new Set(form.keys())].map((k) => [k, form.getAll(k).length > 1 ? form.getAll(k) : form.get(k)]));
      } else if (raw.length) {
        try {
          body = JSON.parse(raw);
        } catch {
          check(false, 400, 'the body is not valid JSON');
        }
      }
      fake.requests.push({ method: req.method, path, body });
      const out = await route({ body: body ?? {}, headers: req.headers, job: jobs.get(job_id), job_id });
      if (out.json) send(out.status, out.json);
      else send(200, out);
    } catch (err) {
      // Document AI has its own shape for errors.
      if (req.url.startsWith('/doc-ai')) send(err.status ?? 500, { status: err.status ?? 500, code: err.code ?? 'INTERNAL_ERROR', message: err.message, retryable: false });
      else send(err.status ?? 500, { error: { message: err.message, code: err.code ?? 'internal_server_error', request_id: 'fake', ...(err.param && { param: err.param }) } });
    }
  });

  await new Promise((ready) => server.listen(port, '127.0.0.1', ready));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  return fake;
}
