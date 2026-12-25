'use strict';
// Keyword ranking with BM25. It compares words, not meanings: "holiday" does not
// find "vacation". There are no embeddings here.
const K1 = 1.2;
const B = 0.75;
const HEADING_WEIGHT = 2; // a word in a heading counts like two in the text
const STOP_WORDS = new Set(('a about an and any are as at be been but by can could did do does for from had has have how i if in is it its '
  + 'may me my no not of on or our should so some such that the their them then there these they this to us was we were what when where which who '
  + 'why will with would you your').split(' '));

function words(text) {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [])
    .filter((w) => !STOP_WORDS.has(w))
    // "refunds" and "refund" are the same word. Not for "is", "class" or "status".
    .map((w) => (/[^sui]s$/.test(w) && w.length > 3 ? w.slice(0, -1) : w));
}

// Returns the best passages, best first. Passages without any word of the question are left out.
function rank(question, chunks, limit) {
  const wanted = [...new Set(words(question))];
  if (!wanted.length || !chunks.length) return [];
  const indexed = chunks.map((chunk) => {
    const counts = new Map();
    const add = (list, weight) => { for (const w of list) counts.set(w, (counts.get(w) || 0) + weight); };
    const body = words(chunk.body);
    add(body, 1);
    add(words(`${chunk.document} ${chunk.heading}`), HEADING_WEIGHT);
    return { chunk, counts, length: body.length };
  });
  const average = indexed.reduce((sum, d) => sum + d.length, 0) / indexed.length || 1;
  const rarity = new Map(wanted.map((w) => {
    const n = indexed.filter((d) => d.counts.has(w)).length;
    return [w, Math.log(1 + (indexed.length - n + 0.5) / (n + 0.5))];
  }));
  return indexed
    .map(({ chunk, counts, length }) => {
      let score = 0;
      for (const w of wanted) {
        const n = counts.get(w) || 0;
        score += rarity.get(w) * ((n * (K1 + 1)) / (n + K1 * (1 - B + (B * length) / average)));
      }
      return { ...chunk, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1))
    .slice(0, limit);
}

module.exports = { rank, words };
