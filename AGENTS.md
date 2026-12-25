# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Questions about Markdown documents, on Catalyst by Zoho with the Claude API. One web client, one Advanced I/O function, two Data Store tables. Keyword ranking, no embeddings.

## Layout

- `functions/docs_qa/lib/chunk.js`: Markdown to passages, no I/O
- `functions/docs_qa/lib/rank.js`: BM25 ranking, no I/O
- `functions/docs_qa/lib/answer.js`: checks citations, no I/O
- `functions/docs_qa/lib/documents.js`: use cases: save, delete, ask
- `functions/docs_qa/lib/claude.js`: the only file that calls the Claude API, and the prompt
- `functions/docs_qa/lib/store.js`: the only file with Catalyst SDK calls
- `functions/docs_qa/lib/app.js`: routes, body parsing, error answers
- `client/`: the page. `client/auth.bundle.js` is built from `web/auth.js`, do not edit it
- `dev/`: fakes and local server, never deployed

## Commands

- `npm run setup`: install the root and the function
- `npm test`: 49 tests, no network and no API key needed
- `npm run dev`: local app with a fake sign-in and fake answers on `http://127.0.0.1:3000`
- `REAL_CLAUDE=1 npm run dev`: the same with the real Claude API. It costs money, ask the user first
- `catalyst deploy`: ask the user first

## Facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned `npm install @zcatalyst/auth` silently gives 0.0.4.
- Do not add `zcatalyst-sdk-node` or Web SDK v4. They have been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`. Always pass the app to the service class, as in `new Datastore(app)`, so calls run with the scope you chose.
- Log only chosen fields of an SDK error, never the whole object. It can contain request headers with tokens.
- `executeZCQLQuery` is a method of `Datastore` and returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text.
- Measured on 25 December 2026 in the Development environment: a SELECT without LIMIT returned at most 300 rows by default without a warning, and a larger LIMIT was refused. Read in pages. `LIMIT 1,300` is the first page: rows count from 1, and `LIMIT 0,300` gives the same rows.
- A conditional UPDATE is not a lock; use an insert into a unique column.
- In the browser, `await zcAuth.init()` comes before `isUserAuthenticated()`. Without it the first visit fails.
- By default, `deleteRows` takes [at most 200 row IDs](https://docs.catalyst.zoho.com/en/sdk/javascript/v1/cloudscale/datastore/bulk-operations/bulk-delete/).
- Text columns cannot have a [Search Index](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/), so `executeSearchQuery` cannot search the passages.
- The SDK repeats a request after a connection error, writes included. Read the row back and compare.
- In `catalyst.json` the functions folder is `functions.source`. The function is at `/server/docs_qa/...`, without `/execute`.
- An Advanced I/O function has 30 seconds by default. The Claude call has a timeout of 20 seconds and no retries. Keep it below the limit.
- Claude citations cannot be combined with structured outputs (`output_config.format`). The API answers 400.

## Do not change

- `checkAnswer` runs on every reply of the model. Never show text that did not go through it.
- A revision points to its passages by `version_id`. Save and count the passages first, insert the revision last, delete the old ones after that, oldest first.
- If the outcome of inserting the revision is unknown, do not delete the new passages.
- The unique insert of `revision_key` decides who replaces a document. Do not turn it into an UPDATE.
- `revision_key` and `chunk_key` stay unique.
- Names, texts and questions never go into a ZCQL query. Only values that pass `str()` in `store.js` may.
- App users and editors get no permissions on the tables. `getStore()` runs only after `getUser()`.
- `functions/docs_qa/catalyst-config.json` holds the API key. Never commit it, print it or copy it into the client.
- Say "keyword retrieval", not "semantic search".

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
