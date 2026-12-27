# Notebook-LLM: ask your company

> It answers questions from your company's Google Drive and Slack, shows the passage behind every answer, and never shows you a document you can't open. A test on every push checks that.

**Live demo:** [rag-notebook-lm.netlify.app](https://rag-notebook-lm.netlify.app/) (no sign-up: ask about your own file, or look around an invented company as its intern, HR manager, finance manager or CEO)

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/MohitSAGAR11/Notebook-LM@ccfd18be9f641dbbdd71c63c9ddbdad7890953b2/docs/demo.mp4">
    <img src="docs/demo.gif" alt="Animated demo. A 600-page PDF of Moby-Dick is dropped on the start page, and the browser reads it. The question 'Which ship picks up the survivor?' gets the answer 'The devious-cruising ship Rachel picks up the survivor'. A click on its source opens page 600 of 600, where that sentence is. Then two people ask for the salary bands: the HR manager gets seven pay levels, the intern gets no answer." width="800">
  </a>
  <br>
  <sub><a href="https://cdn.jsdelivr.net/gh/MohitSAGAR11/Notebook-LM@ccfd18be9f641dbbdd71c63c9ddbdad7890953b2/docs/demo.mp4"><b>Watch it with sound</b></a> (22 seconds). The waiting is sped up: preparing this book took 5 minutes.</sub>
</p>

![The question "What are the salary bands?" asked by two people. The HR manager gets the salary bands document. The intern gets the benefits summary and the handbook, and no sign that the other document exists.](docs/view-as.png)

*The same question, asked by the HR manager and by the intern. Taken without a language model key, so the app shows the passages it found instead of a written answer.*

## What it does

- **Answers with sources.** The numbers in an answer are its sources, and each one opens the exact passage. An answer that cites nothing isn't shown. When the documents don't cover a question, it says so. Follow-up questions work too.
- **Respects permissions.** Access comes from Google Drive sharing and Slack channel membership, and is applied inside the search query, before anything is ranked. Remove someone from a file and it is gone from their answers at the next sync.
- **Works with your own files, even whole books.** Add a PDF, Markdown or text file of up to 2 GB without an account and ask about it. Your browser reads it and sends only its text. Only you can open it, and it is deleted after a day, or at once when you click "Delete and leave". If you sign in with Google, your files stay until you delete them.
- **"View as".** In the demo, switch person and ask the same question again.
- **Shows what it used.** The library lists every document you can open and why you can see it. Under each answer you can look up which passages were considered and how long each step took.
- **Spots contradictions.** A nightly job looks for documents that disagree and shows both sides, only to people who can open both.
- **Drafts Slack replies.** It writes a reply from your policies. You edit it, and nothing is posted until you approve. It is blocked when someone in the channel couldn't open a document it draws on. In the demo, Slack is simulated and nothing is sent.
- **Lists what is missing.** You see which questions got no answer and how often they were asked, so you know which document to write next.
- **Reports its own quality.** The numbers below are on a page in the app.

### Who can do what

| Who | Can open | Can do |
|---|---|---|
| Visitor without an account | only the files they added | add up to 3 files, ask about them, read them, delete one, or delete everything and leave |
| Demo person: intern, HR manager, finance manager or CEO of the invented company | what that person may open there | ask, read the library, see contradictions, sample gaps and the quality page, draft and approve replies that are never sent. No uploads, because all visitors share these four people |
| Employee, signed in with Google | what is shared with them in Drive, the Slack channels they are in, and their own uploads | ask, read the library, see confirmed contradictions, their own unanswered questions and the quality page, draft and approve real Slack replies, add files, delete their uploads or the whole account |
| Admin, listed in `ADMIN_EMAILS` | the same as an employee, plus files whose sharing the app couldn't work out | the same, and also connect, sync and remove Drive folders and Slack workspaces, see unchecked contradictions, mark contradictions as resolved or dismissed, and see everyone's unanswered questions apart from the demo's |

### How access is decided

- The login only says who you are. What you may open is read from the database for every request, so once a change has been synced, it counts from your next question.
- Anyone with a Google account can sign in, but that alone opens no company file. A stranger sees only their own uploads, and files that are public in Drive.
- When in doubt, it hides. If Google doesn't say who may open a file, only admins see it. If Slack doesn't say who is in a channel, nobody sees its threads.
- Sharing a file by link alone shows it to nobody else here, although anyone with the link can open it in Drive.
- A document you can't open looks the same as one that doesn't exist. Titles, citations, contradictions and the passages listed under an answer follow the same rule.
- Demo people and visitors without an account never reach real company files, not even public ones.
- Being an admin doesn't open every file. Besides what is shared with them, admins see only files that Google gave no sharing list for, and files shared with a Google Group.
- Who can read a Slack channel is checked when a reply is drafted, and again when it is approved.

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

- In the leak test, each of the four demo people asks 69 questions: the 60 above and the 9 that the demo suggests. Each of them also tries to open every document directly. Everything they get back is compared with the list of who may see what: passages, search candidates, titles, citations and contradictions.
- The test then takes access away, once by unsharing a file and once by taking the person out of a group. The very next answer has to change, and change back once the access is restored.
- A stand-in that cites everything it is given replaces the language model there, so the leak test measures access and not wording. The control shows that restricted documents did reach the people who may see them. Without it, zero leaks could just mean that nothing was found.
- Version 1 ran without its language-model steps (query expansion and reranking), because there was no API key when this was measured. Both versions searched with the same permission filter.
- The free server has a tenth of a CPU, too little for the reranker, so the live site gets the third column. It makes up for that by giving the language model more passages.
- The search settings and the refusal cutoff were tuned on these same questions, so expect somewhat lower scores on new ones. The rule of the contradiction scan was changed once after a first run on this same company.
- Most findings of the contradiction scan are false alarms until a language model has checked them. Unchecked findings are shown to admins only, apart from samples in the demo.
- **Not measured yet:** how faithful the written answers are, and how often the app rightly says "I don't know". Both need a language model key.

Run them yourself in `backend/`:

```bash
npm run eval -- --leak                 # fails on a single leak; runs on every push
npm run eval -- --retrieval --check    # fails when a hit rate falls by more than 4 points; runs on every push
npm run eval -- --conflicts            # the contradiction scan against the planted contradictions
npm run eval -- --answers --limit 20   # faithfulness and refusals; needs a language model key
```

They run in a throwaway database. Each run writes its result to `backend/eval/results/` and replaces the file that is there. With `--check`, the leak and retrieval runs leave that file alone. `npm run eval` alone lists every option.

## How it works

```mermaid
flowchart LR
  Drive[Google Drive] --> Sync
  Slack --> Sync
  Sync["Sync: text, passages, who may see it"] --> DB[(Postgres + pgvector)]
  File[Your own file] --> Browser["Your browser: text, passages, vectors"] --> DB
  Question --> Who["Who is asking?"] --> Search["Search only what they may open:<br/>meaning + words"]
  DB --> Search --> Rerank["Rerank locally"] --> LLM["One language model call<br/>(two for a follow-up)"] --> Answer["Answer with sources"]
```

| Step | How |
|---|---|
| Permissions | Each document has a list of principals: a person, a group, a company domain, a Slack channel. One SQL condition filters by them, and search refuses to run without knowing who is asking |
| Passages | Split along headings, with a little overlap. Only changed passages are processed again |
| Your own files | Read and prepared in your browser with the server's own search model, because the free server is too small for a book. It gets only text and vectors, and checks them |
| Search | Exact vector search and full-text search in one statement, merged by rank |
| Reranking | A small cross-encoder that runs on the server. Off by default when the server has only one CPU or less |
| Answer | One call with the five best passages, or fifteen without the reranker. A follow-up question takes one more call first, to rewrite it so it makes sense on its own. Groq, Gemini and OpenRouter take over from each other; without any, you see the passages. People's own documents go only to Groq or a local model |
| Saved answers | The demo's suggested questions are answered once for each demo person and then served from the database, until a document or its access changes |
| Speed | A question waits for the database 4 times, down from 10. A follow-up waits a little more. Taking a place in the daily limit is one database function, and the query log is written while you read. `npm run bench` in `backend/` counts the trips |
| Contradictions | Similar passages from SQL, a small local model, then a language model that must confirm and a second prompt that tries to refute. Files that people uploaded are left out |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), with the [HTTP API](docs/ARCHITECTURE.md#http-api).

**Stack:** Node, Express 5, Postgres with pgvector, transformers.js, React 19, Vite, and pdf.js and ONNX Runtime in the browser. The embedding, reranking and contradiction models run locally and need no key.

## Run it

You need Node 22.13 or newer. No keys and no database are required: it starts with an embedded Postgres and the demo company.

```bash
cd backend && npm install && npm start      # http://localhost:3001
cd frontend && npm install && npm run dev   # http://localhost:5173, in a second terminal
```

The first start downloads the models (about 50 MB) and loads the demo. The server applies new database migrations from `backend/db/migrations/` each time it starts. The embedded database needs more than 1 GB of memory and is empty again after a restart, unless you set `PGLITE_DIR`.

For written answers, copy `backend/.env.example` to `backend/.env` and add one language model key. A Groq key covers both the demo and people's own files.

### Settings

On your own computer all of these are optional. They go in `backend/.env`, except the last one. [`backend/.env.example`](backend/.env.example) explains most of them, and [docs/DEPLOY.md](docs/DEPLOY.md) says which ones a live server needs.

| Variable | What it is for |
|---|---|
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | Written answers. They are tried in this order, and one is enough for the demo |
| `LLM_PRIVATE_PROVIDERS` | Who may see people's own documents. Only Groq and a local model by default |
| `LLM_DAILY_LIMITS`, `LLM_VISITOR_SHARE_PERCENT` | The most requests per provider and day, and how much of that all visitors together may use |
| `OLLAMA_MODEL` | A local language model, for development only |
| `DATABASE_URL` | Postgres with pgvector. A live server needs it |
| `PGLITE_DIR` | A folder that keeps the embedded database between restarts |
| `SESSION_SECRET` | Signs the logins. Without it everybody is signed out when the server restarts |
| `ENCRYPTION_KEY` | Encrypts the Google and Slack keys that an admin pastes into the app |
| `GOOGLE_CLIENT_ID`, `GOOGLE_PICKER_API_KEY` | Google sign-in, and the "Add from Google Drive" button |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | The account that reads the connected Drive folders |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | Reading and replying in Slack, and checking that live events really come from Slack |
| `ADMIN_EMAILS`, `COMPANY_DOMAINS` | Who is an admin, and which email domains belong to your company |
| `DEMO_MODE`, `GUEST_MODE` | The invented company, and visits without an account |
| `SYNC_INTERVAL_MINUTES` | How often Drive and Slack are read again. 30 by default, `0` turns it off |
| `RERANK_ENABLED` | Turns the reranker on or off |
| `ALLOWED_ORIGINS` | The frontend's address, so that its pages may call the backend |
| `VITE_API_URL` | The backend's address. It is built into the frontend, so set it where you run `npm run build` |

### Other commands

In `backend/`, for the database in `DATABASE_URL`:

```bash
npm run migrate          # only the migrations
npm run seed             # load the demo company, or bring it up to date
npm run sync             # sync every connected Drive folder and Slack workspace once
npm run scan:conflicts   # look for contradicting documents, as the nightly job does
```

### Guides

| Guide | |
|---|---|
| [How everything works](docs/PROJECT_GUIDE.md) | the whole project explained: flows, design decisions, tools, what works today |
| [Put it online](docs/DEPLOY.md) | Neon, Render, Netlify |
| [Google sign-in and Drive](docs/SETUP_GOOGLE.md) | 5 to 25 minutes, depending on how much you want |
| [Slack](docs/SETUP_SLACK.md) | your own workspace |

### Tests

```bash
cd backend && npm test             # set TEST_DATABASE_URL to use a real Postgres with pgvector
cd frontend && npm test
cd frontend && npx playwright install chromium   # once, before the browser tests
cd frontend && npm run test:e2e    # the whole app in a browser, with a stand-in language model
```

The browser tests start the real backend, so run `npm install` in both folders first.

On every push and pull request, GitHub runs all three suites, the leak test, the retrieval check, and the frontend's linter and build. The backend, leak, retrieval and browser jobs use Postgres 17 with pgvector there. A second workflow can look for contradictions and score 20 answers every night. It does nothing until you add the `DATABASE_URL` secret.

## Limits

- Google Drive and Slack have only been tested with stand-ins so far, not with a real Drive or a real Slack workspace. The setup guides have a checklist for the real ones.
- Google Groups: a file shared only with a group is shown to admins only, because the app can't see who is in the group.
- Scanned PDFs need text recognition first. In a connected Drive folder, Sheets, Slides and files over 20 MB are skipped. The "Add from Google Drive" button adds a Sheet or Slides file as a PDF.
- Removing access takes effect at the next sync for Drive (30 minutes by default). For Slack it takes effect when Slack's event arrives, normally within seconds, or else at the next sync.
- An uploaded file can have up to 2 GB. With an account there is room for 25 files and about 10,000 pages of text, up to 5,000 in one file. Without one there is room for 3 files and about 750 pages, and one internet address can add 10 files and ask 30 questions a day. A book takes some minutes to prepare in your browser. [What sets these limits](docs/DEPLOY.md#how-large-a-file-can-be)
- Each language model has a daily limit. When all of them are used up, you see the passages instead of a written answer. Visitors together get at most 60% of each limit by default, and the rest is kept for the company's own people.
- Free language models may use what you send for training, so people's own documents go only to Groq, which [doesn't keep requests by default](https://console.groq.com/docs/your-data). It may log some for up to 30 days to look into faults or abuse, so don't upload anything secret.
- One server is for one company. It isn't built to keep several companies apart.
- The live site runs on a free server. After a quiet spell the server can take about a minute to wake up.

## Your data

- The text of a file is stored, so it can be searched. The file itself isn't: one that you add stays on your computer, because your browser reads it and sends only the text.
- What you ask about your own file without an account isn't stored.
- In the demo, questions and drafts are stored without a name, because everybody shares the same four people.
- With an account, your questions are stored until you delete the account. An admin can read the ones that got no answer.
- "Delete my account", under your name at the top, deletes the account, your files, your questions and your drafts at once.
- The [privacy page](https://rag-notebook-lm.netlify.app/privacy/) says what is kept, for how long, and who else sees it. It names the person and the services behind the live site, so change `frontend/public/privacy/index.html` before you put your own copy online.

## Version 1

The first version answered questions about one uploaded PDF. It is tagged [`v1`](https://github.com/MohitSAGAR11/Notebook-LM/tree/v1), and [this video](https://cdn.jsdelivr.net/gh/MohitSAGAR11/Notebook-LM@9e6674b0091c50fd2a4fff87b14d208d93cfae5e/docs/demo.mp4) shows it.
