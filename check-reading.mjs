import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.env.TEST_URL || 'http://127.0.0.1:3212';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // Keep this check independent of the user's library and translation service.
  await page.route('**/api/books', route => route.fulfill({ json: [] }));
  await page.goto(base);
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'در انتظار کتاب');
  assert.equal(await page.locator('#bookList').textContent(), 'لطفا کتاب pdf را بارگذاری کنید');
  assert.equal(await page.locator('#emptyBook').textContent(), 'لطفا کتاب pdf را بارگذاری کنید');
  assert.equal(await page.locator('#next').isDisabled(), true);
  const generator = await context.newPage();
  await generator.setContent('<p>First page</p><p style="break-before:page">Second page</p><p style="break-before:page">Third page</p>');
  const bytes = await generator.pdf({ width: '600px', height: '2000px' });
  await generator.close();
  const id = '1234567890abcdef12345678';
  const book = { bookId: id, title: 'My imported book', pages: 3, cached: [] };
  const secondBook = { ...book, bookId: 'abcdef1234567890abcdef12', title: 'Second book' };
  await page.unroute('**/api/books');
  let imported = false;
  await page.route('**/api/books', route => {
    if (route.request().method() === 'POST') { imported = true; return route.fulfill({ json: book }); }
    return route.fulfill({ json: imported ? [book, secondBook] : [] });
  });
  await page.route('**/api/book?*', route => route.fulfill({ json: route.request().url().includes(secondBook.bookId) ? secondBook : book }));
  await page.route('**/book.pdf?*', route => route.fulfill({ contentType: 'application/pdf', body: bytes }));
  await page.route('**/api/pages/*/translation?*', route => route.fulfill({ json: { translation: 'متن آزمایشی\n\n'.repeat(250), cached: true } }));
  await page.locator('#pdfFile').setInputFiles({ name: 'My imported book.pdf', mimeType: 'application/pdf', buffer: bytes });
  await page.waitForFunction(() => !document.querySelector('#next').disabled);
  await page.locator('#next').click();
  await page.locator('#next').click();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#readingMeter').getAttribute('aria-valuenow') === '3');
  assert.equal(await page.locator('#bookList').inputValue(), id);
  assert.equal(await page.locator('.bookCard').count(), 2);
  assert.match(await page.locator('.bookCard[aria-current="true"]').textContent(), /۳/);
  await page.locator('#librarySearch').fill('Second');
  assert.equal(await page.locator('.bookCard').count(), 1);
  await page.locator('.bookCard').click();
  await page.waitForFunction(() => document.querySelector('#bookList').value === 'abcdef1234567890abcdef12' && !document.querySelector('#importBook').disabled);
  assert.equal(await page.locator('#readingMeter').getAttribute('aria-valuenow'), '1');
  await page.locator('#librarySearch').fill('');
  await page.locator('.bookCard').filter({ hasText: 'My imported book' }).click();
  await page.waitForFunction(() => document.querySelector('#readingMeter').getAttribute('aria-valuenow') === '3' && !document.querySelector('#importBook').disabled);
  assert.equal(await page.locator('#pencilBookmark').count(), 0);
  await page.waitForFunction(() => document.querySelector('#translation').textContent.length > 1000);
  await page.waitForFunction(() => document.querySelector('#pdfCanvas').height > 300);
  for (const viewport of [{width:1440,height:900},{width:1024,height:600}]) {
    await page.setViewportSize(viewport);
    for (const selector of ['.original', '.translation']) {
      const bounds = await page.locator(selector).boundingBox();
      assert.ok(bounds.y + bounds.height <= viewport.height, selector + ' fits screen');
    }
    for (const selector of ['#paper','#translation']) {
      assert.equal(await page.locator(selector).evaluate(el => {
        el.scrollTop = 100;
        return el.scrollHeight > el.clientHeight && el.scrollTop > 0;
      }), true, selector + ' scrolls');
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: 'reader-preview.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('PASS: empty-library prompt, import, saved book/page, independent panel scrolling, viewport fit, reload persistence, mobile layout.');
} finally { await browser.close(); }

