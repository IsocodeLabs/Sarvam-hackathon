import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeGroq } from './fake-groq.js';
import { GROQ_CHAINS, chat, chatJson, decide, onUsage, resetCooldowns, safetyCheck } from '../server/groq.js';

test('groq chat routes through chain, strips <think> blocks, and records usage', async () => {
  const seen = [];
  onUsage((u) => seen.push(u));
  const fake = await startFakeGroq({
    handler: (body) => ({
      model: body.model,
      choices: [{ message: { content: '<think>reasoning</think>Chalo, teen minute padhte hain.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 42, completion_tokens: 12 },
    }),
  });
  process.env.GROQ_API_KEY = 'gsk_test';
  process.env.GROQ_BASE_URL = fake.url;
  resetCooldowns();
  try {
    const out = await chat({ system: 'sys', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(out, 'Chalo, teen minute padhte hain.');
    assert.equal(fake.requests[0].body.model, GROQ_CHAINS.chat[0]);
    assert.deepEqual(seen, [{ model: GROQ_CHAINS.chat[0], promptTokens: 42, completionTokens: 12 }]);
  } finally {
    onUsage(() => {});
    await fake.close();
  }
});

test('groq fails over immediately on 429 and cools down the throttled model', async () => {
  const fake = await startFakeGroq({
    handler: (body) => {
      if (body.model === GROQ_CHAINS.heavy[0]) return { status: 429, headers: { 'retry-after': '12' }, body: { error: { code: 'rate_limit_exceeded' } } };
      return {
        model: body.model,
        choices: [{ message: { content: '```json\n{"bridge":"Hi","cliffhanger":"Wait"}\n```' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 8 },
      };
    },
  });
  process.env.GROQ_API_KEY = 'gsk_test';
  process.env.GROQ_BASE_URL = fake.url;
  resetCooldowns();
  try {
    const res = await chatJson({ system: 'sys', user: 'u', name: 'frame', chain: 'heavy' });
    assert.deepEqual(res, { bridge: 'Hi', cliffhanger: 'Wait' });
    assert.equal(fake.requests.length, 2);
    assert.equal(fake.requests[0].body.model, GROQ_CHAINS.heavy[0]);
    assert.equal(fake.requests[1].body.model, GROQ_CHAINS.heavy[1]);

    // Second call skips cooled-down primary model immediately.
    await chatJson({ system: 'sys', user: 'u', name: 'frame', chain: 'heavy' });
    assert.equal(fake.requests[2].body.model, GROQ_CHAINS.heavy[1]);
  } finally {
    await fake.close();
  }
});

test('groq decide returns Prism-compatible choice and noul shapes', async () => {
  const fake = await startFakeGroq({
    handler: () => ({
      choices: [{
        message: {
          content: JSON.stringify({
            intent: { choice: 'no_time', probabilities: { yes: 0.05, no_time: 0.9, stop: 0.05 } },
            distress: { noul: 0.02 },
          }),
        },
        finish_reason: 'stop',
      }],
    }),
  });
  process.env.GROQ_API_KEY = 'gsk_test';
  process.env.GROQ_BASE_URL = fake.url;
  resetCooldowns();
  try {
    const out = await decide({
      state: { reader_said: 'time nahi hai' },
      questions: {
        intent: { type: 'choice', instructions: 'intent', criteria: { yes: 'yes', no_time: 'no time', stop: 'stop' } },
        distress: { type: 'noul', instructions: 'danger?' },
      },
    });
    assert.equal(out.intent.choice, 'no_time');
    assert.equal(out.intent.probabilities.no_time, 0.9);
    assert.equal(out.distress.noul, 0.02);
  } finally {
    await fake.close();
  }
});

test('groq safetyCheck uses the dedicated safety model chain', async () => {
  const fake = await startFakeGroq({
    handler: () => ({
      choices: [{
        message: { content: JSON.stringify({ distress: { noul: 0.88 }, overdose: { noul: 0.1 } }) },
        finish_reason: 'stop',
      }],
    }),
  });
  process.env.GROQ_API_KEY = 'gsk_test';
  process.env.GROQ_BASE_URL = fake.url;
  resetCooldowns();
  try {
    const risky = await safetyCheck('I feel hopeless and want to end it');
    assert.equal(risky, true);
    assert.equal(fake.requests[0].body.model, GROQ_CHAINS.safety[0]);
  } finally {
    await fake.close();
  }
});
