const FRAME_MS = 20;
const KEEP_BEFORE_MS = 200;
const MIN_SPEECH_MS = 120; // a spoken "stop" is loud for only about 200 ms
const NOT_SPEECH_GAP_MS = 400; // a click followed by this much quiet is forgotten
const END_SILENCE_MS = 900;
const MAX_CLIP_MS = 28000;
const MIN_LEVEL = 0.008;

/** Finds turns of speech in 20 ms frames of 16 kHz Int16 samples. Pure: no audio or browser calls. */
export class VoiceDetector {
  floor = 0.003;
  recent = [];
  clip = null;
  speechMs = 0;
  quietMs = 0;

  /** ownAudio: our own voice is playing, so ask for a louder sound. Returns { speechMs, clip: Int16Array | null }. */
  push(frame, ownAudio = false) {
    let power = 0;
    for (const s of frame) power += s * s;
    const level = Math.sqrt(power / frame.length) / 32768;
    const limit = Math.max(this.floor * 3.5, MIN_LEVEL) * (ownAudio ? 2.5 : 1);
    const voiced = level > (this.clip ? limit * 0.7 : limit);
    // Drops fast and climbs slowly, also during speech, so a fan that starts mid-call stops counting as a voice.
    this.floor = Math.max(0.0005, level < this.floor ? this.floor + (level - this.floor) * 0.1 : this.floor * 1.005);

    if (!this.clip) {
      this.recent.push(frame);
      if (!voiced) {
        if (this.recent.length > KEEP_BEFORE_MS / FRAME_MS) this.recent.shift();
        return { speechMs: 0, clip: null };
      }
      this.clip = this.recent;
      this.recent = [];
      this.speechMs = FRAME_MS;
      this.quietMs = 0;
      return { speechMs: this.speechMs, clip: null };
    }

    this.clip.push(frame);
    if (voiced) {
      this.speechMs += FRAME_MS;
      this.quietMs = Math.max(0, this.quietMs - 100); // one stray knock must not restart the whole wait
    } else {
      this.quietMs += FRAME_MS;
    }
    const real = this.speechMs >= MIN_SPEECH_MS;
    if (!real && this.quietMs >= NOT_SPEECH_GAP_MS) {
      this.reset();
    } else if (this.clip.length * FRAME_MS >= MAX_CLIP_MS || (real && this.quietMs >= END_SILENCE_MS)) {
      const clip = new Int16Array(this.clip.reduce((n, f) => n + f.length, 0));
      let at = 0;
      for (const f of this.clip) { clip.set(f, at); at += f.length; }
      this.reset();
      return { speechMs: 0, clip };
    }
    return { speechMs: this.speechMs, clip: null };
  }

  reset() {
    this.recent = [];
    this.clip = null;
    this.speechMs = 0;
    this.quietMs = 0;
  }
}

export function toWav(pcm) {
  const head = new DataView(new ArrayBuffer(44));
  const text = (at, s) => { for (let i = 0; i < 4; i++) head.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); head.setUint32(4, 36 + pcm.byteLength, true); text(8, 'WAVE');
  text(12, 'fmt '); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, 16000, true); head.setUint32(28, 32000, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
  text(36, 'data'); head.setUint32(40, pcm.byteLength, true);
  return new Blob([head, pcm], { type: 'audio/wav' });
}

/** Call it inside a tap: Safari only lets the audio context run then. Rejects if there is no microphone or it is refused. */
export async function openMic({ ownAudio, onSpeech, onClip, onLost }) {
  const ctx = new AudioContext();
  let stream;
  const stop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx.state !== 'closed') ctx.close();
  };
  try {
    ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
    const [track] = stream.getAudioTracks();
    const lowpass = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7200 }); // 16 kHz cannot hold anything above 8 kHz
    const node = new AudioWorkletNode(ctx, 'pcm16k', { channelCount: 1, channelCountMode: 'explicit' });
    // The worklet writes nothing to its output; browsers only run nodes that lead to the speakers.
    new MediaStreamAudioSourceNode(ctx, { mediaStream: stream }).connect(lowpass).connect(node).connect(ctx.destination);

    const detector = new VoiceDetector();
    let muted = false;
    node.port.onmessage = ({ data }) => {
      if (muted) return;
      const { speechMs, clip } = detector.push(data, ownAudio());
      if (clip) onClip(clip);
      else if (speechMs) onSpeech(speechMs);
    };
    track.onended = onLost;
    return {
      stop: () => { node.port.onmessage = null; stop(); },
      mute(on) { muted = on; track.enabled = !on; detector.reset(); },
    };
  } catch (err) {
    stop();
    throw err;
  }
}
