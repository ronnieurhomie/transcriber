import { env, pipeline } from './runtime/transformers.min.js';

env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = new URL('./runtime/', self.location).href;
env.remoteHost = self.location.origin;
env.remotePathTemplate = '/model/words/';
env.allowLocalModels = false;
const model = 'onnx-community/whisper-tiny.en_timestamped';
let transcriber, rechecker;
function modelProgress() {
  const weights = new Map([
    ['onnx/encoder_model_quantized.onnx', {}],
    ['onnx/decoder_model_merged_quantized.onnx', {}],
  ]);
  return event => {
    const file = weights.get(event.file);
    if (!file || !['download', 'progress', 'done'].includes(event.status)) return;
    if (event.status === 'progress') Object.assign(file, { loaded: event.loaded, total: event.total });
    if (event.status === 'done') file.done = true;
    const files = [...weights.values()];
    if (files.every(item => item.done)) {
      self.postMessage({ status: 'Preparing the speech model…' });
    } else if (event.status !== 'done') {
      const sized = files.filter(item => item.total > 0 || !item.done);
      const total = sized.reduce((sum, item) => sum + (item.total || 0), 0);
      const loaded = sized.reduce((sum, item) => sum + (item.done ? item.total : item.loaded || 0), 0);
      self.postMessage({ status: 'Downloading speech model…',
        fraction: sized.length && sized.every(item => item.total > 0) ? Math.min(1, loaded / total) : undefined });
    }
  };
}
const load = device => pipeline('automatic-speech-recognition', model, {
  device, dtype: 'q8', progress_callback: modelProgress(),
});

async function recheck(samples) {
  if (!rechecker) {
    self.postMessage({ status: 'Loading Whisper Small…' });
    env.remotePathTemplate = '/model/small-words/';
    try {
      rechecker = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-small.en_timestamped', {
        device: 'wasm', dtype: 'q8', progress_callback: modelProgress(),
      });
    } finally {
      env.remotePathTemplate = '/model/words/';
    }
  }
  self.postMessage({ status: 'Rechecking on your device…' });
  const result = await rechecker(samples, { max_new_tokens: 160, return_timestamps: 'word' });
  return timedText(result, 0, samples.length / 16000);
}

function timedText(result, start, end) {
  const text = result.text.trim();
  const words = [];
  let offset = 0;
  for (const chunk of result.chunks ?? []) {
    const word = chunk.text.trim();
    const index = text.indexOf(word, offset);
    const [from, to] = chunk.timestamp;
    if (!word || index < 0) continue;
    offset = index + word.length;
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const wordStart = Math.max(start, start + from);
    const wordEnd = Math.min(end, start + to);
    if (wordEnd <= wordStart) continue;
    words.push({ index, length: word.length, start: wordStart, end: wordEnd });
  }
  return { text, words };
}
function quietBoundaries(samples) {
  const rate = 16000;
  const frame = rate / 50;
  const energy = [];
  for (let start = 0; start < samples.length; start += frame) {
    let sum = 0;
    const end = Math.min(start + frame, samples.length);
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    energy.push(sum / (end - start));
  }

  const cuts = [0];
  // Search four seconds either side of each target for a quiet patch.
  while (samples.length - cuts.at(-1) > 25 * rate) {
    const target = Math.round((cuts.at(-1) + 20 * rate) / frame);
    let best = target;
    let bestScore = Infinity;
    for (let center = target - 200; center <= target + 200; center++) {
      const peak = Math.max(...energy.slice(center - 4, center + 5));
      const score = 10 * Math.log10(Math.max(peak, 1e-9)) + 0.9 * Math.abs(center - target) / 50;
      if (score < bestScore) {
        best = center;
        bestScore = score;
      }
    }
    cuts.push(best * frame);
  }
  cuts.push(samples.length);
  return cuts;
}

async function run(samples) {
  const cuts = quietBoundaries(samples);
  const output = [];
  const duration = samples.length / 16000;
  self.postMessage({ processed: 0, duration });
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1];
    const end = cuts[i];
    const seconds = end / 16000;
    const result = await transcriber(samples.subarray(start, end), {
      max_new_tokens: 100, return_timestamps: 'word',
    });
    self.postMessage({ processed: seconds, duration });
    const { text, words } = timedText(result, start / 16000, seconds);
    if (text) {
      output.push(text);
      self.postMessage({ partial: output.join(' '), section: { start: start / 16000, end: end / 16000, text, words } });
    }
  }
  return output.join(' ').trim();
}
self.onmessage = async ({ data: { samples, quality } }) => {
  try {
    if (quality) {
      self.postMessage(await recheck(samples));
      return;
    }
    if (!transcriber) {
      self.postMessage({ status: 'Loading Whisper in this browser…' });
      transcriber = await load('wasm');
    }
    self.postMessage({ text: await run(samples), engine: 'wasm' });
  } catch (error) {
    self.postMessage({ error: error.message || 'The browser could not run Whisper.' });
  }
};
