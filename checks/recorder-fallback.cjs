/**
 * A browser check of the recorder fallback (`?recorder=mediarecorder`), the path taken by browsers with no WebCodecs.
 *
 *   npm run build && npx vite preview --port 4188 -c apps/web/vite.config.ts apps/web
 *   node checks/recorder-fallback.cjs [http://localhost:4188/] [folder for the files]
 *
 * It needs Playwright where Node can find it (it is not one of the app's dependencies). It checks that:
 *   1. a WebM and an MP4 made by the browser's own recorder are real, non-empty files of the right kind;
 *   2. a recorder that hands back nothing ends in a clear failure, never in "The recording is ready", and the panel
 *      offers a format that works.
 * It exits with 1 when a check fails.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://localhost:4188/';
const out = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'fantasim-recorder-'));
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const failures = [];
const check = (ok, what) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failures.push(what);
};

async function openApp(browser, initScript) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, acceptDownloads: true });
  if (initScript) await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + (url.includes('?') ? '&' : '?') + 'recorder=mediarecorder');
  await page.waitForFunction(() => document.querySelector('.facts span') && !document.querySelector('.facts .busy'), null, { timeout: 120000 });
  await page.click('text=Got it').catch(() => undefined);
  return { page, errors };
}

/** Record two seconds of a slow spin. Gives back the downloaded file, or the failure the panel showed. */
async function record(page, format) {
  if (!(await page.$('.rec-panel'))) await page.keyboard.press('Shift+R');
  await page.waitForSelector('#rec-format');
  await page.selectOption('#rec-format', format);
  await page.fill('#rec-secs', '2');
  await page.selectOption('#rec-fps', '24');
  await page.selectOption('#rec-cam', 'spin');
  await page.waitForFunction(() => { const b = document.querySelector('.rec-panel button.primary'); return b && !b.disabled; }, null, { timeout: 60000 });
  await page.click('.rec-panel button.primary');
  await page.waitForFunction(() => document.querySelector('.rec-download') || document.querySelector('.rec-warn[role=alert]'), null, { timeout: 420000 });
  if (!(await page.$('.rec-download'))) {
    return {
      failed: await page.$eval('.rec-warn[role=alert]', (e) => e.textContent),
      offers: await page.$$eval('.rec-offers button', (e) => e.map((x) => x.textContent)),
      ready: (await page.$$eval('.rec-lead', (e) => e.map((x) => x.textContent))).join(' '),
    };
  }
  const shown = await page.$$eval('.rec-body .rec-note', (e) => e.map((x) => x.textContent).join(' '));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.rec-download')]);
  const file = path.join(out, download.suggestedFilename());
  await download.saveAs(file);
  await page.click('button:has-text("Record another")');
  return { file, bytes: fs.statSync(file).size, head: fs.readFileSync(file).subarray(0, 12), shown };
}

(async () => {
  const browser = await chromium.launch({ args: ARGS });

  // 1. The real recorder.
  const real = await openApp(browser);
  const kinds = await real.page.evaluate(() => ({
    webm: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm'),
    mp4: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4'),
  }));
  for (const format of ['webm', 'mp4']) {
    if (!kinds[format]) {
      console.log(`skip ${format}: this browser's recorder does not offer it`);
      continue;
    }
    const r = await record(real.page, format);
    if (r.failed) {
      // Failing is allowed, as long as it is said plainly and nothing empty was called ready.
      check(/nothing was saved/.test(r.failed) && !/ready/.test(r.ready), `${format}: the recorder gave no file here, and the panel said so (“${r.failed}”)`);
      continue;
    }
    check(r.bytes > 1000, `${format}: the file is not empty (${r.bytes} bytes, ${r.file})`);
    const magic = format === 'webm' ? r.head.subarray(0, 4).toString('hex') === '1a45dfa3' : r.head.subarray(4, 8).toString('latin1') === 'ftyp';
    check(magic, `${format}: the file starts as a ${format === 'webm' ? 'WebM (EBML)' : 'MP4 (ftyp)'} file`);
    check(!/\b0 bytes\b/.test(r.shown), `${format}: the panel does not report 0 bytes (“${r.shown}”)`);
  }
  check(real.errors.length === 0, 'no page errors with the real recorder' + (real.errors.length ? ': ' + real.errors.join('; ') : ''));

  // 1b. The canvas is filmed at a fixed frame rate: a stream of rate 0 fed with requestFrame gives an empty file in
  // Chrome and Edge on Windows (#77).
  const rated = await openApp(browser, () => {
    const real = HTMLCanvasElement.prototype.captureStream;
    window.__rates = [];
    HTMLCanvasElement.prototype.captureStream = function (fps) {
      window.__rates.push(fps);
      return real.call(this, fps);
    };
  });
  if (kinds.webm) {
    const r = await record(rated.page, 'webm');
    const rates = await rated.page.evaluate(() => window.__rates);
    check(rates.length > 0 && rates.every((f) => typeof f === 'number' && f > 0), `the recorder films at a fixed rate (${rates.join(', ')})`);
    check(!r.failed && r.bytes > 1000, `webm at a fixed rate gives a file (${r.failed || r.bytes + ' bytes'})`);
  }
  check(rated.errors.length === 0, 'no page errors at a fixed rate' + (rated.errors.length ? ': ' + rated.errors.join('; ') : ''));

  // 2. A recorder that says it can record and then hands back nothing.
  const mute = await openApp(browser, () => {
    class Mute {
      constructor() { this.state = 'inactive'; this.ondataavailable = null; this.onstop = null; this.onerror = null; }
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      pause() { this.state = 'paused'; }
      resume() { this.state = 'recording'; }
      requestData() { if (this.ondataavailable) this.ondataavailable({ data: new Blob([]) }); }
      stop() {
        this.state = 'inactive';
        setTimeout(() => {
          if (this.ondataavailable) this.ondataavailable({ data: new Blob([]) });
          if (this.onstop) this.onstop(new Event('stop'));
        }, 10);
      }
    }
    window.MediaRecorder = Mute;
  });
  const r = await record(mute.page, 'webm');
  check(!!r.failed, 'an empty recording is a failure');
  check(!!r.failed && /nothing was saved/.test(r.failed), `the failure says nothing was saved (“${r.failed}”)`);
  check(!!r.failed && !/ready/.test(r.ready || ''), 'the panel does not say “The recording is ready”');
  check(!!r.offers && r.offers.some((o) => /GIF/.test(o)), `the panel offers a format that works (${(r.offers || []).join(', ')})`);
  if (r.offers && r.offers.length) {
    await mute.page.click('.rec-offers button');
    check((await mute.page.inputValue('#rec-format')) === 'gif', 'choosing the offer switches the format');
  }
  check(mute.errors.length === 0, 'no page errors with the empty recorder' + (mute.errors.length ? ': ' + mute.errors.join('; ') : ''));

  await browser.close();
  console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
