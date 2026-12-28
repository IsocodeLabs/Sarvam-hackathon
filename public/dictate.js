// Global Wispr Flow–style voice dictation for every text box across Adhoori (powered by Sarvam Saaras v4 STT).
import { toWav } from './recorder.js';

const MAX_DICTATE_MS = 28_000;
const TARGET_RATE = 16_000;

const MIC_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M9 21h6"/></svg>';
const STOP_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>';
const SPIN_SVG = '<svg class="dictate-spin" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/></svg>';

let active = null; // { target, btn, cancel, stop }
let notify = (msg) => console.warn(msg);
let pill = null;

function isDictatable(el) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.dataset.dictateReady === '1' || el.classList.contains('no-dictate')) return false;
  if (el.readOnly || el.disabled) return false;
  if (el instanceof HTMLInputElement) {
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (t !== 'text' && t !== 'search') return false;
  }
  return true;
}

function insertAtCursor(el, text) {
  const clean = text.trim();
  if (!clean) return;
  const val = el.value ?? '';
  const start = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
  const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : val.length;
  const before = val.slice(0, start);
  const after = val.slice(end);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const trail = after && !/^\s/.test(after) ? ' ' : '';
  let next = `${before}${lead}${clean}${trail}${after}`;
  if (el.maxLength > 0 && next.length > el.maxLength) next = next.slice(0, el.maxLength);
  el.value = next;
  const caret = Math.min(next.length, before.length + lead.length + clean.length);
  try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.focus({ preventScroll: true });
}

function makePill({ onStop, onCancel }) {
  removePill();
  const bars = Array.from({ length: 5 }, () => {
    const s = document.createElement('span');
    s.className = 'dictate-bar';
    return s;
  });
  const timer = document.createElement('span');
  timer.className = 'dictate-timer num';
  timer.textContent = '0:00';
  const label = document.createElement('span');
  label.className = 'dictate-label';
  label.textContent = 'Listening…';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'dictate-pill-btn cancel';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = onCancel;
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = 'dictate-pill-btn done';
  doneBtn.textContent = 'Done';
  doneBtn.onclick = onStop;

  const wave = document.createElement('span');
  wave.className = 'dictate-wave';
  wave.append(...bars);

  const node = document.createElement('div');
  node.className = 'dictate-pill';
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  node.append(wave, label, timer, cancelBtn, doneBtn);
  document.body.append(node);
  pill = { node, bars, timer, label, doneBtn, cancelBtn };
  return pill;
}

function removePill() {
  if (pill) {
    pill.node.remove();
    pill = null;
  }
}

function downsampleTo16k(floatBuf, inRate) {
  if (inRate === TARGET_RATE) {
    const out = new Int16Array(floatBuf.length);
    for (let i = 0; i < floatBuf.length; i++) out[i] = Math.max(-32768, Math.min(32767, floatBuf[i] * 32767));
    return out;
  }
  const ratio = inRate / TARGET_RATE;
  const len = Math.max(1, Math.floor(floatBuf.length / ratio));
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(floatBuf.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += floatBuf[j];
    const sample = end > start ? sum / (end - start) : floatBuf[start] ?? 0;
    out[i] = Math.max(-32768, Math.min(32767, sample * 32767));
  }
  return out;
}

async function startDictation(target, btn) {
  if (active) {
    if (active.target === target) return active.stop();
    active.cancel();
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    notify('Voice dictation needs a browser with microphone support (over HTTPS or localhost).');
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    notify('Allow microphone access to dictate into this box.');
    return;
  }

  const ctx = new AudioContext();
  await ctx.resume().catch(() => {});
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  const startedAt = Date.now();
  let stopped = false;

  const setLevel = (rms) => {
    if (!pill) return;
    const norm = Math.min(1, rms * 14);
    pill.bars.forEach((bar, i) => {
      const wave = 0.25 + norm * (0.45 + 0.55 * Math.sin(Date.now() / 120 + i * 1.1) ** 2);
      bar.style.transform = `scaleY(${wave.toFixed(2)})`;
    });
  };

  proc.onaudioprocess = (ev) => {
    if (stopped) return;
    const f32 = ev.inputBuffer.getChannelData(0);
    let sq = 0;
    for (let i = 0; i < f32.length; i++) sq += f32[i] * f32[i];
    setLevel(Math.sqrt(sq / f32.length));
    chunks.push(downsampleTo16k(f32, ctx.sampleRate));
  };
  src.connect(proc);
  proc.connect(ctx.destination);

  btn.classList.add('recording');
  btn.setAttribute('aria-label', 'Stop dictation');
  btn.innerHTML = STOP_SVG;

  const tick = setInterval(() => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    if (pill) pill.timer.textContent = `0:${String(Math.min(28, secs)).padStart(2, '0')}`;
    if (Date.now() - startedAt >= MAX_DICTATE_MS) finish(false);
  }, 250);

  const onKey = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(true);
    }
  };
  addEventListener('keydown', onKey);

  const cleanup = async () => {
    stopped = true;
    clearInterval(tick);
    removeEventListener('keydown', onKey);
    proc.disconnect();
    src.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close().catch(() => {});
  };

  const finish = async (cancelled) => {
    if (stopped) return;
    active = null;
    await cleanup();
    if (cancelled) {
      btn.classList.remove('recording', 'busy');
      btn.setAttribute('aria-label', 'Dictate with voice');
      btn.innerHTML = MIC_SVG;
      removePill();
      return;
    }
    btn.classList.remove('recording');
    btn.classList.add('busy');
    btn.setAttribute('aria-label', 'Transcribing speech');
    btn.innerHTML = SPIN_SVG;
    if (pill) {
      pill.label.textContent = 'Transcribing…';
      pill.doneBtn.disabled = true;
      pill.cancelBtn.disabled = true;
    }

    const total = chunks.reduce((s, c) => s + c.length, 0);
    if (total < TARGET_RATE * 0.2) {
      btn.classList.remove('busy');
      btn.setAttribute('aria-label', 'Dictate with voice');
      btn.innerHTML = MIC_SVG;
      removePill();
      notify('Did not catch any speech—try speaking a little closer.');
      return;
    }
    const pcm = new Int16Array(total);
    let off = 0;
    for (const c of chunks) { pcm.set(c, off); off += c.length; }

    try {
      const res = await fetch('/api/dictate', {
        method: 'POST',
        headers: { 'x-adhoori': '1', 'content-type': 'audio/wav' },
        body: toWav(pcm, TARGET_RATE),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not transcribe audio.');
      if (data.text) insertAtCursor(target, data.text);
      else notify('Did not catch any words—try again.');
    } catch (err) {
      notify(err.message || 'Voice dictation failed.');
    } finally {
      btn.classList.remove('busy');
      btn.setAttribute('aria-label', 'Dictate with voice');
      btn.innerHTML = MIC_SVG;
      removePill();
    }
  };

  active = { target, btn, stop: () => finish(false), cancel: () => finish(true) };
  makePill({ onStop: active.stop, onCancel: active.cancel });
}

function attachToField(el) {
  if (!isDictatable(el)) return;
  el.dataset.dictateReady = '1';

  const parent = el.parentNode;
  if (!parent) return;

  const isTextarea = el.tagName === 'TEXTAREA';
  const wrap = document.createElement('div');
  wrap.className = `dictate-wrap${isTextarea ? ' is-textarea' : ''}`;
  // Preserve flex sizing when input lives inside a flex row (e.g., discovery chat, tap-ask, call input).
  if (el.classList.contains('call-field')) wrap.classList.add('in-call');

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dictate-mic';
  btn.setAttribute('aria-label', 'Dictate with voice');
  btn.title = 'Dictate with Sarvam STT (Esc to cancel)';
  btn.innerHTML = MIC_SVG;
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    startDictation(el, btn);
  });

  parent.insertBefore(wrap, el);
  wrap.append(el, btn);
}

function scan(root) {
  if (!(root instanceof Element || root instanceof Document)) return;
  if (root instanceof Element && isDictatable(root)) attachToField(root);
  root.querySelectorAll?.('input, textarea').forEach(attachToField);
}

let observer = null;
export function initDictation({ onError } = {}) {
  if (onError) notify = onError;
  scan(document);
  if (observer) return;
  observer = new MutationObserver((records) => {
    for (const rec of records) {
      for (const node of rec.addedNodes) {
        if (node instanceof Element) scan(node);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
