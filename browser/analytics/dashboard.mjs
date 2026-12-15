const headers = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
};
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const number = new Intl.NumberFormat('en');
const countryNames = new Intl.DisplayNames('en', { type: 'region' });

async function matches(actual, expected) {
  const encoder = new TextEncoder();
  const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value)).then(buffer => new Uint8Array(buffer));
  const [left, right] = await Promise.all([digest(actual), digest(expected)]);
  return left.reduce((diff, byte, index) => diff | (byte ^ right[index]), 0) === 0;
}

function table(title, rows, format = value => value) {
  const body = rows.map(row => `<tr><th scope="row">${escape(format(row.label))}</th><td>${number.format(row.visits)}</td></tr>`).join('');
  return `<section><h2>${title}</h2>${body ? `<table aria-label="${title}"><thead><tr><th scope="col">${title === 'Countries' ? 'Country' : 'Source'}</th><th scope="col">Visits</th></tr></thead><tbody>${body}</tbody></table>` : '<p>No visits in this period.</p>'}</section>`;
}

export async function usageDashboard(request, env, url) {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers });
  if (!env.USAGE || !env.USAGE_DASHBOARD_PASSCODE) return new Response('Dashboard unavailable.', { status: 503, headers });
  const auth = request.headers.get('authorization') ?? '';
  let accepted = false;
  if (auth.startsWith('Basic ') && auth.length < 256) {
    const limit = await env.USAGE_RATE.limit({ key: 'dashboard:' + (request.headers.get('CF-Connecting-IP') || 'unknown') });
    if (!limit.success) return new Response('Try again in a minute.', { status: 429, headers });
    try { accepted = await matches(atob(auth.slice(6)), 'admin:' + env.USAGE_DASHBOARD_PASSCODE); } catch { /* Invalid credentials. */ }
  }
  if (!accepted) return new Response('Sign in to view Transcriber analytics.', {
    status: 401, headers: { ...headers, 'www-authenticate': 'Basic realm="Transcriber analytics", charset="UTF-8"' },
  });

  const days = url.searchParams.get('days') === '30' ? 30 : 7;
  const filter = "FROM sessions WHERE day >= date('now', ?)";
  const query = sql => env.USAGE.prepare(sql).bind(`-${days - 1} days`);
  let summary, sources, countries;
  try {
    [summary, sources, countries] = await env.USAGE.batch([
      query(`SELECT COUNT(*) visits, ROUND(AVG(seconds)) visible,
        COALESCE(SUM(finished > 0), 0) finished, COALESCE(SUM(copied > 0), 0) copied ${filter}`),
      query(`SELECT source label, COUNT(*) visits ${filter} GROUP BY source ORDER BY visits DESC, label`),
      query(`SELECT country label, COUNT(*) visits ${filter} GROUP BY country ORDER BY visits DESC, label`),
    ]);
  } catch {
    return new Response('Analytics could not load. Refresh to retry.', { status: 503, headers });
  }
  const { visits, visible, finished, copied } = summary.results[0];
  const time = visible === null ? '—' : visible < 60 ? `${visible}s` : `${Math.floor(visible / 60)}m ${visible % 60}s`;
  const stat = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const period = value => `<a href="?days=${value}"${days === value ? ' aria-current="page"' : ''}>${value} days</a>`;
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Transcriber analytics</title><style>
*{box-sizing:border-box}body{margin:0;color:#1b2331;background:#f7f8fa;font:16px/1.5 system-ui,sans-serif}main{max-width:960px;margin:auto;padding:clamp(22px,5vw,55px)}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}h1,h2,p,dl,dd{margin:0}h1{font-size:clamp(1.6rem,5vw,2.4rem);letter-spacing:-.04em}h2{font-size:1.05rem;margin-bottom:10px}
nav{display:flex;gap:4px;padding:3px;background:#e9edf2;border-radius:9px}nav a{color:inherit;text-decoration:none;padding:8px 12px;font-size:.87rem;border-radius:7px}nav a[aria-current]{background:white;font-weight:650}
dl,.breakdown{display:grid;gap:12px;margin-top:20px}dl{grid-template-columns:repeat(4,minmax(0,1fr))}.breakdown{grid-template-columns:repeat(2,minmax(0,1fr))}
dl div,section{background:white;border:1px solid #e2e6ec;padding:18px;border-radius:12px}dt,p{color:#525f71;font-size:.88rem}dd{font-size:1.8rem;font-weight:650;font-variant-numeric:tabular-nums;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:.9rem}th,td{padding:8px 0;border-bottom:1px solid #edf0f3;text-align:left}tbody th{font-weight:500}th:last-child,td{text-align:right}footer{margin-top:20px}
@media(max-width:650px){dl{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:430px){.breakdown{grid-template-columns:1fr}}
</style><main><header><h1>Transcriber analytics</h1><nav aria-label="Date range">${period(7)}${period(30)}</nav></header>
<dl>${stat('Visits', number.format(visits))}${stat('Average visible time', time)}${stat('Visits that finished', number.format(finished))}${stat('Visits that copied', number.format(copied))}</dl>
<div class="breakdown">${table('Traffic sources', sources.results)}${table('Countries', countries.results, code => code === 'Unknown' ? code : countryNames.of(code) ?? code)}</div>
<footer><p>Visits count page sessions. Visible time includes waiting for transcription. Dates use UTC.</p></footer></main></html>`, { headers });
}
