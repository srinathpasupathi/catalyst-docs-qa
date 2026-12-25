'use strict';
const { NOT_FOUND } = require('./claude');

// Turns the model's reply into an answer, and trusts no citation without a look:
// each must name a passage that was sent, with a quote that is really in it.
function checkAnswer(parts, passages) {
  const sources = [];
  const checked = parts.map(({ text, citations }) => {
    const numbers = citations.map(({ passage: index, quote }) => {
      const passage = Number.isInteger(index) ? passages[index] : undefined;
      if (!passage || typeof quote !== 'string' || !quote.trim() || !passage.body.includes(quote.trim())) {
        throw new Error('The model cited something that is not in the passages');
      }
      let source = sources.find((s) => s.key === passage.key);
      if (!source) {
        source = {
          number: sources.length + 1, key: passage.key, document: passage.document, heading: passage.heading,
          firstLine: passage.firstLine, lastLine: passage.lastLine, quotes: [],
        };
        sources.push(source);
      }
      if (!source.quotes.includes(quote.trim())) source.quotes.push(quote.trim());
      return source.number;
    });
    return { text, sources: [...new Set(numbers)] };
  });
  // An answer without any source is not an answer from the documents.
  if (!sources.length || checked.some((p) => p.text.includes(NOT_FOUND))) return { found: false, parts: [], sources: [] };
  return { found: true, parts: checked, sources };
}

module.exports = { checkAnswer };
