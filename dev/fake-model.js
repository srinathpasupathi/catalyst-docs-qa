'use strict';
// Stands in for lib/claude.js: "answers" with the first line of the best passage.
async function fakeModel({ passages }) {
  const quote = passages[0].body.split('\n')[0];
  return { parts: [{ text: `(Fake answer) ${quote}`, citations: [{ passage: 0, quote }] }] };
}

module.exports = { fakeModel };
