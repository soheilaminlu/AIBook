import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { recognizePage } from './ocr.mjs';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:3211');
  await page.waitForFunction(() => !document.querySelector('#importBook').disabled);
  await page.locator('#pdfFile').setInputFiles('FirstAI.pdf');
  await page.waitForFunction(() => document.querySelector('#importStatus').textContent.includes('ذخیره شد'), null, { timeout: 90000 });
  assert.equal(await page.locator('#bookList option:checked').textContent(), 'FirstAI');
  assert.ok(await page.locator('#pdfCanvas').evaluate(el => el.width > 0));
  const bad = await page.request.post('http://127.0.0.1:3211/api/books', { headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'bad.pdf' }, data: Buffer.from('bad') });
  assert.equal(bad.status(), 400);
  const canvas = createCanvas(1400, 600); const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 1400, 600); ctx.fillStyle = 'black'; ctx.font = '60px Arial'; ctx.fillText('This is a scanned book page.', 80, 200);
  await page.setContent(`<img style="width:650px" src="${canvas.toDataURL('image/png')}">`);
  const bytes = await page.pdf();
  const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
  assert.equal((await (await pdf.getPage(1)).getTextContent()).items.length, 0);
  const text = await recognizePage(pdf, 1, process.cwd());
  assert.match(text, /scanned book page/i);
  await pdf.loadingTask.destroy();
  assert.deepEqual(errors, []);
  console.log('PASS: import UI, PDF display, invalid upload rejection, local OCR of image-only PDF.');
} finally { await browser.close(); }
