// Hindi words are in Devanagari and English words in Latin letters, because Bulbul speaks best that way.
// The caller is a woman. Nothing here shows whether the reader is a man or a woman.
export const LINES = {
  plain: { hinglish: ['{text}'], 'hi-IN': ['{text}'], 'en-IN': ['{text}'] },

  greet_session: {
    hinglish: [
      'Hi! मैं रिया, अधूरी से बोल रही हूँ। तुम्हारी book, {title}, wait कर रही है। 3 minute हैं?',
      'Hello, मैं रिया! अधूरी से call कर रही हूँ — सोचा {title} को थोड़ा आगे बढ़ाएँ। अभी 3 minute free हो?',
      'अरे सुनो, रिया बोल रही हूँ अधूरी से। {title} तुम्हारे बारे में पूछ रही थी। 3 minute हैं?',
    ],
    'hi-IN': [
      'नमस्ते! मैं रिया, अधूरी से बोल रही हूँ। तुम्हारी किताब, {title}, इंतज़ार कर रही है। तीन मिनट हैं?',
      'हैलो, मैं रिया, अधूरी से! सोचा {title} को थोड़ा आगे बढ़ाएँ। अभी तीन मिनट मिलेंगे?',
      'अरे सुनो, रिया बोल रही हूँ अधूरी से। {title} तुम्हारे बारे में पूछ रही थी। तीन मिनट हैं?',
    ],
    'en-IN': [
      "Hi! It's Riya from Adhoori. Your book, {title}, is waiting for you. Free for 3 minutes?",
      'Hello, Riya from Adhoori here! I thought we could take {title} a little further. Got 3 minutes?',
      "Hey, it's Riya from Adhoori. {title} has been asking about you. Do you have 3 minutes?",
    ],
  },
  greet_reminder: {
    hinglish: [
      'फिर से मैं, रिया, अधूरी से! पहले बात नहीं हो पाई। {title} के लिए अब 3 minute हैं?',
      'Hello, रिया again, अधूरी से! बस एक बार और पूछ रही हूँ। {title} के लिए अभी 3 minute हैं?',
    ],
    'hi-IN': [
      'फिर से मैं, रिया, अधूरी से! पहले बात नहीं हो पाई। {title} के लिए अब तीन मिनट हैं?',
      'हैलो, रिया फिर से, अधूरी से! बस एक बार और पूछ रही हूँ। {title} के लिए अभी तीन मिनट हैं?',
    ],
    'en-IN': [
      "It's Riya from Adhoori again! We missed each other earlier. Do you have 3 minutes for {title} now?",
      "Hello, Riya from Adhoori once more. Just one last try for today. Free for 3 minutes of {title}?",
    ],
  },
  greet_promise: {
    hinglish: [
      'Hi, रिया बोल रही हूँ अधूरी से। तुमने इसी time call करने को बोला था, तो मैं आ गई। {title} के लिए 3 minute हैं?',
      'देखो, time पर आ गई रिया, अधूरी से! तुमने ही कहा था अभी call करना। {title} के 3 minute हो जाएँ?',
    ],
    'hi-IN': [
      'नमस्ते, रिया बोल रही हूँ अधूरी से। तुमने इसी समय फ़ोन करने को कहा था, तो मैं आ गई। {title} के लिए तीन मिनट हैं?',
      'देखो, समय पर आ गई रिया, अधूरी से! तुमने ही कहा था अभी फ़ोन करना। {title} के तीन मिनट हो जाएँ?',
    ],
    'en-IN': [
      "Hi, it's Riya from Adhoori. You asked me to call at this time, so here I am. Free for 3 minutes of {title}?",
      'Right on time, Riya from Adhoori here! You asked me to call now. Shall we do 3 minutes of {title}?',
    ],
  },
  greet_now: {
    hinglish: [
      'Hi, रिया बोल रही हूँ अधूरी से! अच्छा किया जो बुला लिया। {title} के लिए 3 minute हैं?',
      'लो, आ गई मैं रिया, अधूरी से! {title} खुली रखी है। 3 minute हैं?',
    ],
    'hi-IN': [
      'हैलो, रिया बोल रही हूँ अधूरी से! अच्छा किया जो बुला लिया। {title} के लिए तीन मिनट हैं?',
      'लो, आ गई मैं रिया, अधूरी से! {title} खुली रखी है। तीन मिनट हैं?',
    ],
    'en-IN': [
      "Hi, Riya from Adhoori here! I'm glad you called. Do you have 3 minutes for {title}?",
      "Here I am, it's Riya from Adhoori! I have {title} open. Got 3 minutes?",
    ],
  },
  greet_feedback: {
    hinglish: [
      'Hi, रिया बोल रही हूँ! अभी तुमने {chapter} पढ़ा। बताओ, कैसा लगा या क्या याद रह गया?',
      'वाह, {chapter} पूरा कर लिया! चलो इस पर बात करते हैं — सबसे interesting बात क्या लगी?',
    ],
    'hi-IN': [
      'हैलो, रिया बोल रही हूँ! अभी तुमने {chapter} पढ़ा। बताओ, कैसा लगा या कौन सी बात याद रही?',
      'वाह, {chapter} पूरा हो गया! चलो इस पर बात करते हैं — सबसे दिलचस्प क्या लगा?',
    ],
    'en-IN': [
      "Hey, it's Riya! You just finished reading {chapter}. What stood out to you or felt surprising?",
      "Nice, you just read {chapter}! Let's unpack it together — what part stayed with you?",
    ],
  },
  greet_reading: {
    hinglish: [
      'Hi, रिया हूँ! तुम अभी {chapter} पर हो। कोई line समझ नहीं आई या साथ में आगे पढ़ें?',
      'मैं रिया, {chapter} खुला देख रही हूँ। बताओ, किस हिस्से पर बात करनी है?',
    ],
    'hi-IN': [
      'हैलो, रिया हूँ! तुम अभी {chapter} पर हो। कोई बात समझनी है या साथ में आगे पढ़ें?',
      'मैं रिया, {chapter} खुला हुआ है। बताओ, किस हिस्से पर बात करनी है?',
    ],
    'en-IN': [
      "Hey, Riya here! I see you have {chapter} open. Want me to explain a part or read it aloud?",
      "It's Riya! We're right inside {chapter}. What part should we look at together?",
    ],
  },
  greet_callback: {
    hinglish: [
      'Hi, रिया बोल रही हूँ! अच्छा किया जो वापस call किया। {title} में जहाँ रुके थे, वहीं से शुरू करें?',
      'थैंक्यू वापस call करने के लिए, मैं रिया! चलो {title} को आगे बढ़ाते हैं। तैयार हो?',
    ],
    'hi-IN': [
      'हैलो, रिया बोल रही हूँ! अच्छा किया जो वापस कॉल किया। {title} में जहाँ रुके थे, वहीं से शुरू करें?',
      'धन्यवाद वापस कॉल करने के लिए, मैं रिया! चलो {title} को आगे बढ़ाते हैं। तैयार हो?',
    ],
    'en-IN': [
      "Hey, thanks for calling Riya back! Ready to jump back into {title} right where we left off?",
      "So glad you called back! I saved your spot in {title}. Want to pick it up?",
    ],
  },
  greet_simple: {
    hinglish: ['Book के लिए अभी 3 minute हैं? बस हाँ या ना बोल दो।'],
    'hi-IN': ['किताब के लिए अभी तीन मिनट हैं? बस हाँ या ना बोल दो।'],
    'en-IN': ['Do you have 3 minutes for the book now? Just say yes or no.'],
  },
  already_finished: {
    hinglish: ['Hi, रिया बोल रही हूँ अधूरी से। {title} तो पूरी हो चुकी है! App में अगली book चुन लो, फिर मिलते हैं। Bye!'],
    'hi-IN': ['नमस्ते, रिया बोल रही हूँ अधूरी से। {title} तो पूरी हो चुकी है! ऐप में अगली किताब चुन लो, फिर मिलते हैं। बाय!'],
    'en-IN': ["Hi, it's Riya from Adhoori. You have already finished {title}! Pick your next book in the app and we'll talk. Bye!"],
  },

  // Only the pages they gave us are over, not the book.
  already_pages: {
    hinglish: ['Hi, रिया बोल रही हूँ अधूरी से। {title} के जितने pages मेरे पास थे, सब हो गए! App में {pages} डाल दो, फिर मिलते हैं। Bye!'],
    'hi-IN': ['नमस्ते, रिया बोल रही हूँ अधूरी से। {title} के जितने पन्ने मेरे पास थे, सब हो गए! ऐप में {pages} डाल दो, फिर मिलते हैं। बाय!'],
    'en-IN': ["Hi, it's Riya from Adhoori. We've read all the pages I have of {title}! Add {pages} in the app and we'll talk. Bye!"],
  },

  who: {
    hinglish: ['मैं रिया, अधूरी से तुम्हारी AI reading friend। जो book बीच में रुक गई, उसे साथ में आगे बढ़ाते हैं।'],
    'hi-IN': ['मैं रिया, अधूरी से तुम्हारी AI दोस्त। जो किताब बीच में रुक गई, उसे साथ में आगे बढ़ाते हैं।'],
    'en-IN': ["I'm Riya from Adhoori, your AI reading friend. I help you finish the books you love."],
  },

  start_reason: {
    hinglish: ['अभी तो पहला पन्ना है। ये book उठाने की तुम्हारी वजह थी: {reason}।'],
    'hi-IN': ['अभी तो पहला पन्ना है। ये किताब उठाने की तुम्हारी वजह थी: {reason}।'],
    'en-IN': ["We're right at the first page. You told me why you picked this one up: {reason}."],
  },
  start_plain: {
    hinglish: ['अभी तो पहला पन्ना है, तो कुछ भूलने की tension नहीं।'],
    'hi-IN': ['अभी तो पहला पन्ना है, तो कुछ भूलने की चिंता नहीं।'],
    'en-IN': ["We're right at the first page, so there's nothing to forget."],
  },
  recap_mid: {
    hinglish: ['पिछली बार हम यहाँ रुके थे: {chapter}। आखिरी बात ये थी। {line}'],
    'hi-IN': ['पिछली बार हम यहाँ रुके थे: {chapter}। आखिरी बात ये थी। {line}'],
    'en-IN': ['Last time we stopped inside {chapter}. The last thing we read was this. {line}'],
  },
  recap_done: {
    hinglish: ['इससे पहले वाला chapter था {chapter}। {line}'],
    'hi-IN': ['इससे पहले वाला अध्याय था {chapter}। {line}'],
    'en-IN': ['The chapter before this one was {chapter}. {line}'],
  },

  q_tried: {
    hinglish: ['पिछले chapter में try करने वाली चीज़ ये थी: {try} बताओ, try हुआ?', 'पिछले chapter से एक छोटी सी चीज़ करनी थी: {try} करके देखा क्या?'],
    'hi-IN': ['पिछले अध्याय में करके देखने वाली चीज़ ये थी: {try} बताओ, हो पाया?', 'पिछले अध्याय से एक छोटी सी चीज़ करनी थी: {try} करके देखा क्या?'],
    'en-IN': ['The thing to try from the last chapter was this: {try} Did you try it?', 'The last chapter left you one small thing to do: {try} Did it happen?'],
  },
  tried_simple: {
    hinglish: ['वो try करने वाली चीज़ हुई या नहीं? जो भी है, चलेगा।'],
    'hi-IN': ['वो करके देखने वाली चीज़ हुई या नहीं? जो भी है, चलेगा।'],
    'en-IN': ['Did you get to try that small thing, yes or no? Either is fine.'],
  },
  q_stayed: {
    hinglish: ['अब तक की book में से तुम्हें क्या याद रह गया?', 'एक बात बताओ, अब तक का कौन सा हिस्सा दिमाग में अटका है?', 'अब तक जो पढ़ा, उसमें से मन में क्या रह गया?'],
    'hi-IN': ['अब तक की किताब में से तुम्हें क्या याद रह गया?', 'एक बात बताओ, अब तक का कौन सा हिस्सा मन में अटका है?', 'अब तक जो पढ़ा, उसमें से दिमाग में क्या रह गया?'],
    'en-IN': ['What has stayed with you from the book till now?', 'Tell me one thing: which part is still stuck in your head?', "From what you've read, what do you still think about?"],
  },
  stayed_simple: {
    hinglish: ['कोई एक नाम, एक बात, कुछ भी जो याद हो?'],
    'hi-IN': ['कोई एक नाम, एक बात, कुछ भी जो याद हो?'],
    'en-IN': ['One name, one moment, anything at all that you remember?'],
  },
  // The answer may have been "no, papa was in hospital", so nothing here sounds pleased.
  react: {
    hinglish: ['अच्छा, समझ गई।', 'ठीक है, याद रखूँगी।', 'हम्म, अच्छा किया जो बता दिया।'],
    'hi-IN': ['अच्छा, समझ गई।', 'ठीक है, याद रखूँगी।', 'हम्म, अच्छा किया जो बता दिया।'],
    'en-IN': ['Okay, I understand.', "All right, I'll remember that.", 'Hmm, thank you for telling me.'],
  },
  moving_on: {
    hinglish: ['कोई बात नहीं।', 'चलो, कोई tension नहीं।'],
    'hi-IN': ['कोई बात नहीं।', 'चलो, कोई चिंता नहीं।'],
    'en-IN': ['No problem at all.', "That's all right."],
  },
  offer: {
    hinglish: ['अगले 3 minute पढ़ के सुनाऊँ?', 'तो मैं अगले 3 minute पढ़ूँ, तुम बस सुनो?', 'चलो, अगला हिस्सा सुनाऊँ? बस 3 minute।'],
    'hi-IN': ['अगले तीन मिनट पढ़ के सुनाऊँ?', 'तो मैं अगले तीन मिनट पढ़ूँ, तुम बस सुनो?', 'चलो, अगला हिस्सा सुनाऊँ? बस तीन मिनट।'],
    'en-IN': ['Shall I read you the next 3 minutes?', 'So, shall I read the next 3 minutes while you just listen?', 'Can I read you the next bit? Just 3 minutes.'],
  },
  offer_simple: {
    hinglish: ['पढ़ना शुरू करूँ? हाँ या ना बोल दो।'],
    'hi-IN': ['पढ़ना शुरू करूँ? हाँ या ना बोल दो।'],
    'en-IN': ['Shall I start reading? Just say yes or no.'],
  },

  read_start: {
    hinglish: ['ठीक है, सुनो।', 'चलो, शुरू करती हूँ।', 'बढ़िया। आराम से सुनो।'],
    'hi-IN': ['ठीक है, सुनो।', 'चलो, शुरू करती हूँ।', 'बढ़िया। आराम से सुनो।'],
    'en-IN': ['All right, listen.', 'Okay, here we go.', 'Lovely. Sit back and listen.'],
  },
  read_again: {
    hinglish: ['चलो, वहीं से।', 'हाँ तो, वहीं से सुनो।'],
    'hi-IN': ['चलो, वहीं से।', 'हाँ तो, वहीं से सुनो।'],
    'en-IN': ['Okay, back to where we were.', "Right, let's pick it up from there."],
  },
  read_next: {
    hinglish: ['ठीक है, आगे।', 'चलो, आगे बढ़ते हैं।'],
    'hi-IN': ['ठीक है, आगे।', 'चलो, आगे बढ़ते हैं।'],
    'en-IN': ['Okay, moving ahead.', 'Sure, next part.'],
  },
  pause: {
    hinglish: ['ठीक है, रुकी हूँ। आ जाओ तो बोल देना।', 'आराम से। मैं line पर हूँ, लौट के बस हाँ बोल देना।'],
    'hi-IN': ['ठीक है, रुकी हूँ। आ जाओ तो बोल देना।', 'आराम से। मैं यहीं हूँ, लौट के बस हाँ बोल देना।'],
    'en-IN': ["Sure, I'll wait. Tell me when you're back.", "Take your time. I'm right here, just say yes when you're back."],
  },
  later: {
    hinglish: ['अब तक जो पढ़ा है, उसमें ये नहीं है। शायद आगे आए, तब साथ में देखेंगे।', 'इसका जवाब अभी तक के हिस्से में नहीं है। आगे पता चलेगा तो मज़ा आएगा।'],
    'hi-IN': ['अब तक जो पढ़ा है, उसमें ये नहीं है। शायद आगे आए, तब साथ में देखेंगे।', 'इसका जवाब अभी तक के हिस्से में नहीं है। आगे पता चलेगा तो मज़ा आएगा।'],
    'en-IN': ["That isn't in what we've read yet. It may come later, and we'll see it together.", "What we've read doesn't say yet. It'll be more fun to find out later."],
  },
  answer_fail: {
    hinglish: ['इसका जवाब मैं अभी ठीक से नहीं दे पा रही, और गलत बताना नहीं चाहती।'],
    'hi-IN': ['इसका जवाब मैं अभी ठीक से नहीं दे पा रही, और गलत बताना नहीं चाहती।'],
    'en-IN': ["I can't answer that properly right now, and I don't want to tell you something wrong."],
  },

  after_try: {
    hinglish: ['आज एक छोटी सी चीज़ करके देखना। {try}', 'इसमें से आज के लिए बस एक चीज़। {try}'],
    'hi-IN': ['आज एक छोटी सी चीज़ करके देखना। {try}', 'इसमें से आज के लिए बस एक चीज़। {try}'],
    'en-IN': ['Here is one small thing to try today. {try}', 'Just one thing from this for today. {try}'],
  },
  after_pick: {
    hinglish: ['आज बस इतना करना: जो अभी सुना, उसमें से एक बात चुनो और करके देखो।'],
    'hi-IN': ['आज बस इतना करना: जो अभी सुना, उसमें से एक बात चुनो और करके देखो।'],
    'en-IN': ['Just do this today: pick one idea from what you just heard, and try it.'],
  },
  ask_think: {
    hinglish: ['तो, अब तक कैसी लग रही है?', 'हाँ तो, अब तक क्या लग रहा है तुम्हें?', 'यहाँ रुकते हैं। कैसा लगा ये हिस्सा?'],
    'hi-IN': ['तो, अब तक कैसी लग रही है?', 'हाँ तो, अब तक क्या लग रहा है तुम्हें?', 'यहाँ रुकते हैं। कैसा लगा ये हिस्सा?'],
    'en-IN': ['So, what do you think so far?', 'Okay, tell me, how is it feeling till now?', "That was the bit. How did you like it?"],
  },
  ask_chapter: {
    hinglish: ['Chapter पूरा! अब ये बताओ। {ask}'],
    'hi-IN': ['अध्याय पूरा! अब ये बताओ। {ask}'],
    'en-IN': ["That's the chapter done! Now tell me. {ask}"],
  },
  ask_end: {
    hinglish: ['पूरी book में से सबसे ज़्यादा क्या याद रहेगा?'],
    'hi-IN': ['पूरी किताब में से सबसे ज़्यादा क्या याद रहेगा?'],
    'en-IN': ['Out of the whole book, what will you remember most?'],
  },
  reflect_simple: {
    hinglish: ['बस एक line में, कैसा लगा?'],
    'hi-IN': ['बस एक लाइन में, कैसा लगा?'],
    'en-IN': ['Just in one line, how was it?'],
  },
  book_done: {
    hinglish: ['और ये book पूरी हो गई! जो अधूरी थी, अब पूरी है।'],
    'hi-IN': ['और ये किताब पूरी हो गई! जो अधूरी थी, अब पूरी है।'],
    'en-IN': ["And that's the whole book! The one you had left unfinished is finished."],
  },

  pages_done: {
    hinglish: ['और इस book के जितने pages मेरे पास थे, वो सब हो गए!'],
    'hi-IN': ['और इस किताब के जितने पन्ने मेरे पास थे, वो सब हो गए!'],
    'en-IN': ["And those were all the pages I have of this book!"],
  },

  when_next: {
    hinglish: ['अगली बार कब call करूँ?', 'अगले हिस्से के लिए किस time call करूँ?', 'तो फिर कब मिलें? Time बोलो, मैं call करूँगी।'],
    'hi-IN': ['अगली बार कब फ़ोन करूँ?', 'अगले हिस्से के लिए किस समय फ़ोन करूँ?', 'तो फिर कब मिलें? समय बोलो, मैं फ़ोन करूँगी।'],
    'en-IN': ['When should I call you next?', 'What time should I call for the next bit?', "So when do we talk again? Give me a time and I'll call."],
  },
  when_busy: {
    hinglish: ['अच्छा, ठीक है। फिर कब call करूँ?', 'ठीक है, तुम आराम से। किस time call करूँ?'],
    'hi-IN': ['अच्छा, ठीक है। फिर कब फ़ोन करूँ?', 'ठीक है, तुम आराम से। किस समय फ़ोन करूँ?'],
    'en-IN': ['Okay, sure. When should I call instead?', 'Sure, take your time. What time should I call?'],
  },
  when_accept: {
    hinglish: ['ठीक है, आज रहने देते हैं। कब call करूँ?', 'कोई बात नहीं। अगली call किस time करूँ?'],
    'hi-IN': ['ठीक है, आज रहने देते हैं। कब फ़ोन करूँ?', 'कोई बात नहीं। अब किस समय फ़ोन करूँ?'],
    'en-IN': ["Okay, let's leave it for today. When should I call?", "That's all right. What time should I call next?"],
  },
  // Tomorrow: a promise with no hour is easy to break, so ask for the hour.
  when_tomorrow: {
    hinglish: ['कल कितने बजे? मैं call करूँगी।', 'कल पक्का, तो time भी पक्का कर लेते हैं। कितने बजे?'],
    'hi-IN': ['कल कितने बजे? मैं फ़ोन करूँगी।', 'कल पक्का, तो समय भी पक्का कर लेते हैं। कितने बजे?'],
    'en-IN': ["What time tomorrow? I'll call you.", "Tomorrow it is, so let's fix the time too. What time?"],
  },
  when_day: {
    hinglish: ['किस दिन, कितने बजे? मैं call करूँगी।'],
    'hi-IN': ['किस दिन, कितने बजे? मैं फ़ोन करूँगी।'],
    'en-IN': ["Which day, and what time? I'll call you."],
  },
  when_simple: {
    hinglish: ['बस एक time बोल दो, जैसे कल शाम सात बजे। कब call करूँ?'],
    'hi-IN': ['बस एक समय बोल दो, जैसे कल शाम सात बजे। कब फ़ोन करूँ?'],
    'en-IN': ['Just give me one time, like tomorrow evening at 7. When should I call?'],
  },
  when_fail: {
    hinglish: ['कोई बात नहीं, time app में चुन लेना। फिर बात करेंगे। Bye!'],
    'hi-IN': ['कोई बात नहीं, समय ऐप में चुन लेना। फिर बात करेंगे। बाय!'],
    'en-IN': ["No problem, you can pick a time in the app. We'll talk then. Bye!"],
  },
  window: {
    hinglish: ['उस time मैं call नहीं करती, सिर्फ़ सुबह सात से रात दस के बीच। {when} चलेगा?'],
    'hi-IN': ['उस समय मैं फ़ोन नहीं करती, सिर्फ़ सुबह सात से रात दस के बीच। {when} चलेगा?'],
    'en-IN': ["I don't call at that hour, only between 7 in the morning and 10 at night. Is {when} okay?"],
  },
  window_simple: {
    hinglish: ['तो {when} call करूँ? हाँ या ना।'],
    'hi-IN': ['तो {when} फ़ोन करूँ? हाँ या ना।'],
    'en-IN': ['So, shall I call {when}? Yes or no.'],
  },
  used_up: {
    hinglish: ['आज की calls तो पूरी हो गईं। {when} चलेगा?'],
    'hi-IN': ['आज जितने फ़ोन करने थे, हो गए। {when} चलेगा?'],
    'en-IN': ["I've used up today's calls. Is {when} okay?"],
  },
  promise: {
    hinglish: ['पक्का, {when} call करूँगी। Bye!', 'Done, {when} मिलते हैं। तब तक के लिए bye!', '{when}, लिख लिया। मैं नहीं भूलूँगी। Bye!'],
    'hi-IN': ['पक्का, {when} फ़ोन करूँगी। बाय!', 'ठीक है, {when} मिलते हैं। तब तक के लिए बाय!', '{when}, लिख लिया। मैं नहीं भूलूँगी। बाय!'],
    'en-IN': ["Done, I'll call you {when}. Bye!", 'Okay, talk to you {when}. Bye for now!', "I've noted it, {when}. I won't forget. Bye!"],
  },

  // Boring: open a door instead of holding them in the chapter.
  boring: {
    hinglish: ['सही है, हर chapter सबके लिए नहीं होता। Chapter skip करें, या book बदलें?', 'ठीक बात है। बस ये chapter छोड़ें, या book ही बदल लें?'],
    'hi-IN': ['सही है, हर अध्याय सबके लिए नहीं होता। ये अध्याय छोड़ें, या किताब बदलें?', 'ठीक बात है। बस ये अध्याय छोड़ें, या किताब ही बदल लें?'],
    'en-IN': ["Fair, not every chapter is for everyone. Skip this chapter, or change the book?", 'I hear you. Shall we skip just this chapter, or switch books?'],
  },
  boring_last: {
    hinglish: ['सही है। वैसे मेरे पास ये आखिरी chapter है। इसे सुन लें, या book बदलें?'],
    'hi-IN': ['ठीक बात है। वैसे मेरे पास ये आखिरी अध्याय है। इसे सुन लें, या किताब बदलें?'],
    'en-IN': ["Fair. This is the last chapter I have, though. Shall we hear it out, or change the book?"],
  },
  skip_simple: {
    hinglish: ['इनमें से एक बोल दो: chapter skip, book बदलो, या पढ़ती रहो?'],
    'hi-IN': ['इनमें से एक बोल दो: अध्याय छोड़ो, किताब बदलो, या पढ़ती रहो?'],
    'en-IN': ['Pick one: skip the chapter, change the book, or keep reading?'],
  },
  skipped: {
    hinglish: ['ठीक है, वो chapter छोड़ दिया। अब ये वाला: {chapter}।'],
    'hi-IN': ['ठीक है, वो अध्याय छोड़ दिया। अब ये वाला: {chapter}।'],
    'en-IN': ["Okay, we've skipped that one. Next up: {chapter}."],
  },
  dropped: {
    hinglish: ['ठीक है, इसे यहीं छोड़ते हैं। कोई guilt नहीं। App में नई book चुन लेना। Bye!'],
    'hi-IN': ['ठीक है, इसे यहीं छोड़ते हैं। दिल पर मत लेना। ऐप में नई किताब चुन लेना। बाय!'],
    'en-IN': ["Okay, we'll leave this one here. No guilt. Pick a new book in the app. Bye!"],
  },

  // Reads on their own: be glad, then find out where they are so the next call fits.
  own: {
    hinglish: ['अरे वाह, ये तो सबसे अच्छी बात है! अभी कौन सा chapter चल रहा है?'],
    'hi-IN': ['अरे वाह, ये तो सबसे अच्छी बात है! अभी कौन सा अध्याय चल रहा है?'],
    'en-IN': ["Oh nice, that's the best news! Which chapter are you on now?"],
  },
  own_simple: {
    hinglish: ['बस chapter का number बता दो।'],
    'hi-IN': ['बस अध्याय का नंबर बता दो।'],
    'en-IN': ['Just the chapter number?'],
  },
  own_ok: {
    hinglish: ['बढ़िया, ऐसे ही चलने दो।'],
    'hi-IN': ['बढ़िया, ऐसे ही चलने दो।'],
    'en-IN': ['Great, keep it going just like that.'],
  },

  // Too hard: find the exact bit, because "the book is hard" cannot be fixed and one sentence can.
  hard: {
    hinglish: ['होता है, सबके साथ होता है। कौन सी बात अटक गई?', 'कोई बात नहीं, मिल के देखते हैं। कौन सा हिस्सा समझ नहीं आया?'],
    'hi-IN': ['होता है, सबके साथ होता है। कौन सी बात अटक गई?', 'कोई बात नहीं, मिल के देखते हैं। कौन सा हिस्सा समझ नहीं आया?'],
    'en-IN': ['It happens to everyone. Which bit got stuck?', "No problem, let's look at it together. Which part was hard?"],
  },
  hard_simple: {
    hinglish: ['बस एक word या एक बात बोल दो, जो समझ नहीं आई।'],
    'hi-IN': ['बस एक शब्द या एक बात बोल दो, जो समझ नहीं आई।'],
    'en-IN': ["Just one word or one idea that didn't make sense?"],
  },
  explain_fail: {
    hinglish: ['इसे मैं अभी ठीक से समझा नहीं पा रही, पर note कर लिया है।'],
    'hi-IN': ['इसे मैं अभी ठीक से समझा नहीं पा रही, पर लिख लिया है।'],
    'en-IN': ["I can't explain that well right now, but I've made a note of it."],
  },

  // No time: shrink the ask until it fits in the time they do have.
  push_small: {
    hinglish: ['अच्छा, मैं पढ़ती हूँ, तुम बस सुनो। 3 minute, और जब जाना हो रोक देना। हाँ बोलो तो शुरू करूँ।'],
    'hi-IN': ['अच्छा, मैं पढ़ती हूँ, तुम बस सुनो। तीन मिनट, और जब जाना हो रोक देना। हाँ बोलो तो शुरू करूँ।'],
    'en-IN': ["Okay, I'll read and you only listen. 3 minutes, and stop me whenever you have to go. Say yes and I'll start."],
  },
  // Tired, or not in the mood: agree first, then take all the effort out of it.
  push_passive: {
    hinglish: ['समझ सकती हूँ। तो आज सारी मेहनत मेरी, तुम बस आराम से सुनो। मैं पढ़ूँ?'],
    'hi-IN': ['समझ सकती हूँ। तो आज सारी मेहनत मेरी, तुम बस आराम से सुनो। मैं पढ़ूँ?'],
    'en-IN': ["I get that. So today I'll do all the work and you just rest and listen. Shall I read?"],
  },
  // Not useful to me: go back to the reason they gave, not one of ours.
  push_reason: {
    hinglish: ['समझ गई। पर तुम्हारी अपनी वजह थी: {reason}। उसी के लिए थोड़ा सा सुनाऊँ?'],
    'hi-IN': ['समझ गई। पर तुम्हारी अपनी वजह थी: {reason}। उसी के लिए थोड़ा सा सुनाऊँ?'],
    'en-IN': ["I hear you. But you had your own reason: {reason}. Shall I read a little, just for that?"],
  },
  // A plain no: show what is waiting, then leave the choice with them.
  push_hook: {
    hinglish: ['बस यही आगे आने वाला है। थोड़ा सा सुनाऊँ, फिर तुम्हारी मर्ज़ी?'],
    'hi-IN': ['बस यही आगे आने वाला है। थोड़ा सा सुनाऊँ, फिर तुम्हारी मर्ज़ी?'],
    'en-IN': ["That's what comes next. Shall I read a little, and then it's up to you?"],
  },
  // Forgot the story: the recap has just removed the cost of starting again.
  push_recap: {
    hinglish: ['बस, इतना काफ़ी है। अब यहीं से आगे पढ़ूँ?'],
    'hi-IN': ['बस, इतना काफ़ी है। अब यहीं से आगे पढ़ूँ?'],
    'en-IN': ["That's all you need. Shall I go on from here?"],
  },
  push_explain: {
    hinglish: ['तो अब आगे का थोड़ा सा सुनाऊँ?'],
    'hi-IN': ['तो अब आगे का थोड़ा सा सुनाऊँ?'],
    'en-IN': ['So, shall I read you a little more now?'],
  },

  there: {
    hinglish: ['Hello? सुनाई दे रहा है?', 'Hello, line पर हो?'],
    'hi-IN': ['हैलो? सुनाई दे रहा है?', 'हैलो, फ़ोन पर हो?'],
    'en-IN': ['Hello? Can you hear me?', 'Hello, are you still there?'],
  },
  silent_end: {
    hinglish: ['तुम्हारी आवाज़ नहीं आ रही, इसलिए मैं ये call अभी cut कर रही हूँ। फिर बात करेंगे। Bye!'],
    'hi-IN': ['तुम्हारी आवाज़ नहीं आ रही, इसलिए मैं यह कॉल अभी काट रही हूँ। फिर बात करेंगे। बाय!'],
    'en-IN': ["I haven't heard back from you, so I'm ending this call now. We'll talk later. Bye!"],
  },
  unclear_end: {
    hinglish: ['आवाज़ ठीक से नहीं आ रही। आराम से फिर बात करेंगे। Bye!'],
    'hi-IN': ['आवाज़ ठीक से नहीं आ रही। आराम से फिर बात करेंगे। बाय!'],
    'en-IN': ["I can't hear you properly. Let's talk another time. Bye!"],
  },
  stop: {
    hinglish: ['ठीक है, रखती हूँ। Bye!', 'Okay, bye!'],
    'hi-IN': ['ठीक है, रखती हूँ। बाय!', 'अच्छा, बाय!'],
    'en-IN': ['Okay, hanging up. Bye!', 'Sure, bye!'],
  },
  never: {
    hinglish: ['ठीक है, अब मैं call नहीं करूँगी। Book app में है, जब मन हो खोल लेना। Bye!'],
    'hi-IN': ['ठीक है, अब मैं फ़ोन नहीं करूँगी। किताब ऐप में है, जब मन हो खोल लेना। बाय!'],
    'en-IN': ["Okay, I won't call you any more. The book is in the app whenever you want it. Bye!"],
  },
  bye_read: {
    hinglish: ['आज का हिस्सा हो गया, बढ़िया! अगला app में ready है। Bye!', 'बस, आज के लिए इतना काफ़ी है। अच्छा लगा। Bye!'],
    'hi-IN': ['आज का हिस्सा हो गया, बढ़िया! अगला ऐप में तैयार है। बाय!', 'बस, आज के लिए इतना काफ़ी है। अच्छा लगा। बाय!'],
    'en-IN': ["That's today's bit done, lovely! The next one is ready in the app. Bye!", "That's plenty for today. I enjoyed this. Bye!"],
  },
  last_time: { // their own words follow, exactly as they said them
    hinglish: ['पिछली बार तुमने मुझसे यह कहा था:'],
    'hi-IN': ['पिछली बार तुमने मुझसे यह कहा था:'],
    'en-IN': ['Last time, you told me this:'],
  },
  calls_off: {
    hinglish: ['अभी calls बंद हैं। App में Calls खोलकर चालू कर लो, फिर मैं call करूँगी। Bye!'],
    'hi-IN': ['अभी कॉल बंद हैं। ऐप में Calls खोलकर चालू कर लो, फिर मैं कॉल करूँगी। बाय!'],
    'en-IN': ["Calls are switched off right now. Turn them on under Calls in the app, and I'll ring you. Bye!"],
  },
  bye_accept: {
    hinglish: ['ठीक है, कोई pressure नहीं। Book यहीं है, जब मन हो। Bye!', 'चलो, फिर कभी। Book कहीं नहीं जा रही। Bye!'],
    'hi-IN': ['ठीक है, कोई दबाव नहीं। किताब यहीं है, जब मन हो। बाय!', 'चलो, फिर कभी। किताब कहीं नहीं जा रही। बाय!'],
    'en-IN': ["Okay, no pressure. The book is right here whenever you feel like it. Bye!", "Another time, then. The book isn't going anywhere. Bye!"],
  },
  bye_book: {
    hinglish: ['अगली book चुन लो तो फिर मिलते हैं। Bye!'],
    'hi-IN': ['अगली किताब चुन लो तो फिर मिलते हैं। बाय!'],
    'en-IN': ["Pick your next book and we'll talk again. Bye!"],
  },
  bye_pages: {
    hinglish: ['अब app में {pages} डाल दो, फिर वहीं से आगे पढ़ेंगे। Bye!'],
    'hi-IN': ['अब ऐप में {pages} डाल दो, फिर वहीं से आगे पढ़ेंगे। बाय!'],
    'en-IN': ["Add {pages} in the app and we'll carry on from there. Bye!"],
  },
  long_end: {
    hinglish: ['आज काफ़ी बातें हो गईं! बाकी अगली बार। Bye!'],
    'hi-IN': ['आज काफ़ी बातें हो गईं! बाकी अगली बार। बाय!'],
    'en-IN': ["We've talked a lot today! Let's keep the rest for next time. Bye!"],
  },

  care: {
    hinglish: ['Book अभी रहने दो, तुम ज़्यादा ज़रूरी हो। अच्छा किया जो मुझे बताया। इस वक़्त अकेले मत रहो, किसी अपने को पास बुला लो।'],
    'hi-IN': ['किताब अभी रहने दो, तुम ज़्यादा ज़रूरी हो। अच्छा किया जो मुझे बताया। इस वक़्त अकेले मत रहो, किसी अपने को पास बुला लो।'],
    'en-IN': ["Let's leave the book. You matter more. I'm glad you told me. Please don't be alone right now, ask someone you trust to be with you."],
  },
  // The number is said digit by digit too, because it may be read out as fourteen thousand.
  helpline: {
    hinglish: ['और अभी Tele-MANAS को call करो। Free है, दिन रात। Number है 14416, मतलब one, four, four, one, six। जब मन हो, तुम मुझे बुला लेना।'],
    'hi-IN': ['और अभी Tele-MANAS को फ़ोन करो। मुफ़्त है, दिन रात। नंबर है 14416, मतलब एक, चार, चार, एक, छह। जब मन हो, तुम मुझे बुला लेना।'],
    'en-IN': ["And please call Tele-MANAS now. It's free, day and night. The number is 14416, that's one, four, four, one, six. And call me whenever you feel like it."],
  },
};

const REASONS = {
  hinglish: { money: 'पैसा और career', health: 'सेहत', relationships: 'रिश्ते', story: 'इसकी कहानी' },
  'hi-IN': { money: 'पैसा और करियर', health: 'सेहत', relationships: 'रिश्ते', story: 'इसकी कहानी' },
  'en-IN': { money: 'money and career', health: 'your health', relationships: 'your relationships', story: 'the story itself' },
};
export const reasonLabel = (kind, lang) => (REASONS[lang] ?? REASONS['en-IN'])[kind] ?? '';

// None of these is an English word, so one is enough. "Main", "to", "me", "mere" and "the" are left out for that reason.
const VERB = '(?:kar|reh|chal|bol|lag|jaa|aa|bach|ban|uth|kama)(?:n[ae]|t[aei]|u+n?(?:g[ai])?|oon(?:g[ai])?)|kar(?:ni|ke|o)|mil(?:na|t[aei])|sun(?:na|t[aei])|(?:bach|chal)an[ae]'
  + '|(?:p[ae]?[dr]h|likh|se+kh|sikh|samajh|samjh|rakh|ba[dr]h|sudh[ae]?r|badal|chh?od|dekh|dhoo?ndh|pahunch|sambh[ae]?l|nik[ae]l|bh(?:oo|u)l)(?:aa?)?(?:n[aei]|t[aei]|u+n?(?:g[ai])?|oon(?:g[ai])?|[aeio]|iye)?';
const HINDI = new RegExp(`(?<![\\p{L}'])(?:${VERB}|ha(?:i|in)|hoo?n|th[ai]|aur|nah(?:i|in|ee)|li?ye|isliye|mein|mujh(?:e|ko)|chah(?:iye|ta|ti|te)|ap(?:na|ne|ni)|khud|kuch|bahut|bohot|zy?aa?da|thod[aie]|kyun?(?:ki)?|kya|bhi|mer[ai]|waqt|samay`
  + '|baad|pehle|subah|jaldi|pais[ae]|zindagi|sehat|naukri|rishte|dost(?:on)?|ghar|wal[aei]|walon|logon|bol[ai]|kaha|ga(?:ya|yi|ye)|lag[aie]|poor[aie]|adhoo?r[ai]|acc?h?h[aie]|sahi|pasand|shauk|sukoon|aadat|wajah|yaad|dimaa?g|kitaa?b|biwi)(?![\\p{L}\'])', 'iu');
// Each of these is also a name, or a word in English ("hone", "Jana", "Ho Chi Minh"), so it takes two.
const MAYBE_HINDI = /(?<![\p{L}'])(?:n[ae]|k[aeio]|se|ho|hon[ae]|jan[ae]|len[ae]|den[ae]|sona|di|diya|kam|mast|roz|raat|kahani|sapn[ae]|bas|aise|tez|nay[ai]|mil[ai]|ek|koi|sab|khushi?|jasoosi|istemal|banana)(?![\p{L}'])/giu;
export const isRomanHindi = (text) => !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)
  && (HINDI.test(text) || (text.match(MAYBE_HINDI)?.length ?? 0) > 1);

// "the pages from 140 on", or "the next pages" when nobody knows the number
export function nextPages(partial, lang) {
  const page = partial?.nextPage;
  if (lang === 'hinglish') return page ? `page ${page} से आगे के pages` : 'अगले pages';
  if (lang === 'hi-IN') return page ? `पेज ${page} से आगे के पन्ने` : 'अगले पन्ने';
  return page ? `the pages from ${page} on` : 'the next pages';
}

const HOURS = ['बारह', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह'];

function hindiClock(h, m, lang) {
  const hour = HOURS[h % 12];
  if (m === 0) return `${hour} बजे`;
  if (m === 15) return `सवा ${hour} बजे`;
  if (m === 30) return `${{ 1: 'डेढ़', 2: 'ढाई' }[h % 12] ?? `साढ़े ${hour}`} बजे`;
  if (m === 45) return `पौने ${HOURS[(h + 1) % 12]} बजे`;
  return `${hour} बजकर ${m} ${lang === 'hinglish' ? 'minute' : 'मिनट'} पर`;
}

// "कल सुबह नौ बजे", "tomorrow morning at 9", "in 10 minutes"
export function sayWhen(at, now, tz, lang) {
  const hindi = lang === 'hinglish' || lang === 'hi-IN';
  const minutes = Math.max(1, Math.round((at - now) / 60_000));
  if (minutes < 60) return hindi ? `${minutes} ${lang === 'hinglish' ? 'minute' : 'मिनट'} में` : `in ${minutes} minute${minutes === 1 ? '' : 's'}`;

  const day = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(ms);
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(at).split(':').map(Number);
  const away = Math.round((Date.parse(day(at)) - Date.parse(day(now))) / 86_400_000);
  const part = h < 4 ? 3 : h < 12 ? 0 : h < 16 ? 1 : h < 20 ? 2 : 3;
  const date = new Intl.DateTimeFormat(lang === 'hi-IN' ? 'hi-IN' : 'en-IN', { timeZone: tz, weekday: 'long', ...(away > 6 && { day: 'numeric', month: 'long' }) }).format(at);

  if (hindi) return `${['आज', 'कल', 'परसों'][away] ?? date} ${['सुबह', 'दोपहर', 'शाम', 'रात'][part]} ${hindiClock(h, m, lang)}`;
  const partOfDay = ['morning', 'afternoon', 'evening', 'night'][part];
  const clock = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
  if (away === 0) return `${part === 3 ? 'tonight' : `this ${partOfDay}`} at ${clock}`;
  return `${away === 1 ? 'tomorrow' : `on ${date}`} ${partOfDay} at ${clock}`;
}

import { personaPrompt } from './prompts.js';

export function persona(lang) {
  return personaPrompt(lang);
}
