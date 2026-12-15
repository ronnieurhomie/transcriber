function mediaEvent(video, event, signal) {
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const finish = error => {
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    if (signal.aborted) return finish(signal.reason);
    video.addEventListener(event, () => finish(), { signal: listeners.signal });
    video.addEventListener('error', () => finish(new Error('Could not read video frames.')), { signal: listeners.signal });
    signal.addEventListener('abort', () => finish(signal.reason), { signal: listeners.signal });
  });
}

export async function scanScreenCaptions(url, section, position, signal, progress) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  let worker;
  try {
    const loaded = mediaEvent(video, 'loadeddata', signal);
    video.src = url;
    await loaded;
    if (!video.videoWidth) throw new Error('This source has no video frames.');

    const { default: { createWorker, PSM } } = await import('/runtime/ocr/tesseract.mjs');
    const base = new URL('/runtime/ocr/', location.origin).href;
    signal.throwIfAborted();
    worker = await createWorker('eng', 1, {
      workerPath: base + 'worker.min.js', corePath: base + 'tesseract-core-lstm.wasm.js',
      langPath: base, workerBlobURL: false, cacheMethod: 'none',
      errorHandler: () => {},
    });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const [top, height] = position === 'middle' ? [0.435, 0.135] : [0.835, 0.063];
    const sourceHeight = Math.round(video.videoHeight * height);
    canvas.width = 1000;
    canvas.height = Math.round(sourceHeight * canvas.width / video.videoWidth);
    const cues = [];
    const end = Math.min(video.duration, section.end);
    for (let time = section.start + 0.125; time < end; time += 0.25) {
      signal.throwIfAborted();
      const seeked = mediaEvent(video, 'seeked', signal);
      video.currentTime = time;
      await seeked;
      ctx.drawImage(video, 0, Math.round(video.videoHeight * top), video.videoWidth, sourceHeight,
        0, 0, canvas.width, canvas.height);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < image.data.length; i += 4) {
        const ink = Math.min(image.data[i], image.data[i + 1], image.data[i + 2]) >= 205 ? 0 : 255;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = ink;
      }
      ctx.putImageData(image, 0, 0);
      const { data } = await worker.recognize(canvas);
      const text = (data.text.match(/\b[A-Z][A-Z'’-]{1,}\b/g) ?? []).join(' ');
      if (data.confidence >= 45 && /[a-z]{2}/i.test(text)) {
        const prior = cues.at(-1);
        if (prior && time - prior.end <= 0.6 && prior.text.toLowerCase() === text.toLowerCase()) prior.end = time;
        else cues.push({ start: time, end: time, text, confidence: data.confidence });
      }
      progress(Math.min(100, Math.round(100 * (time - section.start) / (end - section.start))));
    }
    return cues;
  } finally {
    await worker?.terminate();
    video.removeAttribute('src');
    video.load();
  }
}
