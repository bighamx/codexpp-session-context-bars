const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const source = fs.readFileSync(path.join(__dirname, '../renderer.js'), 'utf8');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CODEX_TEST_BROWSER_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    await page.setContent('<style>.row{position:relative;height:22px;width:300px;padding-left:30px}.title{display:inline-block}</style>' +
      Array.from({ length: 30 }, (_, i) => `<div class="row" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="00000000-0000-4000-8000-${String(i).padStart(12, '0')}"><span class="title" data-thread-title="true">Thread ${i}</span></div>`).join(''));
    await page.evaluate(() => {
      window.stats = { rects: 0, readsAfterAppend: 0, dirty: false };
      window.frames = new Map();
      window.nextFrame = 1;
      window.timers = [];
      window.cleanups = [];
      const nativeRect = Element.prototype.getBoundingClientRect;
      const nativeAppend = Element.prototype.append;
      Element.prototype.getBoundingClientRect = function (...args) {
        window.stats.rects++;
        if (window.stats.dirty) { window.stats.readsAfterAppend++; window.stats.dirty = false; }
        return nativeRect.apply(this, args);
      };
      Element.prototype.append = function (...args) { window.stats.dirty = true; return nativeAppend.apply(this, args); };
      window.requestAnimationFrame = fn => { const id = window.nextFrame++; window.frames.set(id, fn); return id; };
      window.cancelAnimationFrame = id => window.frames.delete(id);
      window.codexPlus = { extension: fn => fn({
        effect: fn => window.cleanups.push(fn()), onScan: fn => { window.scan = fn; },
        listen: () => {}, on: () => {}, setInterval: () => {}, setTimeout: fn => window.timers.push(fn),
        call: async () => ({ status: 'ok', events: [{ total_tokens: 500, context_window: 1000 }] }),
      }) };
    });
    await page.evaluate(source);
    const burst = await page.evaluate(() => {
      window.stats.rects = 0;
      window.stats.readsAfterAppend = 0;
      for (let i = 0; i < 20; i++) window.scan();
      for (const [id, fn] of [...window.frames]) { window.frames.delete(id); fn(); }
      return { ...window.stats, bars: document.querySelectorAll('[data-context-usage-bar]').length };
    });
    assert.equal(burst.bars, 30);
    assert.equal(burst.rects, 60, '20 scans coalesce into one read phase for 30 rows');
    assert.ok(burst.readsAfterAppend <= 1, 'no row insertion is followed by another row layout read');
    await page.evaluate(async () => {
      for (const fn of window.timers.splice(0)) fn();
      for (let i = 0; i < 150; i++) await Promise.resolve();
      for (const [id, fn] of [...window.frames]) { window.frames.delete(id); fn(); }
    });
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[data-context-usage-bar]')]
      .every(node => node.getAttribute('aria-valuenow') === '50.0')), true);
    await page.evaluate(() => window.cleanups.reverse().forEach(fn => fn?.()));
    assert.equal(await page.locator('[data-context-usage-bar]').count(), 0);
    assert.equal(await page.locator('[data-context-usage-mounted]').count(), 0);
    assert.equal(await page.evaluate(() => window.frames.size), 0);
    console.log('PASS: burst scans, batched layout reads, usage display, frame cancellation and cleanup');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
