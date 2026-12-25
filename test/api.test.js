'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { TABLES, USERS } = require('../dev/fixtures');
const { fakeModel } = require('../dev/fake-model');
const { createHandler } = require('../functions/docs_qa/lib/app');

const LIB = path.join(__dirname, '../functions/docs_qa/lib');
const STORE = require.resolve('../functions/docs_qa/lib/store');
const START = Date.UTC(2026, 11, 25, 10);
const logged = [];
let clock;
let fake;
let server;
let base;

const DOCS = path.join(__dirname, '../dev/sample-docs');
const RETURNS = fs.readFileSync(path.join(DOCS, 'returns.md'), 'utf8');
const SHIPPING = fs.readFileSync(path.join(DOCS, 'shipping.md'), 'utf8');
let asked;
let askModel;

async function startApi() {
  delete require.cache[STORE]; // forget the checked columns and the kept passages
  const handler = createHandler({
    connect: require(STORE).connect,
    askModel: (input) => { asked.push(input); return askModel(input); },
    config: { editorRoles: ['Editor'] },
    now: () => clock++,
    log: { error: (line) => logged.push(line) },
  });
  server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders(req.headers['x-test-user']));
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}
const stopApi = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });

before(async () => {
  fake = createFakeCatalyst({ tables: structuredClone(TABLES), users: {} });
  await fake.start();
});
after(() => fake.stop());
beforeEach(async () => {
  for (const table of Object.keys(fake.rows)) fake.rows[table] = [];
  Object.assign(fake.users, structuredClone(USERS));
  fake.log.length = 0;
  fake.intercept = async () => undefined;
  logged.length = 0;
  asked = [];
  askModel = fakeModel;
  clock = START;
  await startApi();
});
afterEach(stopApi);

async function call(user, method, url, body, headers = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(user && { 'x-test-user': user }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
const save = (name, markdown, user = 'edith') => call(user, 'POST', '/documents', { name, markdown });
const ask = (question, user = 'rahul') => call(user, 'POST', '/ask', { question });
// Loses the answer to the first matching call after the work is done. The SDK then sends it again.
function dropOnce(matches) {
  let done = false;
  fake.intercept = async (request) => {
    if (done || !matches(request)) return undefined;
    done = true;
    return 'drop';
  };
}
const isInsert = (table) => (r) => r.method === 'POST' && r.path === `/table/${table}/row`;
const isRevision = isInsert('Documents');
const NOT_FOUND = { found: false, parts: [], sources: [] };

test('signed-out visitors get 401 on every route, and neither a table nor the model is touched', async () => {
  for (const [method, url, body] of [['GET', '/me'], ['GET', '/documents'], ['POST', '/documents', { name: 'a', markdown: 'b' }],
    ['DELETE', `/documents/${'a'.repeat(64)}`], ['POST', '/ask', { question: 'refund' }], ['GET', '/nope']]) {
    assert.equal((await call(undefined, method, url, body)).status, 401, `${method} ${url}`);
  }
  assert.deepEqual(fake.log, []);
  assert.deepEqual(asked, []);
});

test('only editors change documents, everybody signed in may ask', async () => {
  await save('returns.md', RETURNS);
  const [{ key }] = (await call('rahul', 'GET', '/documents')).body;
  assert.equal((await save('x.md', 'x', 'rahul')).status, 403);
  assert.equal((await call('rahul', 'DELETE', `/documents/${key}`)).status, 403);
  assert.equal((await call('rahul', 'POST', '/documents?role=Editor', { name: 'x', markdown: 'x', role: 'Editor' }, { 'x-role': 'Editor' })).status, 403);
  assert.equal(fake.rows.Documents.length, 1);
  assert.equal((await ask('refund')).body.found, true);
  fake.users.edith.status = 'DISABLED';
  assert.equal((await save('x.md', 'x')).status, 403);
});

test('an answer names the document, the section, the lines and the quote', async () => {
  await save('returns.md', RETURNS);
  await save('shipping.md', SHIPPING);
  const { status, body } = await ask('How much does standard delivery cost?');
  assert.equal(status, 200);
  assert.equal(body.found, true);
  const [source] = body.sources;
  assert.deepEqual([source.document, source.heading, source.firstLine, source.lastLine], ['shipping.md', 'Shipping > Costs', 7, 7]);
  assert.equal(SHIPPING.split('\n')[source.firstLine - 1], source.quotes[0]);
  assert.deepEqual(body.parts[0].sources, [1]);
});

test('a question without a matching word is not found, and the model is not asked', async () => {
  assert.deepEqual((await ask('refund')).body, NOT_FOUND, 'no documents at all');
  await save('returns.md', RETURNS);
  assert.deepEqual((await ask('Who won the football match?')).body, NOT_FOUND);
  assert.deepEqual(asked, []);
});

test('an answer from general knowledge, without a citation, is not found', async () => {
  await save('returns.md', RETURNS);
  askModel = async () => ({ parts: [{ text: 'Refunds usually take a week.', citations: [] }] });
  assert.deepEqual((await ask('refund')).body, NOT_FOUND);
  askModel = async () => ({ parts: [{ text: 'NOT_FOUND', citations: [] }] });
  assert.deepEqual((await ask('refund')).body, NOT_FOUND);
  assert.equal(asked.length, 2);
});

test('an invented citation is an error, never an answer', async () => {
  await save('returns.md', RETURNS);
  for (const citation of [{ passage: 99, quote: 'Refunds' }, { passage: 0, quote: 'Refunds take one hour' }]) {
    askModel = async () => ({ parts: [{ text: 'INVENTED', citations: [citation] }] });
    const { status, body } = await ask('refund');
    assert.equal(status, 500);
    assert.equal(JSON.stringify(body).includes('INVENTED'), false);
  }
});

test('the model gets at most six passages', async () => {
  await save('long.md', Array.from({ length: 20 }, (_, i) => `# Part ${i}\nrefund ${i}`).join('\n'));
  await ask('refund');
  assert.equal(asked[0].passages.length, 6);
});

test('replacing a document leaves nothing of the old text', async () => {
  await save('returns.md', RETURNS);
  const result = (await save('returns.md', '# Returns\nRefunds take 9 days.')).body;
  assert.equal(result.changed, true);
  assert.equal(fake.rows.Documents.length, 1);
  assert.deepEqual(fake.rows.Chunks.map((c) => c.body), ['Refunds take 9 days.']);
  await ask('refund days card receipt');
  assert.deepEqual(asked[0].passages.map((p) => p.body), ['Refunds take 9 days.']);
});

test('saving the same text again changes nothing', async () => {
  await save('returns.md', RETURNS);
  const before = structuredClone(fake.rows);
  assert.equal((await save('returns.md', RETURNS)).body.changed, false);
  assert.deepEqual(fake.rows, before);
});

test('a deleted document is no longer used, also by a warm function', async () => {
  await save('returns.md', RETURNS);
  assert.equal((await ask('refund')).body.found, true);
  const [{ key }] = (await call('edith', 'GET', '/documents')).body;
  assert.equal((await call('edith', 'DELETE', `/documents/${key}`)).status, 200);
  assert.deepEqual((await ask('refund')).body, NOT_FOUND);
  assert.deepEqual(fake.rows, { Documents: [], Chunks: [] });
  for (const other of [key, 'x', `${key}'`]) assert.equal((await call('edith', 'DELETE', `/documents/${encodeURIComponent(other)}`)).status, 404);
});

test('if saving fails half way, the old text stays in use', async () => {
  await save('returns.md', RETURNS);
  const old = structuredClone(fake.rows);
  fake.intercept = async (r) => (isInsert('Chunks')(r) ? { status: 500, code: 'INTERNAL' } : undefined);
  assert.equal((await save('returns.md', '# New\nnew')).status, 500);
  assert.deepEqual(fake.rows, old);
  fake.intercept = async (r) => (isRevision(r) ? { status: 500, code: 'INTERNAL' } : undefined);
  assert.equal((await save('returns.md', '# New\nnew')).status, 500);
  assert.equal(fake.rows.Documents[0].version_id, old.Documents[0].version_id);
  assert.match((await ask('refund')).body.parts[0].text, /within 30 days/);
});

test('passages, a new document and a new version are saved once when the SDK sends them again', async () => {
  for (const [matches, markdown] of [[isInsert('Chunks'), 'one'], [isRevision, 'two'], [isInsert('Chunks'), 'three']]) {
    fake.log.length = 0;
    dropOnce(matches);
    assert.equal((await save('a.md', markdown)).status, 200, markdown);
    assert.equal(fake.log.filter(matches).length, 2, 'the SDK did send it twice');
    assert.deepEqual(fake.rows.Chunks.map((c) => c.body), [markdown]);
  }
  dropOnce(isInsert('Documents'));
  assert.equal((await save('b.md', 'four')).status, 200);
  assert.deepEqual(fake.rows.Chunks.map((c) => c.body), ['three', 'four']);
  assert.equal(fake.rows.Documents.length, 2);
});

for (const kind of ['new', 'existing']) {
  test(`when two editors save the same ${kind} document at once, one wins completely`, async () => {
    if (kind === 'existing') await save('a.md', 'start');
    let release;
    let waiting = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    fake.intercept = async (r) => {
      if (!isRevision(r)) return undefined;
      if (++waiting === 2) release();
      return gate;
    };
    const results = await Promise.all([save('a.md', 'first'), save('a.md', 'second')]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const winner = results[0].status === 200 ? 'first' : 'second';
    assert.deepEqual(fake.rows.Chunks.map((c) => c.body), [winner]);
    assert.equal(fake.rows.Documents.length, 1);
    assert.equal(fake.rows.Documents[0].version_id, fake.rows.Chunks[0].version_id);
  });
}

test('an editor who started from an old version cannot overwrite a newer one', async () => {
  await save('a.md', 'start');
  let nested = false;
  fake.intercept = async (r) => {
    if (nested || !isRevision(r)) return undefined;
    nested = true;
    assert.equal((await save('a.md', 'newer')).status, 200);
    return undefined;
  };
  assert.equal((await save('a.md', 'late')).status, 409);
  assert.deepEqual(fake.rows.Chunks.map((c) => c.body), ['newer']);
});

test('a save that arrives after two newer ones is refused, even if its revision number is free again', async () => {
  await save('a.md', 'one');
  let nested = false;
  fake.intercept = async (r) => {
    if (nested || !isRevision(r)) return undefined;
    nested = true;
    await save('a.md', 'two');
    await save('a.md', 'three'); // removes revision 2, which the late save is about to use
    return undefined;
  };
  assert.equal((await save('a.md', 'late')).status, 409);
  assert.deepEqual(fake.rows.Documents.map((d) => d.revision), ['3']);
  assert.deepEqual(fake.rows.Chunks.map((c) => c.body), ['three']);
});

test('if old revisions cannot be deleted, the new text is used and the next save cleans up', async () => {
  await save('returns.md', RETURNS);
  fake.intercept = async (r) => (r.method === 'DELETE' ? { status: 500, code: 'INTERNAL' } : undefined);
  assert.equal((await save('returns.md', '# Returns\nRefunds take 9 days.')).status, 200);
  assert.equal(fake.rows.Documents.length, 2);
  assert.match((await ask('refund')).body.parts[0].text, /9 days/);
  assert.equal((await call('rahul', 'GET', '/documents')).body.length, 1);
  fake.intercept = async () => undefined;
  assert.equal((await save('returns.md', '# Returns\nRefunds take 7 days.')).status, 200);
  assert.deepEqual(fake.rows.Documents.map((d) => d.revision), ['3']);
  assert.deepEqual(fake.rows.Chunks.map((c) => c.body), ['Refunds take 7 days.']);
});

test('a question during a replacement gets the new text, not half of a document', async () => {
  await save('returns.md', RETURNS);
  await stopApi();
  await startApi(); // nothing kept in memory
  let replaced = false;
  fake.intercept = async (r) => {
    if (replaced || r.path !== '/query' || !r.body.query.includes('FROM Chunks')) return undefined;
    replaced = true;
    assert.equal((await save('returns.md', '# Returns\nRefunds take 9 days.')).status, 200);
    return undefined;
  };
  assert.match((await ask('refund')).body.parts[0].text, /9 days/);
});

test('if passages are missing in the table, the answer is an error and not a guess', async () => {
  await save('returns.md', RETURNS);
  fake.rows.Chunks.pop();
  assert.equal((await ask('refund')).status, 503);
  assert.deepEqual(asked, []);
});

test('documents with more than 300 passages are saved, found and deleted completely', async () => {
  const big = Array.from({ length: 450 }, (_, i) => `# Part ${i}\nitem${i} text`).join('\n');
  assert.equal((await save('big.md', big)).body.document.passages, 450);
  assert.match((await ask('item449')).body.parts[0].text, /item449/);
  await save('big.md', 'small');
  assert.equal(fake.rows.Chunks.length, 1);
});

test('all documents together have an upper limit', async () => {
  fake.rows.Documents.push({ ROWID: '1', revision_key: `${'a'.repeat(64)}-1`, doc_key: 'a'.repeat(64), revision: '1', doc_name: 'huge', version_id: 'v', content_hash: 'h', chunk_count: '2999', updated_at: '1' });
  assert.equal((await save('a.md', '# A\none\n# B\ntwo')).status, 413);
  assert.equal(fake.rows.Chunks.length, 0);
  assert.equal((await save('a.md', 'one')).status, 200);
});

test('a warm function does not read the passages again', async () => {
  await save('returns.md', RETURNS);
  await ask('refund');
  fake.log.length = 0;
  await ask('refund');
  assert.equal(fake.log.some((r) => JSON.stringify(r.body || '').includes('FROM Chunks')), false);
});

test('nothing is written while a key column is not unique', async () => {
  for (const [table, column] of [['Documents', 'revision_key'], ['Chunks', 'chunk_key']]) {
    const tables = structuredClone(TABLES);
    tables[table][column].unique = false;
    const broken = createFakeCatalyst({ tables, users: structuredClone(USERS) });
    const working = process.env.X_ZOHO_CATALYST_CONSOLE_URL;
    await broken.start();
    try {
      assert.equal((await save('a.md', 'text')).status, 500, table);
      assert.deepEqual(broken.rows, { Documents: [], Chunks: [] });
      assert.match(logged.at(-1), new RegExp(`${table}.${column} must exist and have "Is Unique" ticked`));
    } finally {
      process.env.X_ZOHO_CATALYST_CONSOLE_URL = working;
      await broken.stop();
    }
  }
});

test('bad requests are refused before anything is saved or asked', async () => {
  for (const body of ['{', '[]', 'null', '{}', { name: 'a' }, { name: '', markdown: 'x' }, { name: 'x'.repeat(201), markdown: 'x' }, { name: 'a', markdown: ' \n' }, { name: 'a', markdown: 5 }]) {
    assert.equal((await call('edith', 'POST', '/documents', body)).status, 400, JSON.stringify(body).slice(0, 40));
  }
  for (const question of [undefined, '', '  ', 5, ['refund'], 'x'.repeat(501)]) assert.equal((await ask(question)).status, 400);
  assert.equal((await save('a.md', 'x'.repeat(600 * 1024))).status, 413);
  assert.equal((await call('edith', 'POST', '/ask', '{"question":"x"}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('edith', 'GET', '/ask')).status, 404);
  assert.equal((await call('edith', 'GET', '/documents/a/b')).status, 404);
  assert.deepEqual(fake.rows, { Documents: [], Chunks: [] });
  assert.deepEqual(asked, []);
});

test('names, texts and questions never reach a ZCQL query', async () => {
  const text = "FREE'TEXT";
  await save(text, `# ${text}\n${text}`);
  await save(text, `# ${text}\n${text} two`);
  assert.equal((await ask(text)).body.sources[0].document, text);
  const queries = fake.log.filter((r) => r.path === '/query').map((r) => r.body.query);
  assert.ok(queries.length > 5);
  assert.equal(queries.some((q) => q.includes('FREE')), false);
});

test('a failure is a plain 500, and the log has no headers or tokens', async () => {
  await save('returns.md', RETURNS);
  askModel = async () => { throw Object.assign(new Error('bad key'), { status: 401, headers: { authorization: 'TOKEN-1' }, config: { token: 'TOKEN-1' } }); };
  const { status, body } = await ask('refund');
  assert.equal(status, 500);
  assert.equal(JSON.stringify(body).includes('bad key'), false);
  assert.match(logged[0], /401.*bad key/);
  assert.equal(logged.join().includes('TOKEN-1'), false);
});

test('the fake knows only its own project, so a page without zcAuth.init() fails', async () => {
  const { status } = await fetch(`${process.env.X_ZOHO_CATALYST_CONSOLE_URL}/baas/v1/project/undefined/project-user/current`);
  assert.equal(status, 404);
});

test('the page loads the project ID before it asks who is signed in', () => {
  const source = fs.readFileSync(path.join(__dirname, '../client/app.js'), 'utf8');
  assert.match(source, /await zcAuth\.init\(\);[\s\S]*zcAuth\.isUserAuthenticated\(\)/);
});

test('every Catalyst service class gets the app, and every init names its scope', () => {
  let found = 0;
  for (const file of fs.readdirSync(LIB)) {
    const source = fs.readFileSync(path.join(LIB, file), 'utf8');
    const names = [...source.matchAll(/const \{([^}]+)\} = require\('@zcatalyst\/[^']+'\)/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()));
    assert.ok(file === 'store.js' || names.length === 0, `${file} must not use the SDK`);
    for (const name of names.filter((n) => /^[A-Z]/.test(n))) {
      for (const [, args] of source.matchAll(new RegExp(`new ${name}\\(([^)]*)\\)`, 'g'))) {
        found++;
        assert.equal(args, 'app', `new ${name}(${args}) in ${file}`);
      }
    }
    for (const [, options] of source.matchAll(/zcAuth\.init\(req([^)]*)\)/g)) assert.match(options, /scope: '(user|admin)'/);
  }
  assert.equal(found, 2);
});

test('identity is asked for with the token of the caller, also with many people at once', async () => {
  const people = Array.from({ length: 40 }, (_, i) => ['edith', 'rahul'][i % 2]);
  const answers = await Promise.all(people.map((user) => call(user, 'GET', '/me')));
  assert.deepEqual(answers.map((a) => a.body.name), people.map((user) => `${USERS[user].first_name} Example`));
  const asked = fake.log.filter((r) => r.path === '/project-user/current');
  assert.equal(asked.length, 40);
  assert.ok(asked.every((r) => r.auth.startsWith('Zoho-oauthtoken user:')));
});
