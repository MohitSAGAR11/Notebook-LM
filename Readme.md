# Notebook-LLM: ask your company

> It answers questions from your company's Google Drive and Slack, shows the passage behind every answer, and never shows you a document you can't open. A test on every commit checks that.

**Live demo:** [rag-notebook-lm.netlify.app](https://rag-notebook-lm.netlify.app/) (no sign-up: ask about your own file, or look around an invented company as its intern, HR manager, finance lead or CEO)

**In 20 seconds:** [watch the same question asked by two people](https://mohitsagar11.github.io/#notebooklm)

![The question "What are the salary bands?" asked by two people. The HR manager gets the salary bands document. The intern gets the benefits summary and the handbook, and no sign that the other document exists.](docs/view-as.png)

*The same question, asked by the HR manager and by the intern. Taken without a language model key, so the app shows the passages it found instead of a written answer.*

## What it does

- **Answers with sources.** Every statement links to the exact passage. When the documents don't cover a question, it says so.
- **Respects permissions.** Access comes from Google Drive sharing and Slack channel membership, and is applied inside the search query, before anything is ranked. Remove someone from a file and it is gone from their answers at the next sync.
- **Works with your own files.** Add a PDF, Markdown or text file without an account and ask about it. Only you can open it, and it is deleted after a day.
- **"View as".** In the demo, switch person and ask the same question again.
- **Spots contradictions.** A nightly job looks for documents that disagree and shows both sides, only to people who can open both.
- **Drafts Slack replies.** It writes a reply from your policies. You edit it, and nothing is posted until you approve. It is blocked when someone in the channel couldn't open a document it draws on.
- **Reports its own quality.** The numbers below are on a page in the app.

## Measured, not claimed

The test set is 60 questions about the demo company, 10 of them with no answer in the documents.

| Finding the right passage (50 questions) | Version 1 | Version 2 | Version 2 on the free server |
|---|---|---|---|
| A right passage in the top 5 | 86% | **92%** | 88% |
| Every needed passage in the top 5 | 74% | **84%** | 72% |
| How high the first right passage ranks (MRR, 1 = always first) | 0.66 | **0.77** | 0.74 |
| Passages the language model gets | 5 | 5 | 15 |
| A right passage among those | 86% | **92%** | 94% |

| Leak test | |
|---|---|
| Leaks | **0** in 281 checks, 32,778 items compared |
| Restricted documents in the company | 19 of 46 |
| Control: times a restricted document reached someone who may see it | 780 |

| Contradiction scan, local model only | |
|---|---|
| Planted contradictions found | 7 of 11 |
| Findings that were planted ones | 17.5% |

How to read these:

- Version 1 ran without its language-model steps (query expansion and reranking), because there was no API key when this was measured. Both versions searched with the same permission filter.
- The free server has a tenth of a CPU, too little for the reranker, so the live site gets the third column. It makes up for that by giving the language model more passages.
- The search settings and the refusal cutoff were tuned on these same questions, so expect somewhat lower scores on new ones.
- Most findings of the contradiction scan are false alarms until a language model has checked them. Unchecked findings are shown to admins only, apart from samples in the demo.
- **Not measured yet:** how faithful the written answers are, and how often the app rightly says "I don't know". Both need a language model key.

Run them yourself in `backend/`:

```bash
npm run eval -- --leak                 # fails on a single leak; runs on every commit
npm run eval -- --retrieval --check    # fails when search gets worse; runs on every commit
npm run eval -- --answers --limit 20   # needs a language model key
```

## How it works

```mermaid
flowchart LR
  Drive[Google Drive] --> Sync
  Slack --> Sync
  Upload --> Sync
  Sync["Sync: text, passages, who may see it"] --> DB[(Postgres + pgvector)]
  Question --> Who["Who is asking?"] --> Search["Search only what they may open:<br/>meaning + words"]
  DB --> Search --> Rerank["Rerank locally"] --> LLM["One language model call"] --> Answer["Answer with sources"]
```

| Step | How |
|---|---|
| Permissions | Each document has a list of principals: a person, a company domain, a Slack channel. One SQL condition filters by them, and search refuses to run without knowing who is asking |
| Passages | Split along headings, with a little overlap. Only changed passages are processed again |
| Search | Exact vector search and full-text search in one statement, merged by rank |
| Reranking | A small cross-encoder that runs on the server. Off when there is too little CPU |
| Answer | One call with the five best passages, or fifteen without the reranker. Groq, Gemini and OpenRouter take over from each other; without any, you see the passages. People's own documents go only to Groq or a local model |
| Speed | A question waits for the database 4 times, down from 10. Taking a place in the daily limit is one database function, and the query log is written while you read. `npm run bench` in `backend/` counts the trips |
| Contradictions | Similar passages from SQL, a small local model, then a language model that must confirm and a second prompt that tries to refute |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Stack:** Node, Express 5, Postgres with pgvector, transformers.js, React 19, Vite. The embedding, reranking and contradiction models run locally and need no key.

## Run it

You need Node 22.13 or newer. No keys and no database are required: it starts with an embedded Postgres and the demo company.

```bash
cd backend && npm install && npm start      # http://localhost:3001
cd frontend && npm install && npm run dev   # http://localhost:5173, in a second terminal
```

The first start downloads the models (about 50 MB) and loads the demo. For written answers, copy `backend/.env.example` to `backend/.env` and add one language model key.

| Guide | |
|---|---|
| [Put it online](docs/DEPLOY.md) | Neon, Render, Netlify |
| [Google sign-in and Drive](docs/SETUP_GOOGLE.md) | 5 to 25 minutes, depending on how much you want |
| [Slack](docs/SETUP_SLACK.md) | your own workspace |

### Tests

```bash
cd backend && npm test             # set TEST_DATABASE_URL to use a real Postgres
cd frontend && npm test
cd frontend && npm run test:e2e    # the whole app in a browser, with a stand-in language model
```

## Limits

- Google Groups: a file shared only with a group is shown to admins only, because the app can't see who is in the group.
- Scanned PDFs need text recognition first. Sheets and Slides aren't read.
- Removing access takes effect at the next sync for Drive (30 minutes by default) and within seconds for Slack.
- Free language models may use what you send for training, so people's own documents go only to Groq, which [doesn't keep requests by default](https://console.groq.com/docs/your-data). It may log some for up to 30 days to look into faults or abuse, so don't upload anything secret.
- Tested against stand-ins for Google Drive and Slack. The setup guides have a checklist for the real ones.

## Version 1

The first version answered questions about one uploaded PDF. It is tagged [`v1`](https://github.com/MohitSAGAR11/Notebook-LM/tree/v1), and [this video](docs/demo.mp4) shows it.
