import test from 'node:test';
import assert from 'node:assert/strict';
import { VoiceDetector, toWav } from '../public/recorder.js';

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
