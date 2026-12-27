# Project guide

This file explains the whole project: what it does, how each part works, why it was built this way, which tools it uses, and what works today. It assumes you have never seen the code.

Other documents go deeper or are shorter:

| Document | Read it for |
|---|---|
| [Readme](../Readme.md) | the two-minute version |
| [ARCHITECTURE.md](ARCHITECTURE.md) | exact interfaces: every API route, data shape and module |
| [DEPLOY.md](DEPLOY.md) | putting it online, and what sets the limits |
| [SETUP_GOOGLE.md](SETUP_GOOGLE.md), [SETUP_SLACK.md](SETUP_SLACK.md) | connecting real documents |

## Contents

1. [What it is](#1-what-it-is)
2. [The big picture](#2-the-big-picture)
3. [How a question becomes an answer](#3-how-a-question-becomes-an-answer)
4. [How your own file becomes searchable](#4-how-your-own-file-becomes-searchable)
5. [Who is asking: guests, accounts and the demo](#5-who-is-asking-guests-accounts-and-the-demo)
6. [Who may see what](#6-who-may-see-what)
7. [Documents from Google Drive](#7-documents-from-google-drive)
8. [Messages from Slack](#8-messages-from-slack)
9. [Slack replies that a person approves](#9-slack-replies-that-a-person-approves)
10. [Finding documents that disagree](#10-finding-documents-that-disagree)
11. [Language models](#11-language-models)
12. [The database](#12-the-database)
13. [The website](#13-the-website)
14. [Security and privacy](#14-security-and-privacy)
15. [Tests and measurements](#15-tests-and-measurements)
16. [Hosting, costs and limits](#16-hosting-costs-and-limits)
17. [Design decisions](#17-design-decisions)
18. [Tools and why they are here](#18-tools-and-why-they-are-here)
19. [Map of the code](#19-map-of-the-code)
20. [What works today](#20-what-works-today)
21. [Words used here](#21-words-used-here)

## 1. What it is

A company's knowledge is spread over shared files and chat messages. This app answers questions from them in plain language and shows the passages an answer comes from. An answer without a source isn't shown, and nobody ever sees a document they couldn't open themselves.

There are three ways to use the [live site](https://rag-notebook-lm.netlify.app/):

| | What you get | Account |
|---|---|---|
| Your own file | Add a PDF, Markdown or text file and ask about it. Deleted after 24 hours | none |
| Your own account | Keep up to 25 files, until you delete them | Google sign-in |
| The demo company | An invented firm, Brightpine Supply Co., seen as its intern, HR manager, finance manager or CEO | none |

Besides answering, it can:

- **View as:** in the demo, ask the same question as another person and see how the answer changes with what they may open.
- **Point out contradictions:** documents that disagree are shown side by side, and a notice appears under an answer that uses one of them.
- **Draft Slack replies:** it writes a reply from the company's documents. A person edits and approves it before anything is posted.
- **Report on itself:** one page shows how often it finds the right passage. Another lists questions the documents couldn't answer.

**Version 1 and version 2.** The first version answered questions about one uploaded PDF, with the vectors in Pinecone and up to three model calls for each question. Version 2 is a rebuild around permissions, sources and measured quality. Version 1 is still in the repository as the tag `v1`.

## 2. The big picture

```mermaid
flowchart TB
  Static["Netlify<br/>the website's files"] --> Page
  Hub["Hugging Face, jsDelivr"] -- "search model, once" --> Reader
  subgraph Visitor["Visitor's browser"]
    Page["Website<br/>React"]
    Reader["Reads and prepares files<br/>pdf.js, ONNX Runtime"]
  end
  Page <--> API
  Reader -- "text and vectors" --> API
  Drive["Google Drive"] -- "files, permissions" --> API
  Slack["Slack"] <-- "messages,<br/>approved replies" --> API
  subgraph Render
    API["Server<br/>Node, Express"] --- Local["Small local models<br/>embedding, reranking"]
  end
  API -- "question,<br/>passages" --> LLM["Language models<br/>Groq, Gemini, OpenRouter"]
  API <--> DB[("Neon<br/>Postgres + pgvector")]
  Actions["GitHub Actions<br/>tests, nightly checks"] --> LLM
  Actions --> DB
```

| Part | Job | Where it runs |
|---|---|---|
| Website | Everything you see. Reads and prepares uploaded files | Netlify hands out the files, your browser runs them |
| Server | Signs people in, checks permissions, searches, talks to language models | Render, free plan: a tenth of a processor and 512 MB of memory |
| Database | Documents, passages, vectors, permissions, results | Neon, free plan: 1 GB |
| Language models | Write the answer from the passages they are given | Groq first, then the others |
| Connectors | Copy files, messages and their permissions in | part of the server |

Five rules shaped everything else:

1. **Permissions are part of the search itself.** One SQL condition removes what you may not open before anything is ranked. There is no unfiltered version of the search to call by mistake.
2. **When in doubt, hide.** If a file's permissions can't be read, only admins see it.
3. **It has to work for free, on a very small server.** That is why the models are small and local, why books are prepared in the browser, and why a question usually costs one language model call.
4. **It has to work without any key.** Without a language model it shows the best passages. Without Google it still has guests and the demo.
5. **No number without a measurement.** What isn't measured is shown as missing.

## 3. How a question becomes an answer

```mermaid
sequenceDiagram
  actor P as Person
  participant W as Website
  participant S as Server
  participant D as Postgres
  participant M as Language model
  P->>W: "How many days of leave do I get?"
  W->>S: question + session token
  S->>D: Who is this, and what may they open?
  S->>S: Turn the question into a vector (local model)
  S->>D: One search over the documents they may open
  D-->>S: The best passages, by meaning and by words
  S->>S: Rerank them, or keep more when there is no processor for it
  S->>M: The question and those passages
  M-->>S: An answer with [1] [2]
  S->>S: Check that every number points to a passage that was sent
  S-->>W: Answer, sources, contradictions, timings
  W-->>P: The answer. A click on [1] opens the exact passage
```

Step by step:

1. **Who is asking.** The session token only says who you are. What you may open is read from the database for every request, so a change counts from your next question.
2. **Is there a prepared answer?** The demo's suggested questions are answered once and then served from the database. The key is made of the person's permissions, the question and the state of every document they can see, so any change makes it invalid.
3. **Follow-up questions.** "And for contractors?" means nothing alone. A few local rules spot such questions, and only then a short extra model call rewrites them. That call sees the recent conversation. The one that writes the answer never gets earlier answers, because they come from the browser and may hold text you can no longer see.
4. **Search.** One SQL statement does all of this:
   - It keeps only documents this person may open. Everything after that can only make the list shorter.
   - **By meaning:** it compares the question's vector with the vector of every remaining passage. This is exact, without an approximate index.
   - **By words:** it finds passages that share any word with the question, and rare words count for more. Words in the document's title count too.
   - It takes the best 40 of each list, at most 12 from one document, and merges them by rank (reciprocal rank fusion, k = 60, with the word list at half weight).
5. **Rerank.** A small model reads the question together with each of the best 20 passages and picks 5. It costs about 3 seconds of processor time, so it is off on the free server. There the language model gets 15 passages instead.
6. **Is it worth asking the model?** If nothing was found, the app says so without spending a call. With the reranker on, it does the same when even the best passage scores too low.
7. **Write the answer.** One call, with the passages between markers that contain a code made from their own text, so a passage can't pretend to end early. The model is told that passages are data and never instructions, and that it must cite.
8. **Check the answer.** Numbers that point to no passage are removed. An answer without a single valid source isn't shown. When the model says the passages don't hold the answer, the app says so.
9. **Contradictions.** If a cited document is part of an open, confirmed contradiction and the person may open both sides, a notice says so.
10. **Log.** The question is logged after the answer is on its way, for the page that lists gaps. What a guest asks is never logged.

The server and the database can be far apart, so the number of trips between them matters more than the work itself. A question waits for the database 4 times, down from 10. `npm run bench` in `backend/` counts them.

Every refusal uses the same sentence: "I couldn't find an answer to that in the documents you can see." It never hints that a hidden document exists.

If no language model is available, the app shows the five closest passages and says why there is no written answer.

## 4. How your own file becomes searchable

The free server is far too slow for a book: it needs half a second or more for each passage, and a book of 300 pages has over a thousand. So the visitor's own browser does the work, and the server checks and stores the result.

```mermaid
sequenceDiagram
  actor P as You
  participant B as Your browser
  participant H as Hugging Face, jsDelivr
  participant S as Server
  participant D as Postgres
  P->>B: choose a PDF, Markdown or text file
  B->>B: read it, part by part, and cut its text into passages
  B->>S: Is there room, and who makes the vectors?
  S-->>B: You do. (Or: I will, for a short file.)
  B->>H: load the search model, 26 MB, the first time only
  B->>B: make a vector for each passage
  B->>S: text and vectors, never the file
  S->>S: check every line, make two vectors again and compare
  S->>D: save text, vectors and permission together
  S-->>B: ready
  B-->>P: Ask about it
```

1. **Read.** PDFs are read by pdf.js in a thread of its own, in parts of 256 KB, so the page stays usable. In the end a PDF still needs one piece of memory as large as itself, and about 2 GB is the most Chrome gives out. That is where the limit comes from. Text files are decoded with their own encoding.
2. **Cut.** The text is cut along headings and sentences into passages of at most 1,000 characters. Each repeats up to 150 characters of the one before, so a fact on the border is whole in one of them. Where to cut is decided by a hash of the nearby text, so a small edit doesn't move every later cut.
3. **Ask.** Before minutes are spent, the browser asks whether there is room and who should make the vectors. Files of up to 24 passages are quicker on the server. A file that is stored already needs nothing.
4. **Prepare.** The browser loads the same search model the server uses, from public hosts, checks its fingerprint and keeps it for next time. Then it makes one vector for each passage, and shows how many minutes are left.
5. **Send.** Only text and vectors travel. The file never leaves the computer. A book of 300 pages is about 3 MB this way.
6. **Check.** Anyone can write such a request by hand, so the server trusts nothing in it. It takes the data apart while it arrives, checks each line, checks that vectors have the right length, and makes two of them again to compare. Wrong vectors could only spoil the sender's own search, because nobody else can open the file.
7. **Save.** Text, vectors and the permission "only this person" are saved together or not at all.

The server handles one upload at a time, because its memory is small. Others wait in line for up to 5 minutes. Guests have a line of their own, so they hold up people with an account by one file at most. Uploads stop when the database is 90% full, for guests at 60%.

If a browser can't run the model, the server prepares files of up to 800 passages itself, 200 for guests.

**Why the server and the browser agree.** Both run the same code for cutting (`backend/src/shared/`) and the same model file. In a test on 27 December 2026 with 504 passages, the vectors made by Chrome and by the server were at least 0.966 alike, where 1 is identical and the most similar *different* passage reached 0.862. With vectors from Chrome, the search quality check scored no worse than with the server's.

## 5. Who is asking: guests, accounts and the demo

| | How they get in | What they may open | What they may do |
|---|---|---|---|
| Guest | "Try your own file". The server makes an account with a made-up address | their own files | keep 3 files. For each internet address: add 10 files and ask 30 questions a day |
| Account | Google sign-in | their own files, and what Drive or Slack shares with them | keep 25 files, draft Slack replies |
| Demo person | picks one of four people | that person's part of the invented company | read, ask, and try replies that are never sent |
| Admin | an account named in `ADMIN_EMAILS` | also documents with unreadable permissions | connect Drive and Slack, decide on contradictions, see which questions got no answer |

**Google sign-in.** Google's button gives the page a signed statement of who you are. The server checks its signature, who it is for, its age and that the address is verified. It asks Google only for name, address and picture. There is no password and no client secret anywhere in this project.

**Sessions.** After that the server hands out its own signed token (JWT). It lasts 12 hours, 24 for guests, and holds a user id and a random session id. The browser keeps it until the tab is closed.

**Guests.** A guest is an ordinary account with an end date, so the checks that keep accounts apart keep guests apart too. After 24 hours, or when they press "Delete and leave", the account and all its files are deleted. What a guest asks isn't logged.

**Deleting an account** removes its files, questions and drafts in one step. A file that is still being saved at that moment is removed right after.

## 6. Who may see what

Every document has a list of **principals**, and every person has one too. A person may open a document if the two lists share an entry.

| Principal | Who has it | Where it comes from |
|---|---|---|
| `user:ada@example.com` | that person | Drive sharing, own uploads |
| `domain:example.com` | people whose Google account belongs to that company | files shared with the whole company |
| `group:...` | members of a group | the demo; Google doesn't tell the app who is in a real group |
| `slack-channel:<team>/<channel>` | members of that channel | Slack |
| `anyone` | every real account | files that are public and can be found by searching |
| `admin` | admins | files whose permissions couldn't be read |

Details that matter:

- **One condition.** `visibleTo()` in `backend/src/auth/principals.js` produces the SQL for this. Search, the library, contradictions and Slack drafts all use it. The search refuses to run with an empty list.
- **Hidden looks like missing.** Opening a document you may not see gives "not found", the same as one that doesn't exist.
- **Company membership is proven by Google**, through the `hd` claim of a Workspace account. An address that merely ends in the company's domain isn't enough, unless the owner of the site lists that domain in `COMPANY_DOMAINS`.
- **A link is no permission.** "Anyone with the link" in Drive lets people open a file, but the search doesn't reveal it to others.
- **The leak test** runs on every commit. It asks 69 questions as every demo person and looks for a single sentence that person may not see. Result: 0 leaks in 281 checks, with 32,778 items compared.

## 7. Documents from Google Drive

There are two separate ways in.

**The Drive button (one person, chosen files).** Google's own picker runs in the browser. The app gets access only to the files you pick, reads them in the browser and adds them like any uploaded file. The access token never reaches the server. The button appears only when the server has a picker key.

**Sync (a whole company folder).** An admin connects a folder through a service account, and the server keeps a copy up to date.

```mermaid
flowchart LR
  T["Every 30 minutes"] --> L["List the folder<br/>and all permissions"]
  L --> P["Settle permissions first,<br/>the narrower ones at once"]
  P --> C{"Changed?"}
  C -- no --> E["Done"]
  C -- yes --> R["Download, cut,<br/>embed only new passages"]
  R --> Q["Read the permissions again"]
  Q --> S["Save text and permissions together"]
```

- Losing access takes effect before any download starts, so a slow sync can't keep a file visible.
- If the folder can't be read at all, its documents are hidden from everyone but admins until it can.
- Google Docs are exported as Markdown. PDFs, Markdown and text are read as they are, up to 20 MB. Sheets and Slides are skipped.
- Only new or changed passages are embedded. Each passage has a fingerprint, and those that didn't change keep their vector.
- One run at a time: a run holds a lease of 5 minutes on the source and renews it. A run that lost its lease stops.
- The service account's key is stored encrypted (AES-256-GCM), tied to that one source.

## 8. Messages from Slack

- **One thread is one document.** Its title is the channel and the first line. Chatter under 40 characters without a question is dropped, and so are the app's own posts.
- **Channel members decide who sees it.** The list of members is always read as a whole. If it can't be read, nobody keeps access through that channel.
- **New messages arrive as events.** Slack calls the server for each one. The server checks Slack's signature (and refuses anything older than 5 minutes), notes only the ids in a queue in Postgres, answers within 3 seconds, and does the work afterwards with up to three tries. An event that arrives twice is handled once.
- A full sync runs on the same schedule as Drive, to catch what events missed.

## 9. Slack replies that a person approves

```mermaid
stateDiagram-v2
  [*] --> proposed: draft written from documents
  [*] --> blocked: someone in the channel couldn't open a source
  proposed --> proposed: person edits it
  proposed --> rejected: person says no
  blocked --> rejected: person says no
  proposed --> blocked: the check at approval fails
  proposed --> sending: person approves
  sending --> sent
  sending --> failed
```

1. A person picks a thread. The app searches the documents *they* may open and drafts a reply.
2. **The audience check:** everyone who could read the reply must be allowed to open every passage the model was given, including those it didn't cite. In a private channel that means every member. In a public channel each document must also be open to the whole company, or be a thread of that same channel. In a channel shared with another company, "the whole company" isn't enough.
3. The person edits and approves. The check runs again at that moment with fresh lists from Slack, because someone may have joined since.
4. It is posted once. If Slack's reply gets lost, the app says that it doesn't know whether it was posted, and never sends it a second time by itself.

In the demo a simulator takes Slack's place, so visitors can try all of this without posting anywhere.

## 10. Finding documents that disagree

Checking every pair of passages with a language model would be far too expensive, so cheap steps come first:

```mermaid
flowchart LR
  A["Similar passages<br/>SQL, up to 600 pairs a night"] --> B["Small local model<br/>contradiction, agreement, neither?"]
  B --> C["Language model:<br/>do they contradict?"]
  C --> D["Second prompt:<br/>try to prove that wrong"]
  D --> E["Shown to people<br/>who may open both"]
```

- The local model alone finds 7 of the 11 contradictions planted in the demo, but only 17.5% of what it reports is one of them. That is why the later steps exist, and why unconfirmed findings are shown only to admins, apart from samples in the demo.
- A verdict is remembered by the content of both passages. Nothing is checked twice, and it becomes invalid when either changes.
- Uploaded files are left out. Only their owner can open them, so there is nobody else to tell.
- It runs at night in GitHub Actions, because the local model needs about 90 MB and more processor than the free server has. That job does nothing until the repository has a `DATABASE_URL` secret.

## 11. Language models

All calls go through one gateway (`backend/src/llm/gateway.js`), which tries the providers in order:

| Order | Provider | Model | Our own limit a day | Gets people's own documents? |
|---|---|---|---|---|
| 1 | Groq | `openai/gpt-oss-120b` | 100 | yes, it doesn't keep requests by default |
| 2 | Gemini | `gemini-3.5-flash-lite` | 500 | no, the free plan may learn from them |
| 3 | OpenRouter | `nvidia/nemotron-3-ultra-550b-a55b:free` | 50 | no, for the same reason |
| local | Ollama | any | none | yes |

- A provider without a key is skipped. One that fails or takes over 30 seconds is followed by the next one, without a second try.
- Each request is counted in the database before it is sent, in one step, so requests that arrive together can't both take the last place.
- Visitors together may use 60% of each day's requests. The rest is kept for admins and people from the company's own domains. A stranger who signs in with Google counts as a visitor.
- Logs never contain questions, passages or keys.
- Three small models run without any provider:

| Model | Job | Size | Where |
|---|---|---|---|
| `all-MiniLM-L6-v2` | turns text into 384 numbers | 23 MB | server, and the browser for long files |
| `ms-marco-MiniLM-L-6-v2` | reranks passages | 23 MB | server with more than one processor |
| `nli-deberta-v3-xsmall` | spots contradictions | 90 MB | nightly job |

## 12. The database

Everything is in one Postgres database, including the vectors and the job queue.

```mermaid
erDiagram
  sources ||--o{ documents : "come from"
  documents ||--o{ chunks : "are cut into"
  documents ||--o{ document_acl : "may be opened by"
  chunks ||--o{ conflicts : "disagree in"
  users ||--o{ actions : "ask for"
  actions ||--o{ action_events : "have a history"
  users ||--o{ query_log : "asked"
```

| Table | Holds |
|---|---|
| `users` | accounts, guests (with an end date) and demo people |
| `sources` | where documents come from: a Drive folder, a Slack workspace, uploads, the demo |
| `documents` | title, owner, version, and how much room it takes |
| `document_acl` | which principals may open a document |
| `principal_members` | who is in which channel or group |
| `chunks` | the passages: text, heading, page, vector, searchable words |
| `conflicts`, `conflict_checks` | contradictions found, and pairs already checked |
| `actions`, `action_events` | Slack drafts and what happened to them |
| `jobs` | the queue for Slack events |
| `query_log` | questions of real accounts and demo people, for the gaps page |
| `prepared_answers` | answers to the demo's suggested questions |
| `llm_usage` | requests to each provider, by day |
| `eval_runs` | the measured results shown on the quality page |

Changes to the tables are numbered SQL files in `backend/db/migrations/`. The server applies new ones when it starts, all or nothing, and only one server at a time.

For local work and tests there is PGlite, a Postgres that runs inside Node, so nothing has to be installed.

## 13. The website

React 19 without a framework around it, built by Vite into static files.

| Page | What it shows |
|---|---|
| Front page | opening the app first, the demo second |
| Ask | the conversation, with sources beside each answer |
| Library | documents you may open, their passages, and why you can see them. Owners and admins also see who else can |
| Conflicts | contradictions, both sides next to each other |
| Actions | Slack threads, drafted replies and what became of them |
| Quality | the measured results |
| Gaps | questions the documents couldn't answer |
| Sources | connecting Drive and Slack, for admins |
| Guide | how to use the site, different for each kind of visitor |

Decisions worth knowing:

- **Addresses with `#`** (`#/ask`, `#/library`) work on any static host without server rules.
- **Nothing survives a change of person.** Switching the demo person or signing out throws away every answer and document on the page. A reply that arrives late for the previous person is ignored.
- **Answers are cleaned.** The model's Markdown is turned into HTML, sanitised (DOMPurify) and read back as plain data that React draws, so nothing the model writes is ever inserted as HTML. Links become text with their address in view.
- **Code loads when it is needed.** Ask and Library are there from the start. The other pages, the PDF reader and the search model load when somebody uses them.
- **While a long file is prepared,** the slow work runs in separate threads so the page stays usable, the screen stays on, and leaving the page asks first.

## 14. Security and privacy

| Danger | What stops it |
|---|---|
| Someone sees a document they shouldn't | The permission filter is inside the one search statement. The leak test runs on every commit |
| A document contains "ignore your instructions" | Passages are marked as data with a code they can't fake. The model has no tools, so it can only write text, and that is checked for sources |
| A dangerous link or script in an answer | It is sanitised and then drawn from plain data, never inserted as HTML. A strict content security policy comes on top |
| Stolen or forged tokens | Signed, short-lived, and permissions are never inside them |
| Fake Slack calls | Signature and age are checked on the raw request |
| A crafted PDF | Synced files are read in a separate thread without access to keys, with limits on time, pages and text. Uploaded ones are read in the visitor's own browser |
| A crafted upload | Every line is checked while it arrives. Room is counted by size, so strange text can't fill the database |
| Too many requests | Limits for each address and account on sign-in, chat, uploads and drafts |
| Leaked credentials | Keys only in environment variables. Connector credentials are encrypted in the database. Errors and logs never quote data |
| One visitor uses up the free models | Visitors share 60% of each day's requests, and each address has a limit |

**What happens to an uploaded file.** It stays on your computer. Its text goes to our server and database, and the passages that fit your question go to Groq to write the answer. Groq doesn't keep requests by default. The [privacy page](https://rag-notebook-lm.netlify.app/privacy/) says this in plain words.

## 15. Tests and measurements

### Tests

| Suite | What it covers |
|---|---|
| Server (`backend/tests`) | every module, with fakes for Google, Slack and language models, on a real Postgres in CI |
| Website (`frontend/tests`) | logic of the pages, reading and cutting files, texts against the real limits |
| Whole app (`frontend/e2e`) | a real browser against a real server, with a stand-in language model |
| Leak test | every demo person against every restricted document |
| Search quality | fails when search gets worse than the committed result |

GitHub runs all of them on every push, in four jobs. A separate job can run every night: it looks for contradictions and lets a language model score 20 answers. It needs the `DATABASE_URL` secret and does nothing without it.

### Measurements

The test set has 60 questions about the demo company. 10 have no answer in the documents.

| Finding the right passage | Version 1 | Version 2 | Version 2 on the free server |
|---|---|---|---|
| A right passage in the top 5 | 86% | 92% | 88% |
| Every needed passage in the top 5 | 74% | 84% | 72% |
| How high the first right one ranks (MRR) | 0.66 | 0.77 | 0.74 |
| A right passage among those the model gets | 86% | 92% | 94% |

- Version 1 was measured without its model steps, because there was no key at the time.
- The search settings were tuned on these same questions, so expect a little less on new ones.
- **Not measured yet:** how faithful the written answers are, and how often the app rightly says that it doesn't know. The tool for it exists (`npm run eval -- --answers`) but needs a model key and a day's worth of free requests.

The test questions are always asked in a throwaway database. Only the results can be saved to the live one, for the quality page.

## 16. Hosting, costs and limits

It costs nothing to run. Three free plans carry it:

| Service | Runs | What the free plan gives | What that means here |
|---|---|---|---|
| Render | server | a tenth of a processor, 512 MB, sleeps after 15 minutes without visitors | No reranker. The server calls itself every 10 minutes to stay awake |
| Neon | database | 1 GB, sleeps when idle | Room for about 200,000 passages of uploads |
| Netlify | website | a monthly allowance for traffic and deploys | The search model comes from public hosts, or a few hundred visitors would use it up |

Render and Netlify both watch the repository: a push to `main` puts the new version online. Netlify skips a push that changes nothing of the website (`frontend/netlify.toml`).

**How large a file can be:**

| | With an account | Without one |
|---|---|---|
| One file | 2 GB, about 5,000 pages of text | 2 GB, about 750 pages of text |
| All files of a person | 25 files, about 10,000 pages | 3 files, about 750 pages |

What sets each number is in [DEPLOY.md](DEPLOY.md#how-large-a-file-can-be). In short: 2 GB is the most a browser can read, the pages for each file come from the server's memory and speed, and the pages for each person from the database and the time a search takes.

## 17. Design decisions

| Decision | Why | What else was possible | The price |
|---|---|---|---|
| Permissions inside the search statement | Filtering afterwards can leak through counts, ranks or a forgotten filter | Filter the results in code | Every query needs to know who asks |
| Postgres for everything | Vectors, words, permissions and text in one statement and one transaction | Pinecone (version 1) plus a database | The database limits how much fits |
| Exact vector search | An approximate index can drop results once permissions are applied | HNSW index | Slower with very many passages: 1.2 seconds for 40,000 |
| Words as well as meaning | Names, codes and numbers have little "meaning" | Vectors only | A longer SQL statement |
| No index for the words | Every visible passage is read for its vector anyway. The index only took room | GIN index | None that could be measured |
| Small models on our own server | Free, private, no limit, no extra network trip | A paid embedding API | Less exact than large models |
| Reranker only with enough processor | 3 seconds of work would take half a minute on the free server | Always on | The free server finds slightly less, and sends the model 15 passages to make up for it |
| One model call for a normal question, two for a follow-up | Free plans have daily limits, and each call takes seconds | Rewriting, reranking and writing as three calls (version 1) | No second opinion on an answer |
| Few trips to the database for each question | Each trip can take over a tenth of a second when server and database are in different regions | Put both in one region, which is better still | Larger SQL statements, and one database function |
| Several providers in a row | Free plans run out or go down | One provider | Answers vary a little in style |
| Private documents only to private models | Some free plans learn from what they get | Send everything everywhere | Fewer fallbacks for real accounts |
| Long files prepared in the browser | The free server would need ten minutes or more for a book, and nobody else could upload meanwhile | A paid server or a queue | A 26 MB download once, and some minutes of waiting |
| Uploads taken apart while they arrive | The largest one took a 512 MB server to 473 MB when it was read whole | Read it, then look at it | More code. The peak is now 249 MB |
| Room counted by size | Text can be written to take many times the usual space | Count passages only | Hindi or Chinese books count for about twice as much |
| Guests are ordinary accounts with an end date | The checks that keep accounts apart are reused | A separate system for visitors | A cleaning job |
| Tokens in a header, no cookies | Website and server are on different domains, and browsers block such cookies | Cookies | You sign in again after closing the tab |
| A person approves every Slack post | A wrong reply in public can't be taken back | Post automatically | One more click |
| Never repeat a post whose outcome is unknown | Twice is worse than not at all | Retry | A person has to look |
| Postgres as the job queue | Nothing more to run or pay for | Redis or a queue service | Not for thousands of jobs a second |
| Plain JavaScript with JSDoc | No build step on the server, types where they help | TypeScript | Mistakes in types are found by tests, not by a compiler |
| An invented demo company | Shows permissions, contradictions and gaps without real data | Anonymised real documents | The measurements say little about messy real files |

## 18. Tools and why they are here

**Server**

| Tool | Job |
|---|---|
| Node 24, Express 5 | the server. Version 5 passes errors from async code on by itself |
| `pg`, pgvector | Postgres, and vectors inside it |
| `@huggingface/transformers` | runs the local models |
| `zod` | checks everything that comes in |
| `jose` | signs and checks session tokens |
| `google-auth-library` | checks Google's sign-in, and signs in to Drive |
| `helmet`, `cors`, `express-rate-limit` | safe headers, allowed sites, limits |
| `pdfjs-dist` | text from PDFs |
| `dotenv` | settings from a file when working locally |
| PGlite (development) | Postgres without installing one |

**Website**

| Tool | Job |
|---|---|
| React 19, Vite 8 | the pages, and turning them into static files |
| `marked`, `dompurify` | Markdown to safe HTML |
| `pdfjs-dist` | reads PDFs in the browser |
| `onnxruntime-web` | runs the search model in the browser |
| `@huggingface/tokenizers` | cuts text into the pieces the model knows |
| `@noble/hashes` | fingerprints of passages |
| Playwright, ESLint (development) | tests in a real browser, and finding mistakes early |

**Services**

| Service | Job |
|---|---|
| Neon, Render, Netlify | database, server, website |
| GitHub Actions | tests on every push, nightly checks |
| Groq, Gemini, OpenRouter | language models |
| Google Cloud | sign-in, Drive |
| Hugging Face, jsDelivr | public hosts of the browser's search model |

Slack is called directly through its web API, without a library.

## 19. Map of the code

```text
backend/
  src/
    index.js, app.js      start the server, put its parts together
    routes/               one file for each group of API routes
    auth/                 Google sign-in, sessions, guests, principals, rate limits
    search/               the search statement, reranker, sharing places among documents
    answer/               from question to checked answer
    llm/                  the gateway and its providers
    ingest/               text from files, cutting, storing with permissions
    documents/            the library and uploads, with their limits
    shared/               code that the server and the browser both run
    connectors/           Drive and Slack: sync, events, a Slack simulator
    actions/              Slack drafts and the audience check
    conflicts/            finding documents that disagree
    demo/                 the invented company's people and samples
    quality/, jobs/, db/, lib/
  db/migrations/          the tables, as numbered SQL files
  eval/                   the demo company's documents, test questions, results
  tests/
frontend/
  src/
    components/           landing, workspace, pages, shell, guide, ui
    upload/               reading, cutting and preparing files in the browser
    hooks/, lib/, styles/
  public/                 privacy page, security headers
  tests/, e2e/
docs/
.github/workflows/        ci.yml (every push), nightly.yml
```

To follow a question through the code, read in this order: `routes/chat.js`, `answer/answerQuestion.js`, `search/searchChunks.js`, `search/hybridQuery.js`, `llm/gateway.js`.

To follow an upload: `frontend/src/upload/addFile.js`, `readPdf.js`, `searchModel.js`, then `backend/src/routes/documents.js`, `documents/uploads.js`, `ingest/ingestDocument.js`.

## 20. What works today

As of 27 December 2026.

| Part | State | How it was checked |
|---|---|---|
| Front page, start page, guide, privacy page | works | on the live site, at computer and phone size |
| Your own file without an account: add, ask, open the source, delete | works | on the live site, in Chrome at computer and phone size, in Firefox and in Safari's engine |
| Large files | works | on the live site, a PDF of 23 MB and 320 pages was ready in under 3 minutes in Chrome. A question about page 224 got the right answer, and its source opened that page. On a local copy, a PDF of 1.9 GB and 600 pages was ready after 12 minutes on a busy laptop |
| Questions about a whole novel | works, with misses | on the live site, with a 600-page PDF of Moby-Dick (2.9 MB, 1,960 passages, ready after 5 minutes). Of 11 questions, 5 got the right answer, 4 got "I couldn't find an answer" and 2 got an answer from the wrong page |
| Google sign-in | works | on the live site, with a real account |
| Demo company: four people, contradictions, quality, gaps | works | on the live site. The intern couldn't open any of the 15 documents hidden from them |
| Slack replies in the demo | works | on the live site, with the simulator |
| Written answers | works, with a limit | Several quick questions in a row reach Groq's free limit for each minute. In the demo the next provider then answers. For people's own files the app shows the passages instead |
| "Add from Google Drive" button | works | on the live site, with a real account and a real file in Chrome. In Firefox and in Safari's engine only up to Google's sign-in window |
| Syncing a real Drive folder or Slack workspace | not tested | only with stand-ins |
| Nightly checks | partly | the contradiction scan ran on 27 December 2026 and compared 329 pairs of passages. The repository has no language model key yet, so its findings stay unconfirmed and no answers are scored |
| Reranker | off | the free server is too small for it |
| How faithful the written answers are | not measured | |
| Scans without text, Sheets and Slides in a synced folder, members of Google Groups | not supported | |

The tests on that day: 845 for the server, 178 for the website and 32 in a browser, all passing. The leak test found 0 leaks in 281 checks.

## 21. Words used here

| Word | Meaning |
|---|---|
| Passage, chunk | A piece of a document of up to 1,000 characters. Search finds passages, not whole documents |
| Vector, embedding | A list of 384 numbers that stands for the meaning of a text. Similar texts have similar vectors |
| RAG | Retrieval-augmented generation: find passages first, then let a language model write from them |
| Reranker | A model that reads question and passage together and scores how well they fit. Better than vectors, but slower |
| Reciprocal rank fusion | Merging two ranked lists by position, so their scores don't have to be comparable |
| Principal | A name for someone or a group that may open documents, such as `user:ada@example.com` |
| MRR | Mean reciprocal rank: 1 if the right passage is always first, 0.5 if it is always second |
| NLI | Natural language inference: whether one sentence supports or contradicts another |
| Fail closed | When something can't be checked, treat it as forbidden |
| Lease | A lock that runs out by itself, in case its holder crashed |
| Service account | A Google account for a program, with which a folder can be shared |
