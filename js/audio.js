// Playback, analysis, trimming/gain and MP3 encoding, all in the browser.
// Uses the global `lamejs` loaded from lame.min.js in index.html.

let ctx = null;
let player = null; // HTMLAudioElement for raw previews
let source = null; // AudioBufferSourceNode for processed previews
let currentUrl = null;

function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

export function stop() {
  if (player) {
    player.pause();
    player.src = "";
    player = null;
  }
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
  if (source) {
    source.onended = null;
    try {
      source.stop();
    } catch {
      /* already stopped */
    }
    source = null;
  }
}

export function play(blob, onEnded) {
  stop();
  currentUrl = URL.createObjectURL(blob);
  player = new Audio(currentUrl);
  if (onEnded) player.addEventListener("ended", onEnded);
  return player.play();
}

// Overlapping playback for the loot simulation: doesn't stop other sounds.
const overlays = new Set();

export async function playOverlay(buffer) {
  const c = audioCtx();
  if (c.state === "suspended") await c.resume();
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.connect(c.destination);
  overlays.add(src);
  src.onended = () => overlays.delete(src);
  src.start();
}

export function stopOverlays() {
  for (const src of overlays) {
    src.onended = null;
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
  }
  overlays.clear();
}

export async function playBuffer(buffer, onEnded) {
  stop();
  const c = audioCtx();
  if (c.state === "suspended") await c.resume();
  source = c.createBufferSource();
  source.buffer = buffer;
  source.connect(c.destination);
  source.onended = () => {
    source = null;
    if (onEnded) onEnded();
  };
  source.start();
}

const decoded = new Map();

// Decodes a blob once and caches the result under `key`.
export async function decode(blob, key) {
  if (key && decoded.has(key)) return decoded.get(key);
  const buf = await audioCtx().decodeAudioData(await blob.arrayBuffer());
  if (key) decoded.set(key, buf);
  return buf;
}

export function forget(key) {
  decoded.delete(key);
}

// Peak amplitude per bar, for drawing a waveform.
export function peaks(buffer, bars) {
  const data = buffer.getChannelData(0);
  const size = Math.max(1, Math.floor(data.length / bars));
  const out = new Array(bars).fill(0);
  for (let b = 0; b < bars; b++) {
    let max = 0;
    const end = Math.min(data.length, (b + 1) * size);
    for (let i = b * size; i < end; i++) {
      const v = Math.abs(data[i]);
      if (v > max) max = v;
    }
    out[b] = max;
  }
  return out;
}

// Loudness of the audible part of [start, end) seconds: RMS of samples above a noise floor, plus the peak.
export function measure(buffer, start, end) {
  const from = Math.floor(start * buffer.sampleRate);
  const to = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
  let sum = 0;
  let n = 0;
  let peak = 0;
  for (let ch = 0; ch < Math.min(2, buffer.numberOfChannels); ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = from; i < to; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
      if (v > 0.01) {
        sum += v * v;
        n += 1;
      }
    }
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak };
}

// Returns a new buffer cut to [start, end) seconds with gain applied and short fades so cuts don't click.
export function render(buffer, { start = 0, end = buffer.duration, gain = 1 }) {
  const rate = buffer.sampleRate;
  const from = Math.max(0, Math.floor(start * rate));
  const to = Math.min(buffer.length, Math.max(from + 1, Math.ceil(end * rate)));
  const len = to - from;
  const channels = Math.min(2, buffer.numberOfChannels);
  const out = audioCtx().createBuffer(channels, len, rate);
  const fade = Math.min(Math.floor(rate * 0.004), Math.floor(len / 4));
  for (let ch = 0; ch < channels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      let g = gain;
      if (from > 0 && i < fade) g *= i / fade;
      if (to < buffer.length && i >= len - fade) g *= (len - i) / fade;
      dst[i] = Math.max(-1, Math.min(1, src[from + i] * g));
    }
  }
  return out;
}

// Low cut (high-pass) and high cut (low-pass), each two stacked biquads (24 dB/octave)
// so a cut is clearly audible. 0 = off.
export async function applyFilters(buffer, lowCut, highCut) {
  if (!lowCut && !highCut) return buffer;
  const off = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  const src = off.createBufferSource();
  src.buffer = buffer;
  let node = src;
  const chain = (type, freq) => {
    for (let i = 0; i < 2; i++) {
      const f = off.createBiquadFilter();
      f.type = type;
      f.frequency.value = Math.min(freq, buffer.sampleRate / 2 - 1);
      f.Q.value = 0.707;
      node.connect(f);
      node = f;
    }
  };
  if (lowCut) chain("highpass", lowCut);
  if (highCut) chain("lowpass", highCut);
  node.connect(off.destination);
  src.start();
  return off.startRendering();
}

function toInt16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const s = Math.max(-1, Math.min(1, floats[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

// 16-bit PCM WAV, for filters that reference .wav files.
export function encodeWav(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  const rate = buffer.sampleRate;
  const frames = buffer.length;
  const bytes = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const str = (o, s) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, bytes, true);
  const data = [];
  for (let ch = 0; ch < channels; ch++) data.push(buffer.getChannelData(ch));
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const s = Math.max(-1, Math.min(1, data[ch][i]));
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

export function encodeMp3(buffer, kbps = 192) {
  if (typeof lamejs === "undefined") throw new Error("MP3 encoder failed to load. Check your connection and reload.");
  const channels = Math.min(2, buffer.numberOfChannels);
  const left = toInt16(buffer.getChannelData(0));
  const right = channels === 2 ? toInt16(buffer.getChannelData(1)) : null;
  const encoder = new lamejs.Mp3Encoder(channels, buffer.sampleRate, kbps);
  const chunks = [];
  const block = 1152;
  for (let i = 0; i < left.length; i += block) {
    const l = left.subarray(i, i + block);
    const out = right ? encoder.encodeBuffer(l, right.subarray(i, i + block)) : encoder.encodeBuffer(l);
    if (out.length) chunks.push(new Uint8Array(out));
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(new Uint8Array(tail));
  return new Blob(chunks, { type: "audio/mpeg" });
}
