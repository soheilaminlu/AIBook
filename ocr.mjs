import { createWorker } from 'tesseract.js';
import { createCanvas } from '@napi-rs/canvas';
import { mkdir, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
let queue = Promise.resolve();
export function recognizePage(pdf, number, root) {
  const task = queue.then(async () => {
    const langPath = path.join(root, 'cache', 'ocr-languages');
    await mkdir(langPath, { recursive: true });
    for (const lang of ['eng', 'fas']) {
      const data = require(`@tesseract.js-data/${lang}`);
      await copyFile(path.join(data.langPath, `${lang}.traineddata.gz`), path.join(langPath, `${lang}.traineddata.gz`));
    }
    const page = await pdf.getPage(number);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 3500 / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const worker = await createWorker(['eng', 'fas'], 1, { langPath, cachePath: langPath });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '3' });
      const result = await worker.recognize(canvas.toBuffer('image/png'));
      return result.data.text.trim();
    } finally { await worker.terminate(); canvas.width = 1; canvas.height = 1; }
  });
  queue = task.catch(() => {});
  return task;
}
