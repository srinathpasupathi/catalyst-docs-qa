# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this document question app in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-docs-qa

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Tell me that this is keyword retrieval without embeddings, that passages of my documents are sent to the Claude API, and that everybody who can sign in can ask about all documents. Ask if that is fine for my documents.
4. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
6. Walk me through README steps 1 and 2 in the console: hosted authentication without public signup, the Editor role, both tables with every column, Is Unique on revision_key and chunk_key, and no table permissions for App User and Editor. Create these for me only if you have a tool for it, and show me the list first.
7. Copy functions/docs_qa/catalyst-config.json.example to catalyst-config.json and ask me to put my Anthropic API key in the file myself. Do not ask for the key in the chat and do not print it.
8. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
9. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy".
10. Give me the app address and the three test questions idea from the end of README step 4.

Keep the citation check, the unique columns, the revision numbers and the pinned versions as they are.

Changes I want: (none)
```
