'use strict';
// The only file that talks to Catalyst.
const { zcAuth, UserManagement } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { AppError } = require('./errors');

const UNIQUE = { Documents: 'revision_key', Chunks: 'chunk_key' };
const MAX_ROWS = 300; // ZCQL refuses a larger LIMIT
const BATCH = 200; // the documented most for deleteRows, used for inserts too
const VERSIONS_PER_QUERY = 20;
let uniqueColumnsChecked = false;
// Passages of a version never change, so a warm function can keep them.
let cache = new Map();

const connect = (req) => ({ getUser: () => getUser(req), getStore: () => getStore(req) });

// User scope: Catalyst says who is calling and which role they have. Nothing in the
// body, the query or the browser's own headers is used for that.
async function getUser(req) {
  let raw;
  try {
    const app = await zcAuth.init(req, { scope: 'user' });
    // Always pass the app to the service class, so calls run with the scope you chose.
    raw = await new UserManagement(app).getCurrentUser();
  } catch (err) {
    // init throws one of these two codes when nobody is signed in.
    const signedOut = err && (err.statusCode === 401 || ['app/AUTH_ERROR', 'app/INVALID_CREDENTIAL'].includes(err.code));
    if (!signedOut) throw err;
  }
  if (!raw || !raw.user_id) throw new AppError(401, 'signed_out', 'Sign in first');
  const user = toUser(raw);
  if (!user.active) throw new AppError(403, 'inactive', 'This account is not active');
  return user;
}

function toUser(raw) {
  return {
    id: String(raw.user_id),
    name: ([raw.first_name, raw.last_name].filter(Boolean).join(' ') || 'No name').slice(0, 255),
    role: (raw.role_details && raw.role_details.role_name) || '',
    active: raw.status === 'ACTIVE',
  };
}

// Admin scope: app users have no permission on the tables, so nobody can go around
// this function with the browser SDK. Call this only after getUser has succeeded.
async function getStore(req) {
  const app = await zcAuth.init(req, { scope: 'admin' });
  const datastore = new Datastore(app);

  // Rows come back wrapped as { TableName: { ... } }.
  const query = async (table, zcql) => (await datastore.executeZCQLQuery(zcql)).map((row) => row[table]);

  // Without LIMIT a SELECT stops at 300 rows and does not say so. The first row is number 1, not 0.
  async function selectAll(table, where) {
    const rows = [];
    for (;;) {
      const page = await query(table, `SELECT * FROM ${table}${where} ORDER BY ROWID ASC LIMIT ${rows.length + 1},${MAX_ROWS}`);
      rows.push(...page);
      if (page.length < MAX_ROWS) return rows;
    }
  }

  async function loadChunks(versions) {
    const rows = [];
    for (let i = 0; i < versions.length; i += VERSIONS_PER_QUERY) {
      const some = versions.slice(i, i + VERSIONS_PER_QUERY).map(str).join(',');
      rows.push(...await selectAll('Chunks', ` WHERE version_id IN (${some})`));
    }
    return rows.map(toChunk);
  }

  return {
    // Two documents with one name, or a passage saved twice, would spoil the answers. So refuse to write.
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of Object.entries(UNIQUE)) {
        const column = (await datastore.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    // One row per revision. documents.js decides which one counts.
    listRevisions: async (key) => (await selectAll('Documents', key ? ` WHERE doc_key = ${str(key)}` : '')).map(toDocument),
    insertRevision: (d) => datastore.table('Documents').insertRow({
      revision_key: `${d.key}-${d.revision}`,
      doc_key: d.key,
      revision: d.revision,
      doc_name: d.name,
      version_id: d.version,
      content_hash: d.contentHash,
      chunk_count: d.chunkCount,
      updated_at: d.updatedAt,
      updated_by: d.updatedBy,
    }),
    deleteRevision: (d) => datastore.table('Documents').deleteRow(d.rowId),

    async insertChunks(chunks) {
      for (let i = 0; i < chunks.length; i += BATCH) {
        await datastore.table('Chunks').insertRows(chunks.slice(i, i + BATCH).map((c) => ({
          chunk_key: c.key,
          doc_key: c.docKey,
          version_id: c.version,
          chunk_number: c.number,
          heading: c.heading,
          first_line: c.firstLine,
          last_line: c.lastLine,
          body: c.body,
        })));
      }
    },
    loadChunks,
    async loadChunksCached(versions) {
      const missing = versions.filter((v) => !cache.has(v));
      const loaded = Map.groupBy(await loadChunks(missing), (c) => c.version);
      const known = cache;
      cache = new Map(versions.map((v) => [v, known.get(v) || loaded.get(v) || []]));
      return versions.flatMap((v) => known.get(v) || loaded.get(v) || []);
    },
    forgetChunks: () => { cache = new Map(); },
    async deleteChunks(version) {
      const ids = (await selectAll('Chunks', ` WHERE version_id = ${str(version)}`)).map((r) => String(r.ROWID));
      for (let i = 0; i < ids.length; i += BATCH) await datastore.table('Chunks').deleteRows(ids.slice(i, i + BATCH));
    },
  };
}

// ZCQL has no bind parameters. Only hashes and UUIDs are put into a query,
// so refuse everything else instead of trying to escape it.
function str(value) {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(value)) throw new Error('Unsafe text in a ZCQL query');
  return `'${value}'`;
}

// Data Store returns numbers as text, so convert them here.
const toDocument = (r) => ({
  rowId: String(r.ROWID),
  key: r.doc_key,
  revision: Number(r.revision),
  name: r.doc_name,
  version: r.version_id,
  contentHash: r.content_hash,
  chunkCount: Number(r.chunk_count),
  updatedAt: Number(r.updated_at),
});
const toChunk = (r) => ({
  key: r.chunk_key,
  version: r.version_id,
  heading: r.heading || '',
  firstLine: Number(r.first_line),
  lastLine: Number(r.last_line),
  body: r.body,
});

module.exports = { connect };
