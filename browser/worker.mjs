import { usageDashboard } from './analytics/dashboard.mjs';
import { collectUsage } from './analytics/collect.mjs';

// A fresh browser can request every model file at once.
const modelFiles = new Set([
  'config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'preprocessor_config.json', 'special_tokens_map.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
]);
const modelBase = 'https://huggingface.co/onnx-community/whisper-tiny.en/resolve/main/';
const wordModelBase = 'https://huggingface.co/onnx-community/whisper-tiny.en_timestamped/resolve/aeaa13760958b03fac5062f457d317d3319c3168/';
const smallModelBase = 'https://huggingface.co/onnx-community/whisper-small.en/resolve/482fb8ba081b6e906f92efe103622316b2a0cc69/';
const smallWordModelBase = 'https://huggingface.co/onnx-community/whisper-small.en_timestamped/resolve/8085393831131554ad978a4e438295a734d3d2c0/';
const modelRoutes = new Map([['words', wordModelBase], ['small', smallModelBase], ['small-words', smallWordModelBase]]);

function error(status, message, headers) {
  return Response.json({ error: message }, {
    status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

const videoPath = /^\/@[a-zA-Z0-9._]+\/video\/(\d{15,22})\/?$/;
const mediaHosts = new Set(['v16-webapp-prime.tiktok.com', 'v19-webapp-prime.tiktok.com', 'v16m.tiktokcdn-us.com', 'v19-web-newkey.tiktokcdn.com', 'v16-web-newkey.tiktokcdn.com', 'www.tiktok.com']);
const maxMediaBytes = 30 * 1024 * 1024;

async function readVideo(page, id) {
  // Read only TikTok's public page data. A login or unavailable page has no playable item.
  let video;
  const response = new HTMLRewriter().on('script#__UNIVERSAL_DATA_FOR_REHYDRATION__', {
    text(chunk) {
      video = (video || '') + chunk.text;
      if (video.length > 1024 * 1024) throw new Error('TikTok metadata exceeded its limit.');
    },
  }).transform(page);
  const reader = response.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error('TikTok page exceeded its limit.');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const detail = JSON.parse(video || '{}').__DEFAULT_SCOPE__?.['webapp.video-detail'];
  const item = detail?.itemInfo?.itemStruct;
  if (detail?.statusCode !== 0 || item?.id !== id || item.privateItem || !item.video) return null;
  return item.video;
}

async function publicMedia(link, id) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const options = { redirect: 'manual', signal: controller.signal, cache: 'no-store' };
    const page = await fetch('https://www.tiktok.com' + link.pathname, options);
    if (!page.ok) {
      await page.body?.cancel();
      return error(502, 'TikTok did not make this video available to the prototype.');
    }
    const video = await readVideo(page, id);
    if (!video) return error(422, 'TikTok did not provide playable media for this public link.');
    if (Number(video.duration) > 300) return error(413, 'This prototype supports videos up to 5 minutes.');
    const urls = [video.playAddr, ...(video.PlayAddrStruct?.UrlList || []), video.downloadAddr];
    const allowed = url => url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      mediaHosts.has(url.hostname) && (url.hostname !== 'www.tiktok.com' || url.pathname === '/aweme/v1/play/');
    const candidates = [...new Set(urls)].flatMap(raw => {
      try { const url = new URL(raw); return allowed(url) ? [url] : []; }
      catch { return []; }
    });
    for (const cdn of candidates.slice(0, 4)) {
      const headers = { referer: 'https://www.tiktok.com' + link.pathname };
      let media = await fetch(cdn.toString(), { ...options, headers });
      if ([301, 302, 303, 307, 308].includes(media.status)) {
        const location = media.headers.get('location');
        await media.body?.cancel();
        if (!location) continue;
        const target = new URL(location, cdn);
        if (!allowed(target) || target.hostname === 'www.tiktok.com') continue;
        media = await fetch(target.toString(), { ...options, headers });
      }
      const type = media.headers.get('content-type')?.split(';')[0];
      const bytes = Number(media.headers.get('content-length'));
      if (media.ok && media.body && ['video/mp4', 'audio/mp4', 'application/octet-stream'].includes(type) &&
          Number.isSafeInteger(bytes) && bytes > 0 && bytes <= maxMediaBytes) {
        return new Response(media.body, { headers: {
          'content-type': type, 'content-length': String(bytes), 'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        } });
      }
      await media.body?.cancel();
    }
    return error(502, 'TikTok did not make a usable media file available. Try another public video.');

  } catch {
    return error(502, 'TikTok media could not be retrieved. Try another public video.');
  } finally {
    clearTimeout(timer);
  }
}

async function instagramMedia(code) {
  const reel = await instagramEmbed(code, 'reel');
  return reel.ok ? reel : instagramEmbed(code, 'p');
}

async function instagramEmbed(code, path) {
  const failure = () => error(422, 'Instagram did not provide a public video. Choose a saved file.');
  try {
    const page = await fetch('https://www.instagram.com/' + path + '/' + code + '/embed/', {
      redirect: 'manual', signal: AbortSignal.timeout(12000), credentials: 'omit',
    });
    if (!page.ok || !page.body) return failure();
    const decoder = new TextDecoder();
    let html = '', size = 0;
    for await (const chunk of page.body) {
      size += chunk.length;
      if (size > 1500000) return failure();
      html += decoder.decode(chunk, { stream: true });
    }
    const data = html.replace(/\\+(["/])/g, '$1');
    const codes = new Set([...data.matchAll(/"shortcode":"([\w-]+)"/g)].map(m => m[1]));
    const videos = new Set([...data.matchAll(/"video_url":("[^"]+")/g)].map(m => m[1]));
    if (codes.size !== 1 || !codes.has(code) || videos.size !== 1) return failure();
    const media = new URL(JSON.parse([...videos][0]));
    if (media.protocol !== 'https:' || !/^(?:[a-z0-9-]+\.)+(?:cdninstagram\.com|fna\.fbcdn\.net|xx\.fbcdn\.net)$/.test(media.hostname) ||
        media.username || media.password || media.port) return failure();
    return Response.json({ video: media.href }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return failure();
  }
}

export default {
  async fetch(request, env) {
    const site = new URL(request.url);
    if (site.pathname === '/insights' || site.pathname === '/insights/') return usageDashboard(request, env, site);
    if (site.pathname === '/api/usage') return collectUsage(request, env, site.origin);
    if (site.pathname.startsWith('/model/')) {
      const modelPath = site.pathname.slice('/model/'.length);
      const prefix = modelPath.split('/', 1)[0];
      const base = modelRoutes.get(prefix);
      const file = base ? modelPath.slice(prefix.length + 1) : modelPath;
      if (request.method !== 'GET' || !modelFiles.has(file)) return error(404, 'Unknown model file.');
      const { success } = await env.MODEL_RATE.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!success) return error(429, 'Too many model download requests. Try again in a minute.', { 'retry-after': '60' });
      const upstream = await fetch((base || modelBase) + file);
      if (!upstream.ok) return error(502, 'Whisper model download is unavailable.');
      const headers = new Headers({
        'content-type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        'cache-control': 'public, max-age=86400',
        'x-content-type-options': 'nosniff',
      });
      const length = Number(upstream.headers.get('content-length'));
      if (!file.endsWith('.onnx') || !Number.isSafeInteger(length) || length <= 0 ||
          !upstream.body || upstream.headers.has('content-encoding')) {
        return new Response(upstream.body, { headers });
      }
      const { readable, writable } = new FixedLengthStream(length);
      upstream.body.pipeTo(writable).catch(() => {});
      return new Response(readable, { headers });
    }
    if (site.pathname !== '/api/media') return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return error(405, 'Use the transcript form.');
    if (request.headers.get('origin') !== site.origin ||
        request.headers.get('content-type') !== 'application/json') {
      return error(403, 'Use the transcript form on this site.');
    }
    const size = Number(request.headers.get('content-length'));
    if (!Number.isInteger(size) || size < 1 || size > 512) return error(400, 'Paste a full video link.');
    let link;
    try {
      const { url } = await request.json();
      link = new URL(url);
    } catch {
      return error(400, 'Paste a valid video link.');
    }
    const reel = ['https://www.instagram.com', 'https://instagram.com'].includes(link.origin)
      && !link.username && !link.password && link.pathname.match(/^\/reels?\/([\w-]{6,20})\/?$/);
    const match = link.pathname.match(videoPath);
    if (!reel && (!['https://www.tiktok.com', 'https://tiktok.com'].includes(link.origin) ||
        link.username || link.password || !match)) {
      return error(400, 'Paste a public TikTok or Instagram Reel link.');
    }
    const { success } = await env.MEDIA_RATE.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!success) return error(429, 'Too many requests. Try again in a minute.');
    return reel ? instagramMedia(reel[1]) : publicMedia(link, match[1]);
  },
};
