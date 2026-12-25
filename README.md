# Ask your documents, on Catalyst by Zoho

Ask questions about your own Markdown documents with Catalyst by Zoho and the Claude API, and get an answer with citations or a clear "not found in the documents".

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

**This is keyword retrieval, not embeddings.** It ranks passages by the words they share with the question. "Holiday" does not find "vacation". For manuals, policies and FAQs whose words people know, that can be enough, and there is no vector database to run.

- Every citation is checked in code: it must name a passage that was sent to the model, and the quote must really be in it. Otherwise the answer is not shown.
- An answer without any citation counts as "not found".
- If no passage shares a word with the question, the model is not asked at all.
- Every route needs a signed-in user, so strangers cannot spend your Claude budget. People who can sign in can, and there is no limit per user.
- Replacing a document switches from the old text to the new one in one write. If something fails before that, the old text stays in use.

```
browser (client/)                 Catalyst web client hosting
   |  @zcatalyst/auth: sign in, sign out
   |  fetch /server/docs_qa/...
   v
docs_qa (functions/)              Advanced I/O function, Node 24
   |  save:  Markdown -> passages with headings and line numbers
   |  ask:   rank passages (BM25) -> best 6 -> Claude -> check citations
   v                                              |
Documents, Chunks                                 v
Data Store tables                          Claude API
```

## Status

Tested on 25 December 2026. Details are in [RESULTS.md](RESULTS.md).

- **Live, in the Development environment (India):** every route refuses visitors who are not signed in.
- **Live, but without a real sign-in:** saving, replacing and deleting documents, 20 people saving the same document at once, finding the right passages, "not found", and a missing or wrong API key. These ran through a separate test function with a made-up editor.
- **Not tested live:** a call to the Claude model, so the quality of the answers is unknown. Signing in, the `Editor` role, and the page on web client hosting.
- **Locally:** 49 automated tests with the real `@zcatalyst` packages and the real Anthropic SDK against small fakes.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the app on `http://127.0.0.1:3000` with a fake sign-in, data in memory and fake answers. Sign in as Edith, who is an editor, and upload the two files in `dev/sample-docs`.

To get real answers in the local app:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
REAL_CLAUDE=1 npm run dev
```

## Set it up yourself

### 1. Sign-in and roles

In the Catalyst console, open your project and go to Authentication.

1. Set up [hosted authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/native-catalyst-authentication/hosted-authentication-type/introduction/). **Leave public signup off.** With it on, anybody can make an account, ask questions at your cost and read answers from all documents.
2. Under User Management, open Roles and [add a role](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/user-management/roles/implementation/) named exactly `Editor`. Keep `App User` as the default role.
3. Add your people. Give `Editor` to those who may change the documents.

### 2. Tables

Create two tables in Data Store. Tick Is Unique on `revision_key` and `chunk_key` when you create them: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

`Documents`

| Column | Type | Settings |
|---|---|---|
| `revision_key` | VarChar, 80 | **Is Unique**, mandatory |
| `doc_key` | VarChar, 64 | |
| `revision` | Int | 1, 2, 3 for each document |
| `doc_name` | VarChar, 200 | |
| `version_id` | VarChar, 36 | the passages that belong to this revision |
| `content_hash` | VarChar, 64 | |
| `chunk_count` | Int | |
| `updated_at` | BigInt | milliseconds since 1970 |
| `updated_by` | VarChar, 50 | |

`Chunks`

| Column | Type | Settings |
|---|---|---|
| `chunk_key` | VarChar, 50 | **Is Unique**, mandatory |
| `doc_key` | VarChar, 64 | |
| `version_id` | VarChar, 36 | |
| `chunk_number` | Int | |
| `heading` | VarChar, 255 | |
| `first_line` | Int | |
| `last_line` | Int | |
| `body` | Text | |

For both tables, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User` and `Editor`. New tables give `App User` the Select permission. With Select left on, a signed-in user can read the tables from the browser and skip this app.

### 3. Settings

```bash
cp functions/docs_qa/catalyst-config.json.example functions/docs_qa/catalyst-config.json
```

Put your values in the copy. It holds a secret and is in `.gitignore`.

| Variable | Meaning | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | An API key from the [Claude Console](https://platform.claude.com/). Use one only for this app, with a spend limit. | none |
| `CLAUDE_MODEL` | Model ID | `claude-opus-5-6` |
| `EDITOR_ROLES` | Role names that may change documents, separated by commas | `Editor` in the example file |

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy
```

Check afterwards that the content of `catalyst.json` is unchanged. The deploy builds `client/auth.bundle.js` first and prints the address of the app, which ends in `/app/index.html`.

A project has one web client, and it keeps its first name. If yours already has one, this deploy replaces that page. If the deploy stops because the name is different, put the existing name in `client/client-package.json`.

Then upload a document as an editor and try three questions: one it answers, one it does not, and one that uses its words but asks for something it does not say.

## API

All paths start with `/server/docs_qa`. Every route needs a signed-in user. To try them with curl, run `npm run dev` and use its fake session:

```bash
API=http://127.0.0.1:3000/server/docs_qa

curl -b dev_user=edith -H 'Content-Type: application/json' $API/documents \
  -d '{"name":"returns.md","markdown":"# Returns\n\nRefunds take up to 5 working days."}'

curl -b dev_user=rahul -H 'Content-Type: application/json' $API/ask \
  -d '{"question":"How long does a refund take?"}'

curl -b dev_user=rahul -H 'Content-Type: application/json' $API/ask \
  -d '{"question":"Who won the football match?"}'
```

An answer looks like this. `parts` is the text in order, each piece with the numbers of its sources:

```json
{
  "found": true,
  "parts": [{ "text": "Up to 5 working days.", "sources": [1] }],
  "sources": [{
    "number": 1, "key": "...", "document": "returns.md", "heading": "Returns",
    "firstLine": 3, "lastLine": 3, "quotes": ["Refunds take up to 5 working days."]
  }]
}
```

Not found is `{ "found": false, "parts": [], "sources": [] }`.

| Route | Who | Result |
|---|---|---|
| `GET /me` | anyone signed in | name, whether they are an editor |
| `GET /documents` | anyone signed in | names and sizes |
| `POST /documents` | editors | adds a document, or replaces the one with the same name |
| `DELETE /documents/KEY` | editors | deletes a document and its passages |
| `POST /ask` | anyone signed in | an answer with sources, or not found |

`POST /ask` answers 503 when the Claude API is busy, 504 when it takes longer than 20 seconds and 422 when the model declines. It also answers 503, with the code `not_set_up`, when the API key is missing or not accepted. If no passage shares a word with the question, the answer is "not found" even without a key.

## How it works

**Why not Catalyst Search?** Data Store search matches words in columns that have the Search Index setting, and that setting is [not available for Text columns](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). A Var Char column is meant for up to 255 characters, too short for a useful passage, so the passages are in a Text column. The documented result is rows, without a relevance score, and this app needs one to pick the best passages. So the ranking is about 50 lines of [BM25](https://en.wikipedia.org/wiki/Okapi_BM25) in `lib/rank.js`, with tests.

**Citations.** Each passage goes to Claude as its own document with [citations](https://platform.claude.com/docs/en/build-with-claude/citations) turned on, so the API returns the quoted text and the document it is from. `lib/answer.js` checks both again.

**Replacing a document.** The passages of the new text are saved under a new version and counted. Then one insert adds the next revision of the document, and the highest revision is the one in use. After that the old revision and its passages are deleted. `revision_key` is the document and the revision number, and it is unique. So if two editors replace the same revision, one insert works and the other editor gets a 409.

A conditional UPDATE is not a lock; use an insert into a unique column.

If a question comes in the middle, the number of passages does not fit and the function reads again.

## Things that can catch you out

- **A checked citation is not a checked answer.** The quote is real and from your document, but the model can still misread it. The page shows the quotes so that people can compare.
- **Parts of an answer can have no citation**, for example a connecting sentence. Only an answer without any citation is thrown away.
- **Everybody who can sign in can ask about every document.** There are no permissions per document.
- **Your documents go to Anthropic.** The best passages and the question are sent to the Claude API. The default model needs [30-day data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention).
- **The model can decline a question.** The page then says so. Anthropic has a [fallback to another model](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback) in beta, which this example does not use.
- **Documents can contain instructions for the model.** The prompt says not to follow them and the model has no tools, but this is not a guarantee. Let only people you trust be editors.
- **No limit per user.** A signed-in user can ask as often as they like. Set a spend limit in the Claude Console.
- **There is a size limit of 3000 passages** for all documents together, set in `lib/documents.js`, because the first question after a cold start reads all of them. An Advanced I/O function [has 30 seconds](https://docs.catalyst.zoho.com/en/serverless/help/functions/advanced-io/) by default.
- **Word matching is simple.** Small English words are ignored and a final "s" is dropped. A question about something else can still find a passage if they share a word, such as "office". The model then has to say that the answer is not there. Languages without spaces between words, such as Japanese, will not work well.
- **Only headings with `#` count.** Underlined headings are treated as text.
- **A crash while saving can leave unused passages** in `Chunks`. They are never used for answers. They have a `version_id` that is not in `Documents`.
- **Call `zcAuth.init()` first in the browser.** Without it, the first visit asks for a project called `undefined` and the page does not load. Later visits can work, because the browser has stored the project ID, so test in a private window.
- **The SDK repeats writes after a lost connection.** The unique columns stop duplicates, and the function reads back what was saved.
- **Pass the app.** Always pass the app to the service class, as in `new Datastore(app)`, so calls run with the scope you chose. A test checks it.
- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.

## When not to use this

If people ask in other words than the documents use, or you have many thousands of pages, you need embeddings and a vector index. If different people may see different documents, add permissions first. Do not use it where a wrong answer can hurt somebody.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-ai-support-triage](https://github.com/srinathpasupathi/catalyst-ai-support-triage): sort support messages with Claude and fall back to a person
- [catalyst-document-archive](https://github.com/srinathpasupathi/catalyst-document-archive): scan documents and find them by the words in them
- [catalyst-agent-memory](https://github.com/srinathpasupathi/catalyst-agent-memory): give coding agents a memory that lasts between sessions
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT. `npm run build` puts parts of the Apache-2.0 licensed `@zcatalyst` packages into `client/auth.bundle.js`.
