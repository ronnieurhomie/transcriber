// An in-memory ID deduplicates updates from one page. It is never persisted.
const id = globalThis.crypto?.randomUUID?.();
const referrer = document.referrer ? new URL(document.referrer).hostname : '';
const from = /^(?:t\.co|(?:www\.|mobile\.)?(?:x|twitter)\.com)$/i.test(referrer) ? 'X' :
  /^(?:www\.)?google\.[a-z.]+$/i.test(referrer) ? 'Google' :
  referrer === location.hostname ? 'Internal' : referrer ? 'Other referral' : 'Direct / unknown';
let activeSince = document.hidden ? null : performance.now();
let elapsed = 0;
let finished = 0;
let copied = 0;
let lastSent = '';

function send() {
  if (!id || navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  const seconds = Math.min(14400, Math.floor((elapsed +
    (activeSince === null ? 0 : performance.now() - activeSince)) / 1000));
  const body = JSON.stringify({ id, source: from, seconds, finished, copied });
  if (body === lastSent) return;
  lastSent = body;
  void fetch('/api/usage', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    credentials: 'omit', referrerPolicy: 'no-referrer', body, keepalive: true,
  }).then(response => {
    if (!response.ok && lastSent === body) lastSent = '';
  }).catch(() => { if (lastSent === body) lastSent = ''; });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && activeSince !== null) {
    elapsed += performance.now() - activeSince;
    activeSince = null;
    send();
  } else if (!document.hidden && activeSince === null) {
    activeSince = performance.now();
  }
});
window.addEventListener('pagehide', send);
setInterval(() => { if (!document.hidden) send(); }, 60000);
send();

export function transcriptFinished() {
  finished++;
  send();
}

export function transcriptCopied() {
  copied++;
  send();
}
