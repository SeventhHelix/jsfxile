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

function toInt16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const s = Math.max(-1, Math.min(1, floats[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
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
