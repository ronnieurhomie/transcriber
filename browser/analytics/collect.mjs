const sources = new Set(['X', 'Google', 'Internal', 'Other referral', 'Direct / unknown']);
const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validNumber = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
const done = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

export async function collectUsage(request, env, origin) {
  if (request.method !== 'POST' || request.headers.get('origin') !== origin ||
      request.headers.get('content-type') !== 'application/json') return new Response(null, { status: 403 });
  if (request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1' || !env.USAGE) return done();
  const length = Number(request.headers.get('content-length'));
  if (!Number.isInteger(length) || length < 1 || length > 256) return new Response(null, { status: 400 });
  let data;
  try {
    data = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!data || Object.keys(data).length !== 5 || !sessionId.test(data.id) || !sources.has(data.source) ||
      !validNumber(data.seconds, 14400) || !validNumber(data.finished, 200) ||
      !validNumber(data.copied, 500)) return new Response(null, { status: 400 });
  try {
    const limited = await env.USAGE_RATE.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!limited.success) return new Response(null, { status: 429 });
    const country = /^[A-Z]{2}$/.test(request.cf?.country ?? '') ? request.cf.country : 'Unknown';
    await env.USAGE.prepare(`INSERT INTO sessions (id, day, country, source, seconds, finished, copied)
      VALUES (?, date('now'), ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET seconds = MAX(seconds, excluded.seconds),
        finished = MAX(finished, excluded.finished), copied = MAX(copied, excluded.copied)`)
      .bind(data.id, country, data.source, data.seconds, data.finished, data.copied).run();
    return done();
  } catch {
    return new Response(null, { status: 503 });
  }
}
