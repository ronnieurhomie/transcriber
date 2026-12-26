const hosts = ['www.tiktok.com', 'tiktok.com'];
const maxBytes = 30 * 1024 * 1024;

export function normalizeTikTok(input) {
  let url;
  try { url = new URL(input); }
  catch { throw new Error('Paste a full public TikTok video URL.'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new Error('Paste a public TikTok, Instagram Reel or X link.');
  }
  const match = url.pathname.match(/^\/@[a-zA-Z0-9._]+\/video\/(\d{15,22})\/?$/);
  if (hosts.includes(url.hostname) && match) {
    return { url: 'https://www.tiktok.com' + url.pathname.replace(/\/$/, ''), id: match[1] };
  }
  const shortPath = ['vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname)
    ? /^\/[a-zA-Z0-9]{5,20}\/?$/ : /^\/t\/[a-zA-Z0-9]{5,20}\/?$/;
  if ([...hosts, 'vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname) && shortPath.test(url.pathname)) {
    return { url: url.origin + url.pathname };
  }
  throw new Error('Paste a public TikTok, Instagram Reel or X link.');
}

function isTikTokCDN(url) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    /^(?:[a-z0-9-]+\.)*tiktokcdn(?:-us|-eu)?\.com$/.test(url.hostname);
}

async function readMedia(response) {
  const length = Number(response.headers.get('content-length'));
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok || !response.body ||
      !['video/mp4', 'audio/mp4', 'audio/mpeg', 'application/octet-stream'].includes(type)) {
    await response.body?.cancel();
    throw new Error('The public media source is unavailable.');
  }
  if (length > maxBytes) {
    await response.body.cancel();
    throw new Error('This prototype supports media up to 30 MiB.');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('This prototype supports media up to 30 MiB.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Blob(chunks).arrayBuffer();
}

async function fetchXMedia(post) {
  const match = post.pathname.match(/^\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/(\d{1,22})\/?$/i);
  if (post.protocol !== 'https:' || post.port || post.username || post.password || !match) {
    throw new Error('Paste a full public X post link.');
  }
  const options = {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(20000),
  };
  const resolution = await fetch('https://api.fxtwitter.com/status/' + match[1], options).catch(() => null);
  if (!resolution?.ok) throw new Error('Could not retrieve this X post. Try a public post or choose a saved file.');
  const { tweet } = await resolution.json();
  if (String(tweet?.id) !== match[1]) throw new Error('Could not verify this X post.');
  const video = tweet.media?.videos?.find(item => item.type === 'video');
  if (!video) throw new Error('This X post has no playable video. Try another post or choose a saved file.');
  if (Number(video.duration) > 300) return { tooLong: true };
  const variants = (video.variants ?? []).filter(item => item.content_type === 'video/mp4');
  const captionPlaylist = video.variants?.find(item => typeof item.url === 'string' &&
    /\.m3u8(?:\?|$)/.test(item.url))?.url;
  variants.sort((a, b) => Number(a.bitrate) - Number(b.bitrate));
  for (const raw of new Set([...variants.map(item => item.url), video.url])) {
    if (typeof raw !== 'string') continue;
    let media;
    try { media = new URL(raw); } catch { continue; }
    if (media?.origin !== 'https://video.twimg.com' || media.username || media.password) continue;
    try {
      return { buffer: await readMedia(await fetch(media, options)), source: 'x', captionPlaylist };
    } catch (error) {
      if (error.message.includes('30 MiB')) throw error;
    }
  }
  throw new Error('Could not download this X video. Choose a saved file to transcribe it.');
}

async function downloadReel(video, progress) {
  const chunks = [];
  let received = 0, total = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    let timer;
    const resetTimeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 25000);
    };
    const resume = received > 0 && total > received;
    try {
      resetTimeout();
      const response = await fetch(video, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: resume ? { Range: 'bytes=' + received + '-' } : {},
        signal: controller.signal,
      });
      if (!response.body || !['video/mp4', 'application/octet-stream'].includes(
        response.headers.get('content-type')?.split(';')[0])) break;
      const length = Number(response.headers.get('content-length'));
      if (response.status === 200) {
        chunks.length = received = 0;
        total = length;
      } else if (!resume || response.status !== 206 || received + length !== total) {
        break;
      }
      if (total > maxBytes) break;
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > maxBytes) break;
        chunks.push(value);
        resetTimeout();
        const fraction = total ? received / total : undefined;
        progress?.(total ? 'Downloading Reel · ' + Math.floor(fraction * 100) + '%' : 'Downloading Reel…', fraction);
      }
      if (received > maxBytes) break;
      if (received && (!total || received === total)) return new Blob(chunks).arrayBuffer();
    } catch {
      // A stalled connection can resume at the last complete byte.
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    if (!attempt) progress?.('Reconnecting to Instagram…');
  }
  if (total > maxBytes || received > maxBytes) throw new Error('This Reel exceeds the 30 MiB limit.');
  throw new Error('Instagram interrupted the download. Try again.');
}

export async function fetchPublicMedia(input, progress) {
  let post;
  try { post = new URL(input); }
  catch { throw new Error('Paste a public TikTok, Instagram Reel or X link.'); }
  if (['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(post.hostname)) {
    return fetchXMedia(post);
  }
  if (['www.instagram.com', 'instagram.com'].includes(post.hostname)) {
    if (post.protocol !== 'https:' || post.port || post.username || post.password ||
        !/^\/reels?\/[\w-]{6,20}\/?$/.test(post.pathname)) {
      throw new Error('Paste a public Instagram Reel link.');
    }
    const response = await fetch('/api/media', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: post.origin + post.pathname }), signal: AbortSignal.timeout(28000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    const video = new URL(data.video);
    if (video.protocol !== 'https:' || video.port || video.username || video.password ||
        !/^(?:[a-z0-9-]+\.)+(?:cdninstagram\.com|fna\.fbcdn\.net|xx\.fbcdn\.net)$/.test(video.hostname)) throw new Error('Unsupported Instagram video.');
    return { buffer: await downloadReel(video, progress), source: 'instagram' };
  }
  if (['rednote.com', 'xiaohongshu.com', 'xhslink.com'].includes(post.hostname.replace(/^www\./, ''))) {
    throw new Error('For RedNote, choose a saved video file or screen recording.');
  }
  const { url, id } = normalizeTikTok(input);
  const resolver = new URL('https://www.tikwm.com/api/');
  resolver.searchParams.set('url', url);
  try {
    const options = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20000) };
    const resolution = await fetch(resolver, options);
    if (!resolution.ok) throw new Error('The free resolver is unavailable.');
    const { code, data } = await resolution.json();
    if (code !== 0 || !/^\d{15,22}$/.test(data?.id || '') || (id && data.id !== id)) {
      throw new Error('The free resolver did not return this video.');
    }
    if (Number(data.duration) > 300) return { tooLong: true };
    let lastError;
    for (const candidate of new Set([data.play, data.wmplay])) {
      if (!candidate) continue;
      try {
        const cdn = new URL(candidate);
        if (!isTikTokCDN(cdn)) continue;
        return { buffer: await readMedia(await fetch(cdn, options)), source: 'direct' };
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error('The free resolver found no supported media.');
  } catch {
    if (!id) throw new Error('Could not open this short link. Open it on TikTok and paste the full video URL.');
    // Try the existing Cloudflare public playback path if the resolver is unavailable.
  }
  const response = await fetch('/api/media', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }), signal: AbortSignal.timeout(26000),
  });
  if (!response.ok) throw new Error((await response.json()).error);
  return { buffer: await readMedia(response), source: 'cloudflare' };
}
