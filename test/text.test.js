'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chunkMarkdown } = require('../functions/docs_qa/lib/chunk');
const { rank, words } = require('../functions/docs_qa/lib/rank');
const { checkAnswer } = require('../functions/docs_qa/lib/answer');

test('passages know their headings and lines', () => {
  const chunks = chunkMarkdown('Intro\n\n# A\n\none\n\n## B ##\ntwo\nthree\n\n# C\nfour');
  assert.deepEqual(chunks, [
    { heading: '', firstLine: 1, lastLine: 1, body: 'Intro' },
    { heading: 'A', firstLine: 5, lastLine: 5, body: 'one' },
    { heading: 'A > B', firstLine: 8, lastLine: 9, body: 'two\nthree' },
    { heading: 'C', firstLine: 12, lastLine: 12, body: 'four' },
  ]);
});

test('a skipped heading level does not leave an old heading behind', () => {
  const chunks = chunkMarkdown('# A\n## B\nx\n# C\n### D\ny');
  assert.deepEqual(chunks.map((c) => c.heading), ['A > B', 'C > D']);
});

test('a # inside a code block is not a heading', () => {
  const [chunk, ...rest] = chunkMarkdown('# A\n~~~sh\n# comment\n```\n# more\n~~~\nend');
  assert.equal(rest.length, 0);
  assert.equal(chunk.heading, 'A');
  assert.match(chunk.body, /# comment[\s\S]*# more[\s\S]*end/);
  assert.equal(chunkMarkdown('#hashtag')[0].body, '#hashtag');
});

test('front matter is left out and line numbers stay right', () => {
  assert.deepEqual(chunkMarkdown('---\ntitle: x\n---\nhello'), [{ heading: '', firstLine: 4, lastLine: 4, body: 'hello' }]);
  assert.equal(chunkMarkdown('---\nno end').at(-1).body, '---\nno end');
});

test('nothing gets lost or too long, whatever the text looks like', () => {
  const long = 'word '.repeat(400);
  const emoji = '\u{1F600}'.repeat(700);
  const text = ['# H', long, '', 'x'.repeat(3000), '', emoji, '', ...Array(200).fill('- item'), '', '```', 'code', '', 'code', '```'].join('\r\n');
  const chunks = chunkMarkdown(text, 500);
  const squeeze = (s) => s.replace(/\s/g, '');
  assert.equal(squeeze(chunks.map((c) => c.body).join('')), squeeze(text.replace('# H', '')));
  for (const c of chunks) {
    assert.ok(c.body.length <= 500 && c.body.trim());
    assert.ok(c.body.isWellFormed(), 'no character was cut in half');
    assert.ok(c.firstLine <= c.lastLine);
  }
});

test('text without content gives no passages', () => {
  for (const text of ['', '\n \n', '# Only a heading', '---\na: b\n---\n']) assert.deepEqual(chunkMarkdown(text), []);
});

const passages = [
  { key: 'a', document: 'returns.md', heading: 'Returns > Refunds', body: 'Refunds take up to 5 working days.' },
  { key: 'b', document: 'shipping.md', heading: 'Shipping', body: 'Orders above 50 EUR ship free. Orders leave the same day.' },
  { key: 'c', document: 'office.md', heading: 'Office', body: 'The office has a refund desk, a kitchen, a garden, a library and many rooms for guests and staff.' },
];

test('the passage about the question comes first, others without a common word stay out', () => {
  assert.deepEqual(rank('How long does a refund take?', passages, 5).map((p) => p.key), ['a', 'c']);
  assert.deepEqual(rank('refund', passages, 1).map((p) => p.key), ['a']);
});

test('rare words count more than common ones', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ key: `n${i}`, document: 'd', heading: '', body: 'order order order' }));
  const rare = { key: 'z', document: 'd', heading: '', body: 'order voucher' };
  assert.equal(rank('order voucher', [...many, rare], 3)[0].key, 'z');
});

test('a short passage beats a long one with the same words', () => {
  const chunk = (key, body) => ({ key, document: 'd', heading: '', body });
  assert.equal(rank('refund', [chunk('long', `refund ${'filler '.repeat(200)}`), chunk('short', 'refund soon')], 2)[0].key, 'short');
});

test('questions without a usable word find nothing', () => {
  for (const question of ['what is the', '???', '', 'zebra']) assert.deepEqual(rank(question, passages, 5), []);
  assert.deepEqual(rank('refund', [], 5), []);
});

test('words are compared without case, accents stay, plurals match', () => {
  assert.deepEqual(words('The Refunds of CAFÉ status class 50'), ['refund', 'café', 'status', 'class', '50']);
  assert.deepEqual(words('பதில் தமிழ்'), ['பதில்', 'தமிழ்']);
  assert.deepEqual(words('constructor __proto__'), ['constructor', 'proto']);
});

const cite = (passage, quote) => ({ text: 'x', citations: [{ passage, quote }] });

test('a valid citation becomes a numbered source with its place in the document', () => {
  const [a, b] = passages.map((p) => ({ ...p, firstLine: 3, lastLine: 4 }));
  const result = checkAnswer([
    { text: 'It takes 5 days', citations: [{ passage: 0, quote: 'Refunds take up to 5 working days.' }, { passage: 0, quote: '5 working days. '.trim() }] },
    { text: ' and ', citations: [] },
    { text: 'shipping is free', citations: [{ passage: 1, quote: 'Orders above 50 EUR ship free. ' }] },
  ], [a, b]);
  assert.equal(result.found, true);
  assert.deepEqual(result.parts.map((p) => p.sources), [[1], [], [2]]);
  assert.deepEqual(result.sources.map((s) => [s.number, s.key, s.document, s.firstLine, s.lastLine, s.quotes.length]), [[1, 'a', 'returns.md', 3, 4, 2], [2, 'b', 'shipping.md', 3, 4, 1]]);
});

test('a citation that does not point to a passage we sent is refused', () => {
  for (const [index, quote] of [[3, 'Refunds'], [-1, 'Refunds'], [undefined, 'Refunds'], ['0', 'Refunds'], [0, 'Refunds take 2 days'], [1, 'Refunds take'], [0, ''], [0, ' '], [0, undefined]]) {
    assert.throws(() => checkAnswer([cite(0, 'Refunds'), cite(index, quote)], passages), /not in the passages/, `${index} ${quote}`);
  }
});

test('no citation, or NOT_FOUND, means not found', () => {
  const nothing = { found: false, parts: [], sources: [] };
  assert.deepEqual(checkAnswer([{ text: 'Paris is the capital of France.', citations: [] }], passages), nothing);
  assert.deepEqual(checkAnswer([{ text: 'NOT_FOUND', citations: [] }], passages), nothing);
  assert.deepEqual(checkAnswer([cite(0, 'Refunds'), { text: 'NOT_FOUND', citations: [] }], passages), nothing);
  assert.deepEqual(checkAnswer([], passages), nothing);
});
