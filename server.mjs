import express from 'express';
import { readFile, mkdir, writeFile, rename, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { recognizePage } from './ocr.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const libraryDir = path.join(root, 'books');
await mkdir(libraryDir, { recursive: true });
const books = new Map();
async function openBook(bytes, title, filename) {
  const bookId = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  if (books.has(bookId)) return books.get(bookId);
  if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw Error('Invalid PDF');
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false, cMapUrl: path.join(root, 'node_modules/pdfjs-dist/cmaps') + '/', cMapPacked: true, standardFontDataUrl: path.join(root, 'node_modules/pdfjs-dist/standard_fonts') + '/' }).promise;
  const cacheDir = path.join(root, 'cache', bookId, 'google-fa-v2');
  await mkdir(cacheDir, { recursive: true });
  const book = { bookId, title, filename, pdf, cacheDir, pending: new Map() };
  books.set(bookId, book);
  return book;
}
async function findBook(id) {
  if (!id) throw Error('No book selected');
  if (!/^[a-f0-9]{24}$/.test(id)) throw Error('Invalid book');
  if (books.has(id)) return books.get(id);
  const filename = path.join(libraryDir, `${id}.pdf`);
  const metadata = JSON.parse(await readFile(path.join(libraryDir, `${id}.json`), 'utf8'));
  return openBook(await readFile(filename), metadata.title, filename);
}
async function summary(book) {
  const files = await readdir(book.cacheDir);
  return { title: book.title, pages: book.pdf.numPages, bookId: book.bookId, cached: files.filter(f => /^\d+\.json$/.test(f)).map(f => Number(f.split('.')[0])) };
}
const app = express();
app.disable('x-powered-by');
app.use('/vendor', express.static(path.join(root, 'node_modules/pdfjs-dist')));
app.post('/api/books', express.raw({ type: 'application/pdf', limit: '100mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'فقط فایل PDF قابل قبول است.' });
  let book;
  try {
    const name = decodeURIComponent(req.get('x-file-name') || 'book.pdf');
    if (!/\.pdf$/i.test(name)) return res.status(400).json({ error: 'فقط فایل PDF انتخاب کنید.' });
    const id = createHash('sha256').update(req.body).digest('hex').slice(0, 24);
    book = await openBook(req.body, path.basename(name).replace(/\.pdf$/i, '').slice(0, 160), path.join(libraryDir, `${id}.pdf`));
  } catch { return res.status(400).json({ error: 'این PDF قابل خواندن نیست یا رمز دارد. یک PDF معتبر و بدون رمز انتخاب کنید.' }); }
  await writeFile(book.filename, req.body);
  await writeFile(path.join(libraryDir, `${book.bookId}.json`), JSON.stringify({ title: book.title, pages: book.pdf.numPages }));
  res.json(await summary(book));
});
app.get('/api/books', async (_, res) => {
  const list = [];
  for (const file of await readdir(libraryDir)) {
    if (!/^[a-f0-9]{24}\.json$/.test(file)) continue;
    const meta = JSON.parse(await readFile(path.join(libraryDir, file), 'utf8'));
    list.push({ bookId: file.slice(0, -5), title: meta.title, pages: meta.pages });
  }
  res.json(list);
});
app.use(['/book.pdf', '/api/book', '/api/pages'], async (req, res, next) => {
  try { req.book = await findBook(req.query.book); next(); }
  catch { res.status(404).json({ error: 'کتاب پیدا نشد؛ دوباره فایل PDF را انتخاب کنید.' }); }
});
app.get('/book.pdf', (req, res) => res.sendFile(req.book.filename));
app.get('/api/book', async (req, res) => res.json(await summary(req.book)));

async function extract(pdf, page) {
  const data = await (await pdf.getPage(page)).getTextContent();
  let text = '', lastY = null;
  for (const item of data.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const y = item.transform[5];
    if (lastY !== null && Math.abs(y - lastY) > Math.max(item.height * 1.65, 20)) text += '\n\n';
    text += item.str + (item.hasEOL ? '\n' : ' ');
    lastY = y;
  }
  return text.replace(/([a-z])-[ \t]*\n[ \t]*([a-z])/gi, '$1$2')
    .split(/\n\s*\n/).map(block => block.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
}
function split(text, limit = 4500) {
  const chunks = [];
  while (text.length > limit) {
    let end = text.lastIndexOf('\n\n', limit);
    if (end < limit / 2) end = text.lastIndexOf('. ', limit) + 1;
    if (end < limit / 2) end = text.lastIndexOf(' ', limit);
    if (end <= 0) end = limit;
    chunks.push(text.slice(0, end)); text = text.slice(end).trim();
  }
  if (text) chunks.push(text);
  return chunks;
}
async function translate(text) {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  for (const [key, value] of Object.entries({ client: 'gtx', sl: 'auto', tl: 'fa', dt: 't', q: text })) url.searchParams.set(key, value);
  let error;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`Translation service: ${response.status}`);
      const data = await response.json();
      const result = data[0]?.map(part => part[0] || '').join('');
      if (!result?.trim()) throw new Error('Empty translation');
      return polishPersian(result);
    } catch (e) { error = e; if (attempt < 2) await new Promise(r => setTimeout(r, 700 * (attempt + 1))); }
  }
  throw error;
}
function polishPersian(text) {
  return text.normalize('NFC').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[ \t]+([،؛؟])/g, '$1').replace(/([،؛؟])(?=[\u0600-\u06ff])/g, '$1 ')
    .replace(/(^|[\s(«])(ن?می) +(?=[\u0622-\u06cc])/g, '$1$2\u200c')
    .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').trim();
}
async function pageTranslation(book, page) {
  const { cacheDir, pending, pdf } = book;
  const filename = path.join(cacheDir, `${page}.json`);
  try { const saved = JSON.parse(await readFile(filename, 'utf8')); if (!saved.empty || saved.source === 'ocr') return { ...saved, cached: true }; }
  catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
  if (pending.has(page)) return pending.get(page);
  const task = (async () => {
    let original = await extract(pdf, page);
    let source = 'text';
    if (!original.trim()) { original = await recognizePage(pdf, page, root); source = 'ocr'; }
    const parts = [];
    for (const chunk of split(original)) parts.push(await translate(chunk));
    const record = { page, original, source, translation: parts.join('\n\n'), empty: !original, createdAt: new Date().toISOString() };
    const temp = `${filename}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(record), 'utf8');
    await rename(temp, filename);
    return { ...record, cached: false };
  })();
  pending.set(page, task);
  try { return await task; } finally { pending.delete(page); }
}
app.get('/api/pages/:page/translation', async (req, res) => {
  const page = Number(req.params.page);
  if (!Number.isInteger(page) || page < 1 || page > req.book.pdf.numPages) return res.status(400).json({ error: 'شمارهٔ صفحه معتبر نیست.' });
  try { res.json(await pageTranslation(req.book, page)); }
  catch (error) { console.error(error.message); res.status(502).json({ error: 'دریافت ترجمه ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' }); }
});
app.use(express.static(path.join(root, 'public')));
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status === 413 ? 413 : 500).json({ error: err.status === 413 ? 'حجم فایل باید کمتر از ۱۰۰ مگابایت باشد.' : 'ذخیره یا بارگذاری فایل ممکن نشد.' });
});
const port = Number(process.env.PORT || 3210);
app.listen(port, '127.0.0.1', () => {
  console.log(`AIBook ready: http://127.0.0.1:${port}`);
  if (process.env.AIBOOK_OPEN_BROWSER === '1' && process.platform === 'win32') {
    const opener = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process 'http://127.0.0.1:${port}'`], { windowsHide: true, stdio: 'ignore' });
    opener.on('error', () => console.log(`Open http://127.0.0.1:${port} in your browser.`));
  }
});

