// Opens the browser version at phone size in headless Chrome, with outside network blocked.
// Pastes a link the app doesn't support and checks it explains instead of hanging.
// Fails if the page throws an error or shows nothing. Saves screenshots.
// Usage: node scripts/smoke.mjs [screenshot-prefix]   (needs PW_CORE = folder holding playwright-core)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(path.join(process.env.PW_CORE ?? '', 'node_modules/playwright-core/index.mjs')).href);
const root = path.resolve('browser/public');
const shot = process.argv[2] ?? '/tmp/transcriber-smoke';
const chrome = [process.env.CHROMIUM_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
if (!chrome) { console.log('smoke: no Chrome found, skipped'); process.exit(0); }

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    if (path.extname(p)) { res.statusCode = 404; return res.end(); }
    p = path.join(root, 'index.html');
  }
  res.setHeader('content-type', types[path.extname(p)] ?? 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
}).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;

const problems = [];
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await page.route('**/*', (r) => (r.request().url().startsWith(origin) ? r.continue() : r.abort()));
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|Failed to fetch|404/i.test(m.text())) problems.push(`console error: ${m.text()}`);
  });
  await page.goto(origin + '/', { waitUntil: 'networkidle', timeout: 20000 });
  if (!(await page.locator('#link').isVisible())) problems.push('the link box is not visible');
  await page.screenshot({ path: `${shot}-start.png` });

  // A link the app doesn't support should get a message, not silence
  await page.fill('#link', 'https://example.com/not-a-video');
  await page.click('#submit');
  await page.waitForTimeout(1500);
  const said = (await page.locator('#status').innerText().catch(() => '')).trim()
    + (await page.evaluate(() => document.querySelector('#link').validationMessage));
  if (!said) problems.push('an unsupported link got no message');
  await page.screenshot({ path: `${shot}-bad-link.png` });
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error('smoke failed:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`smoke ok, screenshots: ${shot}-start.png, ${shot}-bad-link.png`);
