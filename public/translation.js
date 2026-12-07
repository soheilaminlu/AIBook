// Isolate Latin phrases so surrounding Persian punctuation keeps its RTL order.
// Build DOM nodes instead of HTML to preserve literal text and safe copying.
const latinWord = String.raw`[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f0-9]*(?:[._:/@+#=−–\-][A-Za-z\u00c0-\u024f0-9]+)*`;
const phrase = `${latinWord}(?:[ \\t]+(?:${latinWord}|[0-9]+(?:[.,][0-9]+)*))*`;
const runs = new RegExp(`https?:\\/\\/[^\\s<>\u0600-\u06ff]+|\\(${phrase}\\)|\\[${phrase}\\]|${phrase}|[0-9]+(?:[.,:/−–\\-][0-9]+)*(?:%)?`, 'gu');

export function renderTranslation(container, text) {
  const fragment = document.createDocumentFragment();
  for (const [index, block] of text.split(/(\n\s*\n)/).entries()) {
    if (index % 2) { fragment.append(document.createTextNode(block)); continue; }
    const paragraph = document.createElement('p');
    // A paragraph beginning with an English term can still be Persian.
    paragraph.dir = /[\u0600-\u06ff]/u.test(block) ? 'rtl' : 'auto';
    let offset = 0;
    for (const match of block.matchAll(runs)) {
      paragraph.append(document.createTextNode(block.slice(offset, match.index)));
      const isolated = document.createElement('bdi');
      isolated.dir = 'ltr';
      isolated.textContent = match[0];
      paragraph.append(isolated);
      offset = match.index + match[0].length;
    }
    paragraph.append(document.createTextNode(block.slice(offset)));
    fragment.append(paragraph);
  }
  container.replaceChildren(fragment);
}
