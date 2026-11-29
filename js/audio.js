// Playback and WAV/other -> MP3 conversion, all in the browser.
// Uses the global `lamejs` loaded from lame.min.js in index.html.

let player = null;
let currentUrl = null;

export function play(blob) {
  stop();
  currentUrl = URL.createObjectURL(blob);
  player = new Audio(currentUrl);
  return player.play();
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
}

let decodeCtx = null;

async function decode(blob) {
  if (!decodeCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    decodeCtx = new Ctx();
  }
  const data = await blob.arrayBuffer();
  return decodeCtx.decodeAudioData(data);
}

function toInt16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const s = Math.max(-1, Math.min(1, floats[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export async function toMp3(blob, kbps = 192) {
  if (typeof lamejs === "undefined") throw new Error("MP3 encoder failed to load. Check your connection and reload.");
  const buffer = await decode(blob);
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
