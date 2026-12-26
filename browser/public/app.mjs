import { inspectSection, hasLoop } from './quality.mjs';
import { transcriptFinished, transcriptCopied } from './analytics.mjs';
import { fetchPublicMedia } from './tiktok.mjs';
import { cleanTranscript } from './cleanup.mjs';
import { fetchSourceCaptions, captionDifferences, recheckChanges } from './source-captions.mjs';

const demo = 'https://x.com/poteto/status/2131297203998036158';
const el = id => document.getElementById(id);
let worker;
let audioURL;
let sourceSamples;
const sections = new Map();
let previousTranscript = '';
let recheckSuggestion;
let highlightedSection;
let highlightedWord;
let followPlayback = false;
const transcript = el('text');
const cleanup = el('cleanup');
const reader = el('transcript-reader');
const editButton = el('edit-transcript');
let cleanedText = '';
let cleanedView = false;
let editing = false;
let completed = false;
let copiedCurrentTranscript = false;
const readerWords = new Map();
let activeReaderWord;
let captionPlaylist;
let captionTrack;
let captionRequest;
let scanVideoURL;
let scanRequest;
let screenComparison;
const scanButton = el('scan-captions');
const scanPosition = el('caption-position');
const reviewMethod = el('review-method');
const reviewPanel = el('recheck-controls');
const reviewToggle = el('review-toggle');
const compareCaptions = el('compare-captions');
const captionPanel = el('caption-comparison');
const captionStatus = el('caption-status');
const captionList = el('caption-differences');
const player = el('source-audio');
const highlight = el('playback-highlight');
const speed = el('playback-speed');
const fileButton = el('choose-file');
const playButton = el('play-audio');
const rewindButton = el('rewind-audio');
const seek = el('seek-audio');
const volume = el('audio-volume');

function updatePlayer() {
  const ready = Number.isFinite(player.duration) && player.duration > 0;
  playButton.disabled = rewindButton.disabled = seek.disabled = !ready;
  playButton.toggleAttribute('data-playing', !player.paused && !player.ended);
  playButton.setAttribute('aria-label', playButton.hasAttribute('data-playing') ? 'Pause audio' : 'Play audio');
  seek.max = ready ? player.duration : 1;
  seek.value = player.currentTime;
  seek.parentElement.style.setProperty('--played', (ready ? player.currentTime / player.duration * 100 : 0) + '%');
  const elapsed = clock(player.currentTime);
  const duration = clock(ready ? player.duration : 0);
  seek.setAttribute('aria-valuetext', elapsed + ' of ' + duration);
  el('audio-time').textContent = elapsed;
  el('audio-duration').textContent = duration;
}

playButton.onclick = async () => {
  if (!player.paused) {
    player.pause();
    return;
  }
  try { await player.play(); }
  catch { status('Audio could not play. Try again.', true); }
};
rewindButton.onclick = () => { player.currentTime = Math.max(0, player.currentTime - 10); };
seek.oninput = () => { player.currentTime = Number(seek.value); };
volume.oninput = () => { player.volume = Number(volume.value); };
for (const event of ['loadedmetadata', 'timeupdate', 'seeking', 'seeked', 'play', 'pause', 'ended', 'emptied']) {
  player.addEventListener(event, updatePlayer);
}

speed.onchange = () => {
  player.defaultPlaybackRate = Number(speed.value);
  player.playbackRate = player.defaultPlaybackRate;
};
player.addEventListener('ratechange', () => {
  const value = String(player.playbackRate);
  if ([...speed.options].some(option => option.value === value)) speed.value = value;
});
fileButton.onclick = () => el('local-file').click();

function syncHighlightScroll() {
  highlight.scrollTop = transcript.scrollTop;
}

function renderReader() {
  if (reader.hidden) return;
  const original = transcript.value;
  const text = cleanedView ? cleanedText : original;
  const tokens = /[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu;
  const originalTokens = cleanedView ? [...original.matchAll(tokens)] : [];
  const cleanedTokens = cleanedView ? [...text.matchAll(tokens)] : [];
  const aligned = !cleanedView || (originalTokens.length === cleanedTokens.length &&
    originalTokens.every((token, index) => token[0] === cleanedTokens[index][0]));
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  let tokenIndex = 0, paragraphStart = 0;
  readerWords.clear();
  activeReaderWord = undefined;
  for (const section of sections.values()) {
    if (!aligned || !canReplace(section)) continue;
    let first = true;
    for (const word of section.words) {
      let start = section.offset + word.index;
      let end = start + word.length;
      if (cleanedView) {
        while (originalTokens[tokenIndex]?.index < start) tokenIndex++;
        const firstToken = tokenIndex;
        while (originalTokens[tokenIndex]?.index < end) tokenIndex++;
        if (tokenIndex === firstToken) continue;
        start = cleanedTokens[firstToken].index;
        const last = cleanedTokens[tokenIndex - 1];
        end = last.index + last[0].length;
      }
      if (start < cursor) continue;
      fragment.append(text.slice(cursor, start));
      const span = document.createElement('span');
      span.textContent = text.slice(start, end);
      span.dataset.time = word.start;
      // Visual breaks only. Copy, edits and word offsets use the original text.
      if (!cleanedView && start - paragraphStart > 150 && /^[A-Z]/.test(text[start]) &&
          /[.!?]["’”]?\s*$/.test(text.slice(Math.max(0, start - 6), start))) {
        span.classList.add('new-passage');
        paragraphStart = start;
      }
      if (first) {
        span.tabIndex = 0;
        span.setAttribute('role', 'button');
        span.setAttribute('aria-label', `Seek to ${clock(word.start)}: ${span.textContent}`);
        first = false;
      }
      fragment.append(span);
      readerWords.set(word, span);
      cursor = end;
    }
  }
  fragment.append(text.slice(cursor));
  reader.replaceChildren(fragment);
  updatePlaybackHighlight(true);
}

function seekReader(target) {
  const time = target.closest('[data-time]')?.dataset.time;
  if (time !== undefined) seekTo(Number(time));
}
function seekTo(time) {
  if (!Number.isFinite(player.duration) || !Number.isFinite(time)) return;
  // Audio can round an exact boundary down to the prior sample.
  player.currentTime = Math.min(player.duration, time + 0.001);
  followPlayback = true;
  updatePlaybackHighlight();
}
reader.onclick = event => {
  if (window.getSelection()?.isCollapsed !== false) seekReader(event.target);
};
reader.onkeydown = event => {
  if (!event.target.matches('[data-time]') || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  seekReader(event.target);
};

function updatePlaybackHighlight(refresh = false) {
  const time = player.currentTime;
  const section = audioURL && followPlayback && !player.ended
    ? [...sections.values()].find(item => time >= item.start && time < item.end)
    : undefined;
  const word = section?.words?.find(item => time >= item.start && time < item.end);
  const changed = section !== highlightedSection || word !== highlightedWord;
  if (!changed && !refresh) return;
  highlightedSection = section;
  highlightedWord = word;
  if (!reader.hidden) {
    const active = readerWords.get(word);
    if (active !== activeReaderWord) {
      activeReaderWord?.classList.remove('active-word');
      active?.classList.add('active-word');
      activeReaderWord = active;
      if (active) {
        const top = active.getBoundingClientRect().top - reader.getBoundingClientRect().top;
        if (top < 8 || top > reader.clientHeight - 40) reader.scrollTop += top - 36;
      }
    }
    return;
  }
  const text = transcript.value;
  if (!section || section.offset === null ||
      text.slice(section.offset, section.offset + section.text.length) !== section.text) {
    highlight.hidden = true;
    highlight.replaceChildren();
    return;
  }
  if (section.words?.length && !word) {
    highlight.hidden = true;
    return;
  }
  const offset = section.offset + (word?.index ?? 0);
  const end = offset + (word?.length ?? section.text.length);
  const mark = document.createElement('mark');
  mark.textContent = text.slice(offset, end);
  highlight.replaceChildren(text.slice(0, offset), mark, text.slice(end));
  highlight.hidden = false;
  syncHighlightScroll();
  if (changed && document.activeElement !== transcript) {
    const top = mark.getBoundingClientRect().top - highlight.getBoundingClientRect().top;
    if (top < 8 || top > transcript.clientHeight * 0.65) {
      transcript.scrollTop += top - 12;
      syncHighlightScroll();
    }
  }
}

for (const event of ['play', 'timeupdate', 'seeking', 'seeked', 'ended']) {
  player.addEventListener(event, () => {
    if (event === 'play' || event === 'seeking') followPlayback = true;
    updatePlaybackHighlight();
  });
}
let highlightFrame;
player.addEventListener('playing', () => {
  cancelAnimationFrame(highlightFrame);
  function tick() {
    updatePlaybackHighlight();
    if (!player.paused && !player.ended) highlightFrame = requestAnimationFrame(tick);
  }
  tick();
});
transcript.addEventListener('scroll', syncHighlightScroll);

function resetRecheck() {
  el("word-changes").replaceChildren();
  recheckSuggestion = undefined;
  el('recheck-comparison').hidden = true;
  el('use-recheck').hidden = true;
  el('apply-status').textContent = '';
}

function updateQuality() {
  const panel = el('quality');
  const links = panel.querySelector('div');
  links.replaceChildren();
  let repeated = false;
  for (const [key, section] of sections) {
    if (section.offset === null) continue;
    const issue = inspectSection(section, sourceSamples);
    if (!issue) continue;
    repeated ||= hasLoop(section.text);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = clock(issue.time) + ' · ' + issue.reason;
    button.onclick = () => {
      if (el('submit').disabled) return;
      const picker = el('section');
      setReviewOpen(true);
      picker.value = key;
      picker.dispatchEvent(new Event('change'));
      player.currentTime = Math.max(0, issue.time - 3);
      player.play().catch(() => status('Press play to listen.', true));
      reviewPanel.scrollIntoView({ block: 'nearest' });
    };
    links.append(button);
  }
  panel.hidden = !links.childElementCount;
  panel.querySelector('p').textContent = repeated
    ? 'Repeated phrases may be inaccurate. Check the audio, especially if the speaker switches languages.'
    : 'Listen to check the wording.';
  if (completed) {
    const title = panel.hidden ? 'Transcript' : 'Check transcript';
    el('result-title').textContent = title;
    document.title = (panel.hidden ? 'Transcript ready' : title) + ' · Transcriber';
  }
}

function canReplace(section) {
  const field = el('text');
  return !field.readOnly && section.offset !== null &&
    field.value.slice(section.offset, section.offset + section.text.length) === section.text;
}

function updateApplyButton() {
  if (!recheckSuggestion) return;
  const available = canReplace(recheckSuggestion.section);
  el('use-recheck').hidden = !available;
  el('word-changes').hidden = !available;
  el('apply-status').textContent = available ? '' : 'This section was edited. Your edits are intact.';
}

el('text').addEventListener('input', ({ target }) => {
  const before = previousTranscript;
  const after = target.value;
  if (before === after) return;
  const length = Math.min(before.length, after.length);
  let prefix = 0;
  let suffix = 0;
  while (prefix < length && before[prefix] === after[prefix]) prefix++;
  while (suffix < length && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;

  // Widen the affected range when matching text makes the edit location ambiguous.
  const start = Math.min(prefix, before.length - suffix);
  const end = Math.max(prefix, before.length - suffix);
  const delta = after.length - before.length;
  for (const section of sections.values()) {
    if (section.offset === null) continue;
    if (section.offset >= end) section.offset += delta;
    else if (section.offset + section.text.length > start) section.offset = null;
  }
  previousTranscript = after;
  if (completed) updateQuality();
  updateApplyButton();
  updatePlaybackHighlight(true);
  refreshCaptionComparison();
});

function replaceSection(section, text, words) {
  const field = el('text');
  const end = section.offset + section.text.length;
  const delta = text.length - section.text.length;
  field.setRangeText(text, section.offset, end, 'preserve');
  previousTranscript = field.value;
  for (const other of sections.values()) {
    if (other.offset !== null && other.offset >= end) other.offset += delta;
  }
  section.text = text;
  section.words = words;
  updateQuality();
  section.option.text = sectionLabel(section);
  updatePlaybackHighlight(true);
  if (cleanedView) updateCleanup();
  renderReader();
}

function showChanges() {
  const list = el('word-changes');
  list.replaceChildren();
  const { section, text, words } = recheckSuggestion;
  for (const change of recheckChanges(section, text)) {
    const { start, end, old, from, to, replacement } = change;
    const button = document.createElement('button');
    button.className = 'secondary';
    button.textContent = old ? old + ' → ' + replacement : 'Add “' + replacement + '”';
    button.onclick = () => {
      if (!canReplace(section) || section !== recheckSuggestion?.section) return;
      const prefix = !old && start === section.text.length ? ' ' : '';
      const insert = prefix + replacement + (!old && !prefix ? ' ' : '');
      const delta = insert.length - (end - start);
      const before = section.words.filter(w => w.index + w.length <= start);
      const after = section.words.filter(w => w.index >= end).map(w => ({ ...w, index: w.index + delta }));
      const added = words.filter(w => w.index >= from && w.index < to).map(w => ({
        ...w, index: w.index - from + start + prefix.length, length: Math.min(w.length, to - w.index),
        start: Math.max(w.start, before.at(-1)?.end ?? section.start),
        end: Math.min(w.end, after[0]?.start ?? section.end),
      })).filter(w => w.end > w.start);
      replaceSection(section, section.text.slice(0, start) + insert + section.text.slice(end),
        [...before, ...added, ...after]);
      el('first-pass').textContent = section.text;
      el('apply-status').textContent = 'Wording updated.';
      showChanges();
    };
    list.append(button);
  }
}

el('use-recheck').onclick = () => {
  if (!recheckSuggestion) return;
  const { section, text, words } = recheckSuggestion;
  if (!canReplace(section)) {
    updateApplyButton();
    return;
  }
  replaceSection(section, text, words);
  el("word-changes").replaceChildren();
  recheckSuggestion = undefined;
  el('use-recheck').hidden = true;
  el('apply-status').textContent = 'Section updated.';
  refreshCaptionComparison();
};

function updateCaptionButton() {
  const selected = completed && sections.has(el('section').value);
  const method = reviewMethod.value;
  const busy = el('submit').disabled;
  el('review-tools').hidden = !selected;
  reviewMethod.options[1].hidden = reviewMethod.options[1].disabled = !captionPlaylist;
  reviewMethod.options[2].hidden = reviewMethod.options[2].disabled = !scanVideoURL;
  reviewMethod.disabled = busy;
  el('recheck').hidden = el('recheck-size').hidden = !selected || method !== 'audio';
  compareCaptions.hidden = method !== 'source';
  compareCaptions.disabled = !selected || busy || !!captionRequest;
  el('scan-captions-controls').hidden = el('scan-size').hidden = !selected || method !== 'screen';
  scanButton.disabled = !selected || busy || !!scanRequest;
  scanPosition.disabled = !!scanRequest;
}

reviewMethod.onchange = () => {
  scanRequest?.abort();
  captionRequest?.abort();
  scanRequest = captionRequest = screenComparison = undefined;
  captionPanel.hidden = true;
  captionList.replaceChildren();
  resetRecheck();
  updateCaptionButton();
};

function setReviewOpen(open) {
  reviewPanel.hidden = !open;
  reviewToggle.setAttribute('aria-expanded', String(open));
}

el('close-review').onclick = () => {
  setReviewOpen(false);
  reviewToggle.focus();
};
reviewPanel.onkeydown = event => {
  if (event.key === 'Escape') el('close-review').click();
};
reviewToggle.onclick = () => {
  const open = reviewPanel.hidden;
  setReviewOpen(open);
  if (!open) return;
  el('review-title').focus({ preventScroll: true });
  reviewPanel.scrollIntoView({ block: 'nearest' });
  const picker = el('section');
  if (!picker.value) {
    const time = player.currentTime;
    const selected = [...sections.entries()].findLast(([, section]) => section.start <= time);
    picker.value = selected?.[0] ?? picker.options[1]?.value ?? '';
    picker.dispatchEvent(new Event('change'));
  }
};

function refreshCaptionComparison() {
  if (!captionPanel.hidden && ((reviewMethod.value === 'screen' && screenComparison) ||
    (reviewMethod.value === 'source' && captionTrack))) renderCaptionComparison();
}

function renderCaptionComparison(focus = false) {
  if (focus) (screenComparison ? scanButton : compareCaptions).focus();
  captionList.replaceChildren();
  const section = sections.get(el('section').value);
  if (!section) {
    captionStatus.textContent = 'Choose a section to compare.';
    return;
  }
  if (!canReplace(section)) {
    captionStatus.textContent = 'This section has manual edits. Compare captions on an unchanged section.';
    return;
  }
  if (screenComparison && section !== screenComparison.section) {
    captionStatus.textContent = 'Scan this section to compare its on-screen captions.';
    return;
  }
  const differences = captionDifferences(section, (screenComparison ?? captionTrack).cues, !!screenComparison);
  if (!differences?.length) {
    captionStatus.textContent = differences ? 'No wording differences in this section.' : 'No comparable English captions for this section.';
    return;
  }
  captionStatus.textContent = screenComparison ? 'Read from video frames. Listen before replacing.' :
    captionTrack.automatic ? 'Auto-generated by X. Listen before replacing.' : 'Captions from X. Listen before replacing.';
  for (const { start, end, time, old, caption } of differences) {
    const row = document.createElement('li');
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'secondary';
    jump.textContent = clock(time);
    jump.setAttribute('aria-label', 'Seek to ' + clock(time));
    jump.onclick = () => seekTo(time);
    const wording = document.createElement('div');
    for (const [label, value] of [['Transcript', old], [screenComparison ? 'On-screen caption' : 'Source caption', caption]]) {
      const line = document.createElement('p');
      const name = document.createElement('strong');
      name.textContent = label + ' ';
      line.append(name, value || '—');
      wording.append(line);
    }
    row.append(jump, wording);
    if (old && caption) {
      const replace = document.createElement('button');
      replace.type = 'button';
      replace.className = 'secondary';
      replace.textContent = 'Use caption';
      replace.onclick = () => {
        if (!canReplace(section) || section !== sections.get(el('section').value)) return;
        const delta = caption.length - (end - start);
        const words = section.words.flatMap(word => {
          if (word.index + word.length <= start) return [word];
          return word.index >= end ? [{ ...word, index: word.index + delta }] : [];
        });
        replaceSection(section, section.text.slice(0, start) + caption + section.text.slice(end), words);
        resetRecheck();
        renderCaptionComparison(true);
      };
      row.append(replace);
    }
    captionList.append(row);
  }
}

compareCaptions.onclick = async () => {
  scanRequest?.abort();
  screenComparison = undefined;
  captionPanel.hidden = false;
  captionList.replaceChildren();
  if (captionTrack) {
    renderCaptionComparison();
    return;
  }
  const request = new AbortController();
  captionRequest = request;
  updateCaptionButton();
  captionStatus.textContent = 'Loading source captions…';
  try {
    const track = await fetchSourceCaptions(captionPlaylist, AbortSignal.any([request.signal, AbortSignal.timeout(15000)]));
    if (captionRequest !== request) return;
    captionTrack = track;
    renderCaptionComparison();
  } catch {
    if (captionRequest === request) captionStatus.textContent = 'Could not load source captions. Try again.';
  } finally {
    if (captionRequest === request) {
      captionRequest = undefined;
      updateCaptionButton();
    }
  }
};

scanButton.onclick = async () => {
  const section = sections.get(el('section').value);
  if (!section || !scanVideoURL) return;
  captionRequest?.abort();
  captionRequest = undefined;
  if (!canReplace(section)) {
    captionPanel.hidden = false;
    captionList.replaceChildren();
    captionStatus.textContent = 'This section has manual edits. Scan an unchanged section.';
    updateCaptionButton();
    return;
  }
  screenComparison = undefined;
  const request = new AbortController();
  scanRequest = request;
  updateCaptionButton();
  captionPanel.hidden = false;
  captionList.replaceChildren();
  captionStatus.textContent = 'Preparing on-screen scan…';
  try {
    const { scanScreenCaptions } = await import('./screen-captions.mjs');
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90000)]);
    const cues = await scanScreenCaptions(scanVideoURL, section, scanPosition.value, signal, progress => {
      if (scanRequest === request && !request.signal.aborted) captionStatus.textContent = `Scanning selected section… ${progress}%`;
    });
    if (scanRequest !== request || request.signal.aborted) return;
    screenComparison = { section, cues };
    renderCaptionComparison();
  } catch (error) {
    if (!request.signal.aborted) captionStatus.textContent = error.message || 'Could not scan this section. Try again.';
  } finally {
    if (scanRequest === request) {
      scanRequest = undefined;
      updateCaptionButton();
    }
  }
};

function resetPlayback() {
  el('quality').hidden = true;
  scanRequest?.abort();
  scanRequest = screenComparison = undefined;
  if (scanVideoURL) URL.revokeObjectURL(scanVideoURL);
  scanVideoURL = undefined;
  captionRequest?.abort();
  captionRequest = captionTrack = captionPlaylist = undefined;
  reviewMethod.value = 'audio';
  captionPanel.hidden = true;
  captionList.replaceChildren();
  updateCaptionButton();
  const player = el('source-audio');
  player.pause();
  player.removeAttribute('src');
  player.load();
  if (audioURL) URL.revokeObjectURL(audioURL);
  audioURL = undefined;
  followPlayback = false;
  sourceSamples = undefined;
  sections.clear();
  previousTranscript = '';
  updatePlaybackHighlight(true);
  el('replay').hidden = true;
  setReviewOpen(false);
  reviewToggle.hidden = true;
  resetRecheck();
  el('recheck').disabled = true;
  el('play-section').disabled = true;
  el('section').length = 1;
  el('section').value = '';
}
function drawSignal(samples) {
  const canvas = el('signal');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const step = Math.ceil(samples.length / 150);
  const peaks = [];
  for (let start = 0; start < samples.length; start += step) {
    let energy = 0;
    for (let i = start; i < Math.min(samples.length, start + step); i++) {
      energy += samples[i] * samples[i];
    }
    peaks.push(Math.sqrt(energy / Math.min(step, samples.length - start)));
  }
  const max = Math.max(0.001, ...peaks);
  ctx.fillStyle = '#8173de';
  peaks.forEach((peak, index) => {
    const height = Math.max(4, 84 * peak / max);
    ctx.fillRect(index * 8, (90 - height) / 2, 5, height);
  });
}
function playbackAudio(samples) {
  drawSignal(samples);
  // Reuse the exact mono audio sent to Whisper, without retaining the video.
  const wav = new ArrayBuffer(44 + samples.length * 2);
  const header = new DataView(wav);
  for (const [offset, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
    for (let i = 0; i < tag.length; i++) header.setUint8(offset + i, tag.charCodeAt(i));
  }
  for (const [offset, value] of [[4, wav.byteLength - 8], [16, 16], [24, 16000], [28, 32000], [40, wav.byteLength - 44]]) {
    header.setUint32(offset, value, true);
  }
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) {
    header.setUint16(offset, value, true);
  }
  for (let i = 0; i < samples.length; i++) {
    header.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  }
  audioURL = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  el('source-audio').src = audioURL;
  player.playbackRate = Number(speed.value);
  el('replay').hidden = false;
}
el('section').onchange = event => {
  const value = event.target.value;
  const recheck = el('recheck');
  recheck.disabled = transcript.readOnly || el('submit').disabled || !sections.has(value);
  el('play-section').disabled = !sections.has(value);
  resetRecheck();
  if (screenComparison && screenComparison.section !== sections.get(value)) {
    screenComparison = undefined;
    captionPanel.hidden = true;
    captionList.replaceChildren();
  }
  updateCaptionButton();
  if (scanRequest) {
    scanRequest.abort();
    scanRequest = undefined;
    captionStatus.textContent = 'Scan this section to compare its on-screen captions.';
    updateCaptionButton();
  } else refreshCaptionComparison();
};
el('play-section').onclick = async () => {
  const value = el('section').value;
  if (value === '') return;
  const player = el('source-audio');
  player.currentTime = Math.max(0, Number(value) - 3);
  try { await player.play(); } catch { /* The native play control remains available. */ }
};
function sectionLabel(section) {
  const seconds = Math.floor(section.start);
  const stamp = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const preview = section.text.length > 58 ? section.text.slice(0, 58) + '…' : section.text;
  return stamp + ' · ' + preview;
}
function addSection(section, offset) {
  const key = String(section.start);
  const option = new Option(sectionLabel(section), key);
  sections.set(key, { ...section, offset, option });
  el('section').add(option);
}
function status(message, error = false) {
  if (el('status').textContent !== message) el('status').textContent = message;
  el('status').toggleAttribute('data-error', error);
}
let elapsedTimer;
function clock(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
function jobProgress(message, fraction) {
  status(message);
  const bar = el('job-progress');
  if (Number.isFinite(fraction)) bar.value = Math.max(0, Math.min(1, fraction));
  else bar.removeAttribute('value');
}
function startJob(message, title) {
  const started = performance.now();
  const update = () => { el('elapsed').textContent = clock((performance.now() - started) / 1000); };
  el('job-status').hidden = false;
  el('job-status').dataset.state = 'working';
  el('link').readOnly = true;
  el('new-transcript').disabled = true;
  el('elapsed').hidden = false;
  el('job-progress').hidden = false;
  document.title = title + ' · Transcriber';
  jobProgress(message);
  update();
  elapsedTimer = setInterval(update, 250);
}
function finishJob(message, state) {
  clearInterval(elapsedTimer);
  el('link').readOnly = false;
  el('new-transcript').disabled = false;
  el('elapsed').hidden = true;
  el('job-progress').hidden = true;
  el('job-status').dataset.state = state;
  status(message, state === 'error');
  document.title = (state === 'error' ? 'Needs attention' : message) + ' · Transcriber';
}
async function samplesFrom(buffer) {
  // Keep the decode path independent of the current speaker or headset.
  const context = new AudioContext({ sampleRate: 48000 });
  try {
    const audio = await context.decodeAudioData(buffer).catch(() => {
      throw new Error('Could not read the audio. Try an MP3, WAV, or MP4 with sound.');
    });
    if (audio.duration > 301) throw new Error('Choose a clip up to 5 minutes long.');
    const mono = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000);
    const source = mono.createBufferSource();
    source.buffer = audio;
    source.connect(mono.destination);
    source.start();
    return (await mono.startRendering()).getChannelData(0);
  } finally {
    await context.close();
  }
}
function transcribe(samples, onPartial, quality = false) {
  worker ??= new Worker('/asr.mjs', { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.status) jobProgress(data.status, data.fraction);
      else if (Number.isFinite(data.processed) && data.duration > 0) {
        jobProgress(`Transcribing · ${clock(data.processed)} of ${clock(data.duration)} processed`, data.processed / data.duration);
      }
      else if (data.partial) onPartial(data.partial, data.section);
      else if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      reject(new Error('Could not load the browser model. Check your connection and try again.'));
    };
    worker.postMessage({ samples, quality }, [samples.buffer]);
  });
}
el('recheck').onclick = async () => {
  const picker = el('section');
  const section = sections.get(picker.value);
  const button = el('recheck');
  const submit = el('submit');
  const file = el('local-file');
  if (!sourceSamples || !section || button.disabled || submit.disabled) return;
  button.disabled = submit.disabled = file.disabled = picker.disabled = true;
  fileButton.disabled = el('demo').disabled = true;
  updateCaptionButton();
  resetRecheck();
  el('first-pass').textContent = section.text;
  el('second-pass').textContent = 'Rechecking…';
  el('recheck-comparison').hidden = false;
  startJob('Preparing the section…', 'Rechecking');
  try {
    const start = Math.round(section.start * 16000);
    const end = Math.round(section.end * 16000);
    const { text, words } = await transcribe(sourceSamples.slice(start, end), () => {}, true);
    if (!text) throw new Error('No speech was transcribed in this section.');
    el('second-pass').textContent = text;
    if (hasLoop(text)) {
      el('second-pass').textContent = 'The recheck also repeated itself. Replay the audio or compare captions.';
      finishJob('Check transcript', 'ready');
      return;
    }
    if (hasLoop(section.text)) {
      el('apply-status').textContent = 'Compare only. Repeated text can indicate speech the English model cannot follow.';
      finishJob('Check transcript', 'ready');
      return;
    }
    if (text !== section.text) {
      const alignedWords = words.map(word => ({
        ...word, start: section.start + word.start, end: section.start + word.end,
      }));
      recheckSuggestion = { section, text, words: alignedWords };
      showChanges();
      updateApplyButton();
    }
    finishJob('Recheck ready', 'ready');
  } catch (error) {
    el('second-pass').textContent = 'Recheck unavailable. Replay the original section or try again.';
    finishJob(error.message || 'Could not recheck this section.', 'error');
  } finally {
    button.disabled = submit.disabled = file.disabled = picker.disabled = false;
    fileButton.disabled = el('demo').disabled = false;
    updateCaptionButton();
  }
};
el('demo').onclick = () => {
  if (el('submit').disabled) return;
  el('link').value = demo;
  void runTranscription();
};
function updateCleanup() {
  const boundaries = [];
  let previousEnd = Infinity;
  for (const section of sections.values()) {
    if (!canReplace(section)) {
      previousEnd = Infinity;
      continue;
    }
    for (const [index, word] of section.words.entries()) {
      boundaries.push({
        offset: section.offset + word.index,
        pause: word.start - previousEnd,
        sectionStart: index === 0,
      });
      previousEnd = word.end;
    }
  }
  cleanedText = cleanTranscript(transcript.value, boundaries);
  el('cleanup-status').hidden = true;
};
function showCleaned(show) {
  cleanedView = show;
  editing = false;
  updateTranscriptView();
}
function updateTranscriptView() {
  for (const button of [el('copy'), el('copy-cleaned')]) {
    clearTimeout(button.resetCopy);
    delete button.dataset.copied;
  }
  const show = cleanedView;
  if (show) updateCleanup();
  el('copy-cleaned').hidden = !show;
  el('copy').hidden = show;
  reader.hidden = !completed || editing;

  el('transcript-editor').hidden = !reader.hidden;
  editButton.hidden = !completed || show;
  editButton.querySelector('span').textContent = editing ? 'Done' : 'Edit';
  editButton.title = editButton.ariaLabel = editing ? 'Done' : 'Edit';
  editButton.toggleAttribute('data-editing', editing);
  el('show-original').setAttribute('aria-pressed', String(!show));
  el('show-cleaned').setAttribute('aria-pressed', String(show));
  el('copy-status').hidden = el('cleanup-status').hidden = true;
  if (reader.hidden) updatePlaybackHighlight(true);
  else renderReader();
}
editButton.onclick = () => {
  editing = !editing;
  updateTranscriptView();
  if (editing) transcript.focus();
};
el('show-original').onclick = () => showCleaned(false);
el('show-cleaned').onclick = () => showCleaned(true);
el('new-transcript').onclick = () => {
  player.pause();
  el('result').hidden = el('job-status').hidden = true;
  el('back-transcript').hidden = false;
  document.title = 'Transcriber';
  document.querySelector('main').classList.remove('source-collapsed');
  el('new-transcript').hidden = true;
  el('link').value = '';
  el('link').focus();
};
el('back-transcript').onclick = () => {
  document.querySelector('main').classList.add('source-collapsed');
  el('back-transcript').hidden = true;
  el('new-transcript').hidden = el('result').hidden = false;
  updateQuality();
  el('result-title').focus();
};
async function copyText(text, feedback) {
  feedback.hidden = false;
  feedback.removeAttribute('data-fallback');
  try {
    await navigator.clipboard.writeText(text);
    feedback.textContent = 'Copied.';
    const button = feedback.id === 'copy-status' ? el('copy') : el('copy-cleaned');
    button.dataset.copied = '';
    clearTimeout(button.resetCopy);
    button.resetCopy = setTimeout(() => delete button.dataset.copied, 1600);
    if (completed && !copiedCurrentTranscript) {
      copiedCurrentTranscript = true;
      transcriptCopied();
    }
  }
  catch {
    if (reader.hidden) transcript.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(reader);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    feedback.dataset.fallback = '';
    feedback.textContent = 'Transcript selected. Use your browser’s copy command.';
  }
}
el('copy').onclick = () => copyText(transcript.value, el('copy-status'));
el('copy-cleaned').onclick = () => copyText(cleanedText, el('cleanup-status'));
async function runTranscription(file) {
  const submit = el('submit');
  if (submit.disabled) return;
  submit.disabled = true;
  el('local-file').disabled = true;
  fileButton.disabled = el('demo').disabled = true;
  let offerFallback = !file;
  el('back-transcript').hidden = true;
  const result = el('result');
  const field = el('text');
  const heading = el('result-title');
  resetPlayback();
  cleanup.hidden = true;
  completed = false;
  copiedCurrentTranscript = false;
  showCleaned(false);
  cleanedText = '';
  el('copy-status').hidden = true;
  el('copy-status').textContent = '';
  result.hidden = true;
  field.value = '';
  field.readOnly = true;
  el('copy').disabled = true;
  heading.textContent = 'Transcript';
  for (const key of ['source', 'mediaMs', 'audioMs', 'firstTextMs', 'totalMs']) delete result.dataset[key];
  const start = performance.now();
  startJob(file ? 'Reading the file on your device…' : 'Getting video audio…', 'Transcribing');
  try {
    let buffer, source;
    if (file) {
      if (!file.size || file.size > 30 * 1024 * 1024) {
        throw new Error('Choose a nonempty audio or video file up to 30 MiB.');
      }
      buffer = await file.arrayBuffer();
      source = 'file';
    } else {
      const media = await fetchPublicMedia(el('link').value.trim(), jobProgress);
      if (media.tooLong) throw new Error('Choose a clip up to 5 minutes long.');
      ({ buffer, source } = media);
      captionPlaylist = media.captionPlaylist;
    }
    result.dataset.mediaMs = Math.round(performance.now() - start);
    jobProgress('Preparing the audio…');
    if (/^video\//.test(file?.type ?? '') || /\.(mp4|mov|webm)$/i.test(file?.name ?? '') ||
        (!file && ['x', 'direct', 'cloudflare', 'instagram'].includes(source))) {
      scanVideoURL = URL.createObjectURL(file ?? new Blob([buffer], { type: 'video/mp4' }));
    }
    const samples = await samplesFrom(buffer);
    result.dataset.audioMs = Math.round(performance.now() - start);
    offerFallback = false;
    playbackAudio(samples);
    sourceSamples = samples.slice();
    const { text } = await transcribe(samples, (partial, section) => {
      if (section) addSection(section, partial.length - section.text.length);
      result.dataset.firstTextMs ??= Math.round(performance.now() - start);
      heading.textContent = 'Draft transcript';
      field.value = partial;
      previousTranscript = field.value;
      if (!player.paused || player.currentTime > 0) updatePlaybackHighlight(true);
      result.hidden = false;
    });
    if (!text) throw new Error('No speech was transcribed.');
    field.value = text;
    previousTranscript = field.value;
    updatePlaybackHighlight(true);
    field.readOnly = false;
    cleanup.hidden = false;
    completed = true;
    updateTranscriptView();
    el('copy').disabled = false;
    heading.textContent = 'Transcript';
    result.dataset.source = source;
    result.dataset.totalMs = Math.round(performance.now() - start);
    result.hidden = false;
    updateQuality();
    finishJob(el('quality').hidden ? 'Transcript ready' : 'Check transcript', 'ready');
    transcriptFinished();
    document.querySelector('main').classList.add('source-collapsed');
    el('new-transcript').hidden = false;
    if (document.activeElement === document.body) heading.focus({ preventScroll: true });
  } catch (error) {
    if (!result.hidden) {
      heading.textContent = 'Partial transcript';
      el('copy').disabled = false;
    }
    const message = error.message || 'Transcription failed. Try again.';
    finishJob(offerFallback && !file && !/file/i.test(message) ? message + ' You can also choose a saved file.' : message, 'error');
  } finally {
    submit.disabled = false;
    el('local-file').disabled = false;
    fileButton.disabled = el('demo').disabled = false;
    reviewToggle.hidden = !completed || sections.size === 0;
    el('recheck').disabled = field.readOnly || !sections.has(el('section').value);
    updateCaptionButton();
  }
}
document.querySelector('form').onsubmit = event => {
  event.preventDefault();
  void runTranscription();
};
el('local-file').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) void runTranscription(file);
};
