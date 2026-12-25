'use strict';
const crypto = require('node:crypto');
const { chunkMarkdown } = require('./chunk');
const { rank } = require('./rank');
const { checkAnswer } = require('./answer');
const { AppError } = require('./errors');

const PASSAGES = 6; // sent to the model for one question
const MAX_CHUNKS = 3000; // in all documents together, because every question looks at all of them
const MAX_QUESTION = 500;

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const isDuplicate = (err) => Boolean(err) && err.code === 'DUPLICATE_VALUE';

function createDocuments({ store, askModel, config, now = Date.now, log = console }) {
  const editorsOnly = (user) => {
    if (!config.editorRoles.includes(user.role)) throw new AppError(403, 'editors_only', 'Only editors can change the documents');
  };
  const view = (d) => ({ key: d.key, name: d.name, passages: d.chunkCount, updatedAt: d.updatedAt });

  function text(value, name, max) {
    const clean = typeof value === 'string' ? value.trim() : '';
    if (!clean) throw new AppError(400, 'invalid_input', `${name} is required`);
    if (clean.length > max) throw new AppError(400, 'invalid_input', `${name} can have at most ${max} characters`);
    return clean;
  }

  // Old passages are invisible as soon as the document points elsewhere, so a failure here does no harm.
  async function tidy(version) {
    try {
      await store.deleteChunks(version);
    } catch (err) {
      log.error(`Could not delete unused passages of version ${version}: ${err && (err.code || err.message)}`);
    }
  }

  async function saveChunks(docKey, version, chunks) {
    const rows = chunks.map((c, i) => ({ ...c, key: `${version}-${i}`, docKey, version, number: i }));
    try {
      await store.insertChunks(rows);
    } catch (err) {
      // The SDK sends a write again after a lost connection, so these can be our own rows.
      if (!isDuplicate(err)) throw err;
      const saved = new Set((await store.loadChunks([version])).map((c) => c.key));
      const missing = rows.filter((r) => !saved.has(r.key));
      if (missing.length) await store.insertChunks(missing);
    }
    // Count again before anybody can see it.
    const saved = new Set((await store.loadChunks([version])).map((c) => c.key));
    if (saved.size !== rows.length || rows.some((r) => !saved.has(r.key))) throw new Error('Not every passage was saved');
  }

  // Each save adds a row with the next revision number, and the highest one counts.
  function newest(revisions) {
    const documents = new Map();
    for (const d of revisions) if (!documents.has(d.key) || documents.get(d.key).revision < d.revision) documents.set(d.key, d);
    return [...documents.values()];
  }
  const listDocuments = async () => newest(await store.listRevisions());

  // Oldest first, so that an old text can never become the newest one that is left.
  async function removeRevisions(revisions) {
    for (const d of revisions.toSorted((a, b) => a.revision - b.revision)) {
      await store.deleteRevision(d);
      await tidy(d.version);
    }
  }

  // All passages of all documents, never a mix of an old and a new version.
  async function loadAll() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const documents = await listDocuments();
      const chunks = await store.loadChunksCached(documents.map((d) => d.version));
      const byVersion = Map.groupBy(chunks, (c) => c.version);
      const complete = documents.every((d) => (byVersion.get(d.version) || []).length === d.chunkCount);
      if (complete) return documents.flatMap((d) => byVersion.get(d.version).map((c) => ({ ...c, document: d.name })));
      // A document was replaced while we were reading. Look again.
      store.forgetChunks();
    }
    throw new AppError(503, 'changing', 'The documents are being updated. Please try again.');
  }

  return {
    async list() {
      return (await listDocuments()).map(view).sort((a, b) => a.name.localeCompare(b.name));
    },

    // Saves the passages first, then inserts the next revision of the document in one
    // write. Until then, and if anything fails, the old text stays in use. revision_key is
    // unique, so of two people who replace the same revision only one can succeed.
    async save(user, body) {
      editorsOnly(user);
      const name = text(body.name, 'name', 200);
      if (typeof body.markdown !== 'string') throw new AppError(400, 'invalid_input', 'markdown is required');
      const chunks = chunkMarkdown(body.markdown);
      if (!chunks.length) throw new AppError(400, 'invalid_input', 'There is no text in this document');
      await store.assertUniqueColumns();

      const key = sha256(name);
      const contentHash = sha256(body.markdown);
      const documents = await listDocuments();
      const old = documents.find((d) => d.key === key);
      if (old && old.contentHash === contentHash) return { changed: false, document: view(old) };
      const others = documents.reduce((sum, d) => sum + (d.key === key ? 0 : d.chunkCount), 0);
      if (others + chunks.length > MAX_CHUNKS) throw new AppError(413, 'too_many', `All documents together can have at most ${MAX_CHUNKS} passages`);

      const version = crypto.randomUUID();
      try {
        await saveChunks(key, version, chunks);
      } catch (err) {
        await tidy(version);
        throw err;
      }
      const next = {
        key, name, version, contentHash, revision: old ? old.revision + 1 : 1, chunkCount: chunks.length, updatedAt: now(), updatedBy: user.id,
      };
      await store.insertRevision(next).catch((err) => { if (!isDuplicate(err)) throw err; });
      // Who won? A duplicate can be our own row, sent twice by the SDK, so look instead of guessing.
      const revisions = await store.listRevisions(key);
      const [current] = newest(revisions);
      if (!current || current.version !== version) {
        const late = revisions.find((d) => d.version === version);
        if (late) await store.deleteRevision(late);
        await tidy(version);
        throw new AppError(409, 'changed', 'Somebody else changed this document at the same moment. Please try again.');
      }
      try {
        await removeRevisions(revisions.filter((d) => d.version !== version));
      } catch (err) {
        // The new text is in use already. The next save or a delete removes the rest.
        log.error(`Could not delete old revisions: ${err && (err.code || err.message)}`);
      }
      return { changed: true, document: view(current) };
    },

    async remove(user, key) {
      editorsOnly(user);
      if (!/^[0-9a-f]{64}$/.test(key)) throw new AppError(404, 'not_found', 'No such document');
      const revisions = await store.listRevisions(key);
      if (!revisions.length) throw new AppError(404, 'not_found', 'No such document');
      await removeRevisions(revisions);
      return { deleted: newest(revisions)[0].name };
    },

    async ask(body) {
      const question = text(body.question, 'question', MAX_QUESTION);
      const passages = rank(question, await loadAll(), PASSAGES);
      // Nothing to cite, so there is no reason to ask the model.
      if (!passages.length) return { found: false, parts: [], sources: [] };
      const { parts } = await askModel({ question, passages });
      return checkAnswer(parts, passages);
    },
  };
}

module.exports = { createDocuments, MAX_CHUNKS };
