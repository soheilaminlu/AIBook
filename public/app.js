import * as pdfjs from '/vendor/build/pdf.mjs';
import { renderTranslation } from '/translation.js';
pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/build/pdf.worker.mjs';
const $ = id => document.getElementById(id);
let book, pdf, page = 1, revision = 0, renderTask;
let loadingBook = false;
const translations = new Map();
let library = [];
function paintLibrary() {
  const query = $('librarySearch').value.trim().toLocaleLowerCase();
  $('libraryCount').textContent = `${library.length.toLocaleString('fa-IR')} کتاب`;
  const visible = library.filter(item => item.title.toLocaleLowerCase().includes(query));
  $('libraryCards').replaceChildren(...visible.map((item, index) => {
    const card = document.createElement('button');
    card.className = 'bookCard';
    card.setAttribute('aria-current', String(book?.bookId === item.bookId));
    card.disabled = loadingBook;
    const position = Math.max(1, Number(localStorage.getItem(`page-${item.bookId}`)) || 1);
    const total = item.bookId === book?.bookId ? book.pages : (item.pages || Number(localStorage.getItem(`pages-${item.bookId}`)));
    const cover = document.createElement('span'); cover.className = 'bookCover';
    cover.dataset.tone = index % 3; cover.textContent = 'PDF'; cover.setAttribute('aria-hidden', 'true');
    const info = document.createElement('span'); info.className = 'bookInfo';
    const title = document.createElement('b'); title.textContent = item.title;
    const progress = document.createElement('small');
    progress.textContent = total ? `صفحهٔ ${position.toLocaleString('fa-IR')} از ${total.toLocaleString('fa-IR')}` : `ادامه از صفحهٔ ${position.toLocaleString('fa-IR')}`;
    const track = document.createElement('span'); track.className = 'bookTrack';
    const fill = document.createElement('span'); fill.style.width = total ? `${Math.min(100, position / total * 100)}%` : '0%'; track.append(fill);
    const action = document.createElement('small'); action.className = 'bookAction'; action.textContent = book?.bookId === item.bookId ? 'در حال مطالعه' : 'ادامهٔ مطالعه ←';
    info.append(title, progress, track, action); card.append(cover, info);
    card.onclick = async () => {
      try { await loadBook(item.bookId); }
      catch (error) { $('importStatus').textContent = error.message; }
    };
    return card;
  }));
  if (!visible.length) {
    const empty = document.createElement('p'); empty.className = 'libraryEmpty';
    empty.textContent = library.length ? 'کتابی با این نام پیدا نشد.' : 'کتابخانه‌ات منتظر اولین کتاب است. لطفا کتاب pdf را بارگذاری کنید';
    $('libraryCards').append(empty);
  }
}
$('librarySearch').oninput = paintLibrary;
$('addBook').onclick = () => $('pdfFile').click();

let readingStyle;
try { readingStyle = JSON.parse(localStorage.getItem('readingStyle')) || {}; } catch { readingStyle = {}; }
let fontSize = Math.max(14, Math.min(32, Number(readingStyle.fontSize) || 20));
let boldText = readingStyle.bold === true;
function applyReadingStyle() {
  $('translation').style.fontSize = `${fontSize}px`;
  $('translation').style.fontWeight = boldText ? '700' : '400';
  $('boldText').setAttribute('aria-pressed', String(boldText));
  $('fontSize').textContent = `${fontSize.toLocaleString('fa-IR')}`;
  $('smaller').disabled = fontSize <= 14; $('larger').disabled = fontSize >= 32;
  localStorage.setItem('readingStyle', JSON.stringify({ fontSize, bold: boldText }));
}
$('boldText').onclick = () => { boldText = !boldText; applyReadingStyle(); };
$('smaller').onclick = () => { fontSize = Math.max(14, fontSize - 2); applyReadingStyle(); };
$('larger').onclick = () => { fontSize = Math.min(32, fontSize + 2); applyReadingStyle(); };
applyReadingStyle();
async function json(url) { const r = await fetch(url); const value = await r.json(); if (!r.ok) throw Error(value.error || 'خطا در بارگذاری'); return value; }
function cacheCount() { $('cacheCount').textContent = `${book.cached.length.toLocaleString('fa-IR')} صفحه ترجمه و ذخیره شده`; }
async function show(target) {
  if (!book) return;
  page = Math.max(1, Math.min(book.pages, Number.isFinite(target) ? Math.trunc(target) : 1));
  const current = page, token = ++revision, currentBook = book;
  $('translation').scrollTop = 0;
  $('paper').scrollTop = 0;
  localStorage.setItem(`page-${book.bookId}`, page);
  paintLibrary();
  $('prev').disabled = page === 1; $('next').disabled = page === book.pages;
  $('progressText').textContent = `صفحهٔ ${page.toLocaleString('fa-IR')} از ${book.pages.toLocaleString('fa-IR')}`;
  $('pageLabel').textContent = `${page.toLocaleString('fa-IR')} / ${book.pages.toLocaleString('fa-IR')}`;
  $('progress').style.height = `${page / book.pages * 100}%`;
  $('progress').style.setProperty('--reading-progress', `${page / book.pages * 100}%`);
  $('progressPercent').textContent = `${Math.round(page / book.pages * 100).toLocaleString('fa-IR')}٪`;
  $('readingMeter').setAttribute('aria-valuenow', page);
  $('readingMeter').setAttribute('aria-valuetext', $('progressText').textContent);
  $('translation').classList.add('loading');
  $('translation').textContent = 'در حال دریافت ترجمهٔ این صفحه…';
  $('status').textContent = book.cached.includes(page) ? '' : 'در حال استخراج متن، OCR یا ترجمه…';
  render(current, token);
  try {
    const value = translations.get(current) || await json(`/api/pages/${current}/translation?book=${currentBook.bookId}`);
    if (token !== revision) return;
    translations.set(current, value);
    if (!book.cached.includes(current)) { book.cached.push(current); cacheCount(); }
    if (token !== revision) return;
    $('translation').classList.remove('loading');
    renderTranslation($('translation'), value.empty ? 'این صفحه متن قابل استخراج ندارد (ممکن است تصویر یا صفحهٔ سفید باشد).' : value.translation);
    $('status').textContent = value.cached ? '' : value.source === 'ocr' ? 'متن تصویر شناسایی و ترجمه شد' : 'ترجمه شد و ذخیره شد';
  } catch (error) {
    if (token !== revision) return;
    $('translation').textContent = error.message + ' برای تلاش دوباره از صفحه خارج شوید و برگردید.'; $('status').textContent = 'خطای ترجمه';
  }
}
async function render(current, token) {
  try {
    if (renderTask) { renderTask.cancel(); await renderTask.promise.catch(() => {}); }
    if (token !== revision) return;
    const pdfPage = await pdf.getPage(current);
    if (token !== revision) return;
    const canvas = $('pdfCanvas');
    const paperStyle = getComputedStyle($('paper'));
    const width = $('paper').clientWidth - parseFloat(paperStyle.paddingLeft) - parseFloat(paperStyle.paddingRight);
    const scale = width / pdfPage.getViewport({ scale: 1 }).width;
    const viewport = pdfPage.getViewport({ scale: scale * Math.min(devicePixelRatio || 1, 2) });
    canvas.width = viewport.width; canvas.height = viewport.height;
    $('pdfError').hidden = true;
    renderTask = pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport });
    await renderTask.promise;
  } catch (e) { if (e.name !== 'RenderingCancelledException' && token === revision) { $('pdfError').textContent = 'نمایش صفحه ممکن نشد: ' + e.message; $('pdfError').hidden = false; } }
}
$('prev').onclick = () => !loadingBook && show(page - 1); $('next').onclick = () => !loadingBook && show(page + 1);
document.addEventListener('keydown', e => { if (!pdf || loadingBook || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; if (e.key === 'ArrowLeft') show(page + 1); if (e.key === 'ArrowRight') show(page - 1); });
let timer; window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => pdf && render(page, revision), 200); });
async function refreshLibrary() {
  const list = await json('/api/books');
  library = list; paintLibrary();
  $('bookList').replaceChildren(...list.map(item => {
    const option = document.createElement('option'); option.value = item.bookId; option.textContent = item.title; return option;
  }));
  if (!list.length) {
    const option = document.createElement('option'); option.value = ''; option.textContent = 'لطفا کتاب pdf را بارگذاری کنید';
    $('bookList').append(option);
  }
  if (book) $('bookList').value = book.bookId;
  return list;
}
async function loadBook(id) {
  if (loadingBook) return;
  loadingBook = true; ++revision;
  $('addBook').disabled = true; paintLibrary();
  $('bookList').disabled = true; $('importBook').disabled = true;
  $('prev').disabled = true; $('next').disabled = true;
  try {
    const nextBook = await json(`/api/book?book=${encodeURIComponent(id)}`);
    const nextPdf = await pdfjs.getDocument({ url: `/book.pdf?book=${nextBook.bookId}`, cMapUrl: '/vendor/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/standard_fonts/' }).promise;
    if (renderTask) { renderTask.cancel(); await renderTask.promise.catch(() => {}); }
    const oldPdf = pdf;
    book = nextBook; pdf = nextPdf; translations.clear();
    $('emptyBook').hidden = true; $('pdfCanvas').hidden = false;
    if (oldPdf) await oldPdf.loadingTask.destroy();
    localStorage.setItem('selectedBook', book.bookId);
    localStorage.setItem(`pages-${book.bookId}`, book.pages);
    document.title = `${book.title} | AIBOOK`;
    document.querySelector('.brand p').textContent = `${book.title} · همراه با ترجمهٔ فارسی`;
    $('bookList').value = book.bookId;
    cacheCount(); $('readingMeter').setAttribute('aria-valuemax', book.pages);
    show(Number(localStorage.getItem(`page-${book.bookId}`)) || 1);
  } finally {
    loadingBook = false; $('addBook').disabled = false; paintLibrary(); $('bookList').disabled = false; $('importBook').disabled = false;
    if (book) { $('prev').disabled = page === 1; $('next').disabled = page === book.pages; }
  }
}
$('bookList').onchange = async () => {
  try { await loadBook($('bookList').value); }
  catch (error) { $('importStatus').textContent = error.message; if (book) $('bookList').value = book.bookId; }
};
$('importBook').onclick = () => $('pdfFile').click();
$('pdfFile').onchange = async () => {
  const file = $('pdfFile').files[0]; if (!file) return;
  try {
    if (!/\.pdf$/i.test(file.name)) throw Error('فقط فایل PDF انتخاب کنید.');
    if (file.size > 100 * 1024 * 1024) throw Error('حجم فایل باید حداکثر ۱۰۰ مگابایت باشد.');
    $('addBook').disabled = true; $('importBook').disabled = true; $('bookList').disabled = true;
    $('importStatus').textContent = 'در حال وارد کردن و بررسی PDF…';
    const response = await fetch('/api/books', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(file.name) }, body: file });
    const result = await response.json(); if (!response.ok) throw Error(result.error);
    await refreshLibrary(); await loadBook(result.bookId);
    $('importStatus').textContent = 'کتاب وارد و در کتابخانه ذخیره شد.';
  } catch (error) { $('importStatus').textContent = error.message; }
  finally { $('addBook').disabled = false; $('importBook').disabled = false; $('bookList').disabled = false; $('pdfFile').value = ''; }
};
try {
  const library = await refreshLibrary();
  const saved = localStorage.getItem('selectedBook');
  const exists = Array.from($('bookList').options).some(option => option.value === saved);
  if (library.length) await loadBook(exists ? saved : library[0].bookId);
  else {
    $('translation').textContent = 'لطفا کتاب pdf را بارگذاری کنید';
    $('status').textContent = 'در انتظار کتاب';
    $('bookList').disabled = true;
  }
} catch (e) { $('translation').textContent = 'بارگذاری کتاب ممکن نشد: ' + e.message; $('status').textContent = 'خطا'; }
