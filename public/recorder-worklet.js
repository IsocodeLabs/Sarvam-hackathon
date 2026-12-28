// Microphone in at the device's rate, 20 ms frames of 16 kHz mono 16-bit PCM out.
class Pcm16k extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.sum = 0;
    this.have = 0;
    this.frame = new Int16Array(320);
    this.n = 0;
  }

  process([input]) {
    for (const sample of input[0] ?? []) {
      let left = 1; // share of this sample not used yet, because 44.1 kHz does not divide evenly
      while (this.have + left >= this.step) {
        const part = this.step - this.have;
        this.emit((this.sum + sample * part) / this.step);
        this.sum = 0;
        this.have = 0;
        left -= part;
      }
      this.sum += sample * left;
      this.have += left;
    }
    return true;
  }

  emit(value) {
    this.frame[this.n++] = Math.round(Math.max(-1, Math.min(1, value)) * 32767);
    if (this.n < this.frame.length) return;
    this.port.postMessage(this.frame, [this.frame.buffer]);
    this.frame = new Int16Array(320);
    this.n = 0;
  }
}
registerProcessor('pcm16k', Pcm16k);
