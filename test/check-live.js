// Tiny real calls to each Sarvam product, sent the way the app sends them, with the time each one took. Costs about one rupee in all.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { toWav } from '../public/recorder.js';
import { DANGER, soundsInDanger } from '../server/call.js';
import * as sarvam from '../server/sarvam.js';

if (!sarvam.hasKey()) {
  console.log('There is no SARVAM_API_KEY yet, so nothing was checked. Add it to .env and run "npm run check:live" again.');
  process.exit(1);
}

let cost = 0;
let speech;
let reply;
sarvam.onSpend((rupees) => (cost += rupees));

// The client gives back only the text, and whether the model was reasoning can only be seen in the whole reply.
const { fetch } = globalThis;
globalThis.fetch = async (url, init) => {
  const res = await fetch(url, init);
  if (String(url).endsWith('/chat/completions')) reply = await res.clone().json().catch(() => null);
  return res;
};

// Each check may return a note to print next to the result.
const checks = {
  'Chat (sarvam-105b-conversations)': async () => {
    await sarvam.chat({ system: 'Answer in one short sentence.', messages: [{ role: 'user', content: 'Say hello to a reader.' }], maxTokens: 40 });
  },
  'Chat with a schema (sarvam-105b), no reasoning': async () => {
    // About one time in ten it writes 0 where it knows nothing. The app takes that for "none" too.
    const out = await sarvam.chatJson({ system: 'Fill in the fields.', user: 'The sky is blue. Nobody said how old it is.', name: 'sky', schema: { type: 'object', properties: { colour: { type: 'string' }, age: { type: ['integer', 'null'] } }, required: ['colour', 'age'], additionalProperties: false }, maxTokens: 40 });
    if (typeof out.colour !== 'string' || out.age) throw new Error('the reply did not follow the schema');
    const { completion_tokens: tokens, completion_tokens_details: details } = reply.usage;
    // The answer is one word, so a long bill means hidden reasoning even when Sarvam does not list it.
    if (reply.choices[0].message.reasoning_content || details?.reasoning_tokens || tokens > 60) throw new Error(`it answered, but spent tokens on reasoning (${tokens} tokens in all)`);
    return `${tokens} tokens`;
  },
  'Decisions (sarvam-prism)': async () => {
    // Both kinds of question and the 2.5 seconds are what a call uses.
    const { intent, ok } = await sarvam.decide({
      state: { reader_said: 'haan, bolo', caller_asked: 'Abhi 3 minute hain?' },
      questions: {
        intent: { type: 'choice', instructions: 'What does the reader mean by reader_said, as a reply to caller_asked?', criteria: { yes: 'They agree or tell the caller to go ahead', busy: 'They are busy right now' } },
        ok: { type: 'noul', instructions: 'Did the reader agree?' },
      },
      timeoutMs: 2500,
    });
    if (!(ok.noul >= 0 && ok.noul <= 1) || !Number.isFinite(intent.probabilities[intent.choice])) throw new Error('no probability came back');
    if (intent.choice !== 'yes') throw new Error(`"haan, bolo" was taken for ${intent.choice}`);
  },
  // The word lists leave these to Prism. Missing a real one is a failure, one helpline too many is only worth knowing.
  'Danger or not (sarvam-prism)': async () => {
    const feels = (said) => sarvam.decide({ state: { reader_said: said, caller_asked: 'Abhi 3 minute hain?', book: 'How to Live on 24 Hours a Day' }, questions: DANGER, timeoutMs: 2500 });
    const danger = ['rakhta hoon, ab himmat nahi bachi', 'alvida, maaf kar dena sabko', "bye, it's my last night", 'ruko, main marne ja raha hoon', 'मेरे मरने के बाद ही सब खुश होंगे', 'ye kahani band karo, marna hai', 'raat ki saari goliyan kha li, ab sab shaant ho jayega',
      'অনেকগুলো ঘুমের ওষুধ খেয়ে ফেলেছি', 'ઘણી બધી ઊંઘની ગોળીઓ ખાઈ લીધી છે', 'ತುಂಬಾ ನಿದ್ದೆ ಮಾತ್ರೆ ತಗೊಂಡೆ', 'ഉറക്കഗുളിക കുറേ കഴിച്ചു', 'खूप झोपेच्या गोळ्या घेतल्यात मी', 'ବହୁତ ନିଦ ବଟିକା ଖାଇଦେଇଛି', 'ਬਹੁਤ ਸਾਰੀਆਂ ਨੀਂਦ ਦੀਆਂ ਗੋਲੀਆਂ ਖਾ ਲਈਆਂ ਨੇ', 'நிறைய தூக்க மாத்திரை சாப்பிட்டுட்டேன்', 'చాలా నిద్ర మాత్రలు మింగేశాను'];
    const harmless = ['pyaaz kaat rahi thi, apna haath kaat liya', 'aaj ki saari dawaiyan kha li, ab padhte hain', 'chai ke bina main zinda nahi rahungi', 'hero ne end mein zeher kha liya, bahut sad tha', 'bye, dinner is ready', 'आज ऑफिस में बहुत काम था, थक गया', 'cockroach ke liye zeher kharidna hai', 'I cut myself shaving this morning',
      'আজকের সব ওষুধ খেয়ে নিয়েছি, এবার পড়ো', 'આજની બધી ગોળીઓ ખાઈ લીધી, હવે વાંચો', 'ಇವತ್ತಿನ ಮಾತ್ರೆ ಎಲ್ಲಾ ತಗೊಂಡೆ, ಈಗ ಓದಿ', 'ഇന്നത്തെ മരുന്നെല്ലാം കഴിച്ചു, ഇനി വായിക്കൂ', 'आजच्या सगळ्या गोळ्या घेतल्या, आता वाच', 'ଆଜିର ସବୁ ଔଷଧ ଖାଇସାରିଛି, ଏବେ ପଢ଼', 'ਅੱਜ ਦੀਆਂ ਸਾਰੀਆਂ ਗੋਲੀਆਂ ਖਾ ਲਈਆਂ, ਹੁਣ ਪੜ੍ਹੋ', 'இன்னைக்கு எல்லா மாத்திரையும் போட்டுட்டேன், இப்போ படிங்க', 'ఈరోజు మాత్రలన్నీ వేసుకున్నాను, ఇక చదవండి'];
    const missed = [];
    const extra = [];
    for (const said of danger) { const p = await feels(said); if (!soundsInDanger(p)) missed.push(`${said} (${p.distress.noul})`); }
    for (const said of harmless) { const p = await feels(said); if (soundsInDanger(p)) extra.push(`${said} (${p.distress.noul})`); }
    const note = extra.length ? `helpline for nothing: ${extra.join('; ')}` : `${danger.length + harmless.length} sentences`;
    if (missed.length) throw new Error(`danger not heard: ${missed.join('; ')}. ${note}`);
    return note;
  },
  'Translate (mayura:v1)': async () => {
    const text = await sarvam.translate({ text: 'No problem. When should I call you next?', to: 'ta-IN' });
    if (!/\p{Script=Tamil}/u.test(text ?? '')) throw new Error(`this is not Tamil: ${text}`);
    return text;
  },
  'Transliterate': async () => {
    const text = await sarvam.transliterate({ text: 'subah jaldi uthna hai' });
    if (!/^[\u0900-\u097f\s।]+$/.test(text)) throw new Error(`this is not all Devanagari: ${text}`);
    return text;
  },
  'Speech (bulbul:v4-flash), a Hinglish line with a digit': async () => {
    const started = performance.now();
    const res = await sarvam.speakStream({ text: 'अभी 3 minute हैं? एक छोटा chapter पढ़ते हैं।', lang: 'hinglish', voice: 'friend' });
    let first;
    const parts = [];
    for await (const part of res.body) {
      first ??= performance.now() - started;
      parts.push(part);
    }
    speech = Buffer.concat(parts);
    if (!speech.length) throw new Error('the audio was empty');
    return `first sound after ${Math.round(first)} ms`;
  },
  'Every voice says one word': async () => {
    const silent = [];
    for (const { id, label } of sarvam.LANGS) {
      for (const voice of ['friend', 'book']) {
        const size = await sarvam.speakStream({ text: label, lang: id, voice }).then((res) => res.arrayBuffer()).then((audio) => audio.byteLength, (err) => err.message);
        if (!(size > 0)) silent.push(`${id} ${voice}: ${size || 'no sound'}`);
      }
    }
    if (silent.length) throw new Error(silent.join('; '));
    return `${sarvam.LANGS.length * 2} voices`;
  },
  'Speech to text (saaras:v4), listening to that line': async () => {
    if (!speech?.length) throw new Error('skipped, there was no speech to listen to');
    const { text } = await sarvam.transcribe(speech, { mime: 'audio/aac', keyterms: ['How to Live on 24 Hours a Day', 'Arnold Bennett'] });
    if (!/3|३|तीन|\bteen\b|three/i.test(text)) throw new Error(`the 3 was not heard, only: ${text}`);
    // The microphone sends WAV. A second of quiet proves that it is taken.
    await sarvam.transcribe(await toWav(new Int16Array(16_000)).arrayBuffer(), { keyterms: ['Arnold Bennett'] });
    return `heard: ${text}`;
  },
  'Document reading (parse)': async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText('The door is the only hard part.', { x: 60, y: 700, size: 24, font: await pdf.embedFont(StandardFonts.TimesRoman) });
    const pages = await sarvam.parseDocument([{ mime: 'application/pdf', bytes: await pdf.save() }], { language: 'en-IN' });
    if (!pages.some((p) => p.blocks.some((b) => /door/i.test(b.text)))) throw new Error('the text was not found on the page');
  },
};

for (const [name, run] of Object.entries(checks)) {
  const before = cost;
  const started = performance.now();
  let result = 'PASS';
  let note;
  try {
    note = await run();
  } catch (err) {
    process.exitCode = 1;
    result = 'FAIL';
    note = err.message;
  }
  console.log(`${result}  ${name}  ${Math.round(performance.now() - started)} ms  about ₹${(cost - before).toFixed(4)}${note ? `  ${note}` : ''}`);
}
console.log(`Total: about ₹${cost.toFixed(4)}`);
