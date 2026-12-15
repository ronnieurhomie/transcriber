const sentenceBreaks = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'sentence' })
  : null;

function restorePunctuation(text, boundaries) {
  const edits = [];
  for (const { offset, pause, sectionStart } of boundaries) {
    const before = text.slice(Math.max(0, offset - 100), offset);
    const after = text.slice(offset, offset + 100);
    if (!/[ \t]$/.test(before)) continue;
    const left = before.trimEnd();
    const end = offset - (before.length - left.length);

    // Whisper sometimes adds a period where an audio section cuts off a phrase.
    if (sectionStart && pause < 0.5 && /\b[\p{L}]+ing\.$/u.test(left) &&
        /^(?:on|with|in|at|for)\s+(?:(?:[\p{L}\p{N}'’-]+)\s+){0,3}[\p{L}\p{N}'’-]+\.(?=\s|$)/u.test(after)) {
      edits.push([end - 1, end, '']);
      continue;
    }
    if (!/[\p{L}\p{N}]$/u.test(left)) continue;

    const clause = left.split(/[.!?]/).at(-1);
    const startsPlan = /\b(?:you(?:'|’)re|we(?:'|’)re) (?:going to|gonna)\b/i;
    let mark;
    if (/\b(?:here(?:'|’)s what(?: I want)? you to do|what (?:I want|you need) to do)$/i.test(left) &&
        /^you(?:'|’)re (?:going to|gonna)\b/i.test(after)) {
      mark = ':';
    } else if (/^(?:Okay|Anyway),\s+[\p{Lu}]/u.test(after) ||
        (pause >= 0.45 && /^(?:Now|Meanwhile|For example),\s/u.test(after)) ||
        (/^(?:You(?:'|’)re|We(?:'|’)re) (?:going to|gonna)\b/u.test(after) &&
          startsPlan.test(clause))) {
      mark = '.';
    } else if (/^forget (?:about )?that\b/i.test(after) &&
        /\b(?:about|said|buy|use|try|put|get|do)\b/i.test(clause) &&
        !/\b(?:don't|don’t|never|to|not|you)\s*$/i.test(clause)) {
      mark = ' —';
    } else if (/^you(?:'|’)re (?:going to|gonna)\b/u.test(after) &&
        startsPlan.test(clause) &&
        !/\b(?:and|or|but|if|because|when|that|know|think|said|say|hope|guess|sure)\s*$/i.test(clause)) {
      mark = ';';
    }
    if (mark) edits.push([end, end, mark]);
  }
  for (const [start, end, mark] of edits.reverse()) text = text.slice(0, start) + mark + text.slice(end);
  return text;
}

export function cleanTranscript(text, boundaries = []) {
  text = restorePunctuation(text, boundaries);
  return text.split(/\n[ \t]*\n+/).map(block => {
    const spaced = block.trim().replace(/[ \t]+([,!?])(?=\s|$)/g, '$1');
    if (!sentenceBreaks) return spaced;
    const paragraphs = [];
    let start = 0;
    let count = 0;
    for (const { index, segment } of sentenceBreaks.segment(spaced)) {
      const end = index + segment.length;
      if (!/\s$/.test(segment) || !/[.!?]["'”’)]*\s+$/u.test(segment)) continue;
      count++;
      if (count === 3 || (count === 2 && end - start >= 260)) {
        paragraphs.push(spaced.slice(start, end).trim());
        start = end;
        count = 0;
      }
    }
    if (start < spaced.length) paragraphs.push(spaced.slice(start).trim());
    return paragraphs.join('\n\n');
  }).join('\n\n');
}
