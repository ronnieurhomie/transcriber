async function xCaptionText(uri, base, signal) {
  const url = new URL(uri, base);
  if (url.origin !== 'https://video.twimg.com' || url.username || url.password) {
    throw new Error('The caption track is on an unsupported host.');
  }
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
  if (!response.ok || !response.body) throw new Error('Could not load source captions. Try again.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 512 * 1024) throw new Error('This caption file is too large to compare.');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function fetchSourceCaptions(master, signal) {
  const manifest = await xCaptionText(master, undefined, signal);
  const tracks = manifest.split(/\r?\n/).filter(line =>
    line.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES,') && /\bLANGUAGE="en(?:-[^"]+)?"/i.test(line));
  const track = tracks.find(line => !line.includes('auto-generated')) ?? tracks[0];
  const path = track?.match(/\bURI="([^"]+)"/)?.[1];
  if (!path) return { cues: [] };
  const playlist = new URL(path, master);
  const segments = (await xCaptionText(playlist, master, signal)).split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (segments.length > 12) throw new Error('This caption track has too many parts to compare.');
  const files = await Promise.all(segments.map(uri => xCaptionText(uri, playlist, signal)));
  const cues = new Map();
  for (const file of files) {
    if (file.includes('X-TIMESTAMP-MAP')) throw new Error('This caption track uses unsupported timing.');
    for (const [, start, end, body] of file.matchAll(/^(\d{2}:\d{2}(?::\d{2})?\.\d{3}) --> (\d{2}:\d{2}(?::\d{2})?\.\d{3})[^\r\n]*\r?\n([\s\S]+?)(?=\r?\n\s*\r?\n|$)/gm)) {
      const seconds = value => value.split(':').reduce((time, part) => time * 60 + Number(part), 0);
      const text = body.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|apos|quot|nbsp);/g,
        (_, name) => ({ amp: '&', lt: '<', gt: '>', apos: "'", quot: '"', nbsp: ' ' })[name])
        .replace(/\s+/g, ' ').trim();
      if (text && seconds(end) > seconds(start)) cues.set(start + text, { start: seconds(start), end: seconds(end), text });
    }
  }
  return { cues: [...cues.values()].sort((a, b) => a.start - b.start), automatic: track.includes('auto-generated') };
}

const tokens = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const normalized = word => word.toLowerCase().replaceAll('’', "'");

export function captionDifferences(section, cues, screen = false) {
  if (screen) return screenDifferences(section, cues);
  const source = cues.filter(cue => (cue.start + cue.end) / 2 >= section.start &&
    (cue.start + cue.end) / 2 < section.end).flatMap(cue =>
    [...cue.text.matchAll(tokens)].map(match => ({ text: match[0], time: Math.max(section.start, cue.start) })));
  return alignedDifferences(section, source);
}

export function recheckChanges(section, text) {
  const source = [...text.matchAll(tokens)].map(token => ({ text: token[0], index: token.index }));
  return alignedDifferences(section, source, text) ?? [];
}

function alignedDifferences(section, source, suggestion) {
  const local = [...section.text.matchAll(tokens)];
  if (!source.length || local.length > 350 || source.length > 350) return null;

  // Align matching words before showing consecutive differences.
  const scores = Array.from({ length: local.length + 1 }, () => new Uint16Array(source.length + 1));
  const matches = (i, j) => normalized(local[i][0]) === normalized(source[j].text);
  for (let i = local.length - 1; i >= 0; i--) {
    for (let j = source.length - 1; j >= 0; j--) {
      scores[i][j] = matches(i, j) ? scores[i + 1][j + 1] + 1 : Math.max(scores[i + 1][j], scores[i][j + 1]);
    }
  }
  const differences = [];
  let timedIndex = 0;
  let i = 0;
  let j = 0;
  while (i < local.length || j < source.length) {
    if (i < local.length && j < source.length && matches(i, j)) {
      i++;
      j++;
      continue;
    }
    const firstLocal = i;
    const firstSource = j;
    while (i < local.length || j < source.length) {
      if (i < local.length && j < source.length && matches(i, j)) break;
      if (i < local.length && (j === source.length || scores[i + 1][j] >= scores[i][j + 1])) i++;
      else j++;
    }
    const start = local[firstLocal]?.index ?? section.text.length;
    const last = local[i - 1];
    const end = i > firstLocal ? last.index + last[0].length : start;
    const old = section.text.slice(start, end);
    const caption = source.slice(firstSource, j).map(word => word.text).join(' ');
    while (section.words[timedIndex] && section.words[timedIndex].index < start) timedIndex++;
    const time = j > firstSource ? source[firstSource].time : section.words[timedIndex]?.start ?? section.start;
    if (suggestion) {
      // Offer substitutions and missing phrases. Never suggest deleting original words.
      if (!caption) continue;
      const from = source[firstSource].index;
      const to = j === source.length ? suggestion.length : source[j - 1].index + source[j - 1].text.length;
      const replacement = suggestion.slice(from, to);
      const suffix = j === source.length && old ? section.text.length : end;
      differences.push({ start, end: suffix, old, from, to, replacement });
      continue;
    }
    // The two engines can split the same phrase on opposite sides of a section edge.
    if ((!old || !caption) && (start === 0 || i === local.length)) continue;
    differences.push({ start, end, time, old, caption });
  }
  return differences;
}

function wordDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) {
      row.push(Math.min(row[j] + 1, previous[j + 1] + 1, previous[j] + Number(a[i] !== b[j])));
    }
    previous = row;
  }
  return previous[b.length];
}

function screenDifferences(section, cues) {
  if (!cues.length) return null;
  const local = section.words.flatMap(word => [...section.text.slice(word.index, word.index + word.length).matchAll(tokens)]
    .map(match => ({ text: match[0], index: word.index + match.index, time: word.start })));
  const matches = new Map();
  for (const cue of cues) {
    const nearby = local.filter(word => word.time >= cue.start - 1.45 && word.time <= cue.start + 0.8);
    const words = [...cue.text.matchAll(tokens)].map(match => match[0].toLowerCase());
    for (const [index, caption] of words.entries()) {
      if (caption.length < 4 || nearby.some(word => normalized(word.text) === caption)) continue;
      for (const [j, word] of nearby.entries()) {
        if (word.text.length < 3) continue;
        const current = normalized(word.text);
        const before = normalized(nearby[j - 1]?.text ?? '');
        const after = normalized(nearby[j + 1]?.text ?? '');
        // Joined adjacent words are usually OCR spacing errors, not corrections.
        if ([before + current, current + after, 'a' + current, 'the' + current].includes(caption)) continue;
        const prior = index > 0 && j > 0 && words[index - 1] === normalized(nearby[j - 1].text);
        const next = words[index + 1] && nearby[j + 1] && words[index + 1] === normalized(nearby[j + 1].text);
        const distance = wordDistance(normalized(word.text), caption);
        const close = distance <= 2 && caption[0] === normalized(word.text)[0];
        const score = (prior ? 4 : 0) + (next ? 4 : 0) + (close ? 3 : 0) +
          cue.confidence / 100 - Math.abs(cue.start - word.time);
        if (score < 3.15 || (!prior && !next && cue.confidence < 72)) continue;
        if ((matches.get(word.index)?.score ?? 0) >= score) continue;
        matches.set(word.index, {
          start: word.index, end: word.index + word.text.length, time: word.time, old: word.text,
          caption: /^[A-Z]/.test(word.text) ? caption[0].toUpperCase() + caption.slice(1) : caption, score,
        });
      }
    }
  }
  return [...matches.values()].sort((a, b) => a.start - b.start);
}
