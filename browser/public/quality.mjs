// Repeated runs and unaligned audio are review hints, not confidence scores.
function loopOffset(text) {
  const matches = [...text.matchAll(/[\p{L}\p{N}']+/gu)];
  const tokens = matches.map(match => match[0].toLowerCase());
  for (let size = 1; size <= Math.min(20, tokens.length / 3); size++) {
    const needed = Math.max(12, size * 3);
    let matching = size;
    for (let i = size; i < tokens.length; i++) {
      matching = tokens[i] === tokens[i - size] ? matching + 1 : size;
      if (matching >= needed) return matches[i - matching + 1].index;
    }
  }
  return -1;
}

export function hasLoop(text) {
  return loopOffset(text) >= 0;
}

// Compare 20 ms frames with the louder parts of this section. A fixed volume
// threshold confuses quiet music and room noise with speech during a pause.
function frameEnergy(samples, from, to) {
  const frames = [];
  const end = Math.min(samples.length, Math.floor(to * 16000));
  for (let i = Math.floor(from * 16000); i + 320 <= end; i += 320) {
    let energy = 0;
    for (let j = i; j < i + 320; j++) energy += samples[j] ** 2;
    frames.push(energy / 320);
  }
  return frames;
}

export function inspectSection(section, samples) {
  const offset = loopOffset(section.text);
  if (offset >= 0) {
    const word = section.words.findLast(item => item.index <= offset);
    return { time: word?.start ?? section.start, reason: 'Repeated text' };
  }
  let threshold;
  function activeAudio(from, to, longWord = false) {
    if (threshold === undefined) {
      const levels = frameEnergy(samples, section.start, section.end).sort((a, b) => a - b);
      threshold = Math.max(0.0001, (levels[Math.floor(levels.length * 0.8)] || 0) / 10);
    }
    // Look for 0.8 s of activity in a two-second window. Long words spanning
    // a pause can simply be aligned to a cut, especially after a scene change.
    const frames = frameEnergy(samples, from, to);
    let active = 0, quiet = 0, peak = 0;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i] >= threshold) {
        active++;
        quiet = 0;
      } else if (++quiet >= 25 && longWord) return false;
      if (i >= 100 && frames[i - 100] >= threshold) active--;
      peak = Math.max(peak, active);
    }
    return peak >= 40;
  }
  let cursor = section.start;
  for (const word of section.words) {
    if (word.start - cursor >= 2 && activeAudio(cursor, word.start)) {
      return { time: cursor, reason: 'Possible missing speech' };
    }
    if (word.end - word.start >= 1.5 && activeAudio(word.start, word.end, true)) {
      return { time: word.start, reason: 'Check word timing' };
    }
    cursor = word.end;
  }
  if (section.end - cursor >= 2 && activeAudio(cursor, section.end)) {
    return { time: cursor, reason: 'Possible missing speech' };
  }
  return null;
}
