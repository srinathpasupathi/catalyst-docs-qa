# Test results

What happened when this example ran in a real Catalyst project. The parts that were not tested are listed at the end.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development |
| Data centre | India |
| Function | Advanced I/O, `node24` |
| Data | Made up |

The project was shared with other tests at the same time, so treat timings as what was seen that day, not as a guarantee.

Two functions were deployed:

1. **`docs_qa`**, with the server code of this repo, for the tests without a sign-in.
2. **A test function**, not in this repo, protected by a random key. It ran the same `lib/` files and the same tables with a made-up editor in place of the sign-in. In place of the Claude model it returned the passages it was given, so the ranking could be checked.

## Without a sign-in

```
curl -i -X POST https://YOUR_APP_DOMAIN/server/docs_qa/ask \
  -H 'Content-Type: application/json' -d '{"question":"refund"}'

HTTP 401
{"error":"signed_out","message":"Sign in first"}
```

| Test | Result |
|---|---|
| All five routes and an unknown path, nobody signed in | 401 each time |
| The same with forged `x-zc-...` identity headers | 401 each time |
| The same with a made-up `Authorization` header | 401 `INVALID_TOKEN`, from Catalyst itself |
| `Documents` and `Chunks` read, written or queried directly over REST | 401 each time |

The question is refused before the Claude API is called, so strangers cannot spend the API budget.

## Documents

| Test | Result |
|---|---|
| Five Markdown files saved, 22 passages read back | All identical to the text that was sent |
| Emoji, joined emoji, Tamil text, tabs, four leading spaces, quotes, a 1499-character line | Stored unchanged |
| Same file saved again | `changed: false` |
| Changed file saved again | 261 ms. The next question got the new text |
| 650 passages in one file | Saved in 642 ms, passages 0, 299, 300 and 649 found |
| 3000 passages in one file | Saved in 2.9 s. First question 319 ms, later ones about 90 ms, without the time for the model |
| More than 3000 passages with the other files | 413 `too_many`, old text still in use |
| `App User` tries to save | 403 |
| No name, no text, empty text, 600 KB of text | 400, 400, 400, 413 |
| All documents deleted | No rows left in either table |

## Saving the same document at the same moment

All calls ran inside one function with `Promise.all`, so that they really overlapped. "Existing" replaces the text from the round before.

| People saving | Document | Succeeded | Got a 409 | Left in the tables |
|---|---|---|---|---|
| 2 | new | 1 | 1 | one revision, only the winner's text |
| 2 | existing | 1 | 1 | same |
| 20, three runs | new | 1 each time | 19 each time | same |
| 20, three runs | existing | 1 each time | 19 each time | same |
| 2 separate HTTP requests | new | 1 | 1 | not checked |

A conditional UPDATE is not a lock; use an insert into a unique column, as this example does.

## Finding passages

17 questions with a known answer, over the five files:

| Result | Questions |
|---|---|
| The right passage came first | 16 |
| The right passage came third | 1, "Can I get my money back for a purchase?" |
| Not among the six passages for the model | 0 |

These are small files and questions that mostly use the words of the documents. Expect worse results with other words.

Six questions about something else: five found nothing, so the model would not have been asked. "Who do I call at the office about money?" found five passages, because they share the word "office".

## Claude API key

No real key was used.

| Test | Result |
|---|---|
| No key | 503 `not_set_up` |
| A placeholder instead of a key, sent to the real Claude API | 503 `not_set_up` |
| No key, and a question that shares no word with the documents | 200, `"found": false` |

## The page

The page files were served by the test function on the project's own domain. They loaded, asked Catalyst who is signed in, and showed the sign-in button.

This found a bug: the page did not call `zcAuth.init()`. On a first visit it asked for a project called `undefined`, got a 404 and showed an error. Later visits worked, because the browser had stored the project ID. It is fixed, and the local fake now fails in the same way.

## Local tests

```
npm run setup
npm test

pass 49
fail 0
```

Run on Node 24. To check that the tests notice mistakes, two rules were broken on purpose: reading pages from row 0, and not checking who won a save. Two and four tests failed. The code was then restored.

## Not tested

- An answer from the Claude model: quality, citations, refusals, speed and cost
- Signing in, the `Editor` role, and whether a signed-in user is refused by the tables
- The page on web client hosting, and `catalyst deploy` for the whole project at once
- Production environment and other data centres
