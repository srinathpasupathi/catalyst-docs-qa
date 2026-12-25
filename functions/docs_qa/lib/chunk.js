'use strict';
// Cuts Markdown into passages. Every passage knows its headings and its lines,
// so that a citation can say where the text is.
const MAX_CHARS = 1500;

function chunkMarkdown(markdown, max = MAX_CHARS) {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const chunks = [];
  const path = []; // current headings, by level
  let block = []; // lines up to the next blank line: [{ text, line }]
  let passage = [];
  let fence = null;
  let start = 0;

  // Front matter is settings, not content.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) start = end + 1;
  }

  const size = (items) => items.reduce((sum, l) => sum + l.text.length + 1, 0);
  function endPassage() {
    while (passage.length && !passage[0].text.trim()) passage.shift();
    while (passage.length && !passage.at(-1).text.trim()) passage.pop();
    if (passage.length) {
      chunks.push({
        heading: path.filter(Boolean).join(' > ').slice(0, 255),
        firstLine: passage[0].line,
        lastLine: passage.at(-1).line,
        body: passage.map((l) => l.text).join('\n'),
      });
    }
    passage = [];
  }
  function endBlock() {
    if (passage.length && size(passage) + size(block) > max) endPassage();
    for (const item of block) {
      if (passage.length && size(passage) + item.text.length + 1 > max) endPassage();
      passage.push(item);
    }
    block = [];
  }

  for (let i = start; i < lines.length; i++) {
    const text = lines[i];
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    } else if (mark) {
      fence = mark[1];
    }
    const heading = !fence && !mark && /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(text);
    if (heading) {
      endBlock();
      endPassage();
      path.length = heading[1].length - 1;
      path.push(heading[2] || '');
      continue;
    }
    for (const part of split(text, max - 1)) block.push({ text: part, line: i + 1 });
    if (!text.trim() && !fence) endBlock();
  }
  endBlock();
  endPassage();
  return chunks;
}

// Cuts one very long line, between words if possible and never inside a character.
function split(text, max) {
  const parts = [];
  while (text.length > max) {
    let at = text.lastIndexOf(' ', max);
    if (at < max / 2) at = max;
    if (/[\uD800-\uDBFF]/.test(text[at - 1])) at--;
    parts.push(text.slice(0, at));
    text = text.slice(at);
  }
  parts.push(text);
  return parts;
}

module.exports = { chunkMarkdown };
