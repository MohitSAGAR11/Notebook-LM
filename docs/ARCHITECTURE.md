# Architecture

A company brain: it syncs Google Drive and Slack, answers only from what each person may see, reports its own answer quality, flags contradicting documents, and posts approved replies.

Backend: Node 22+, JavaScript with JSDoc, Express 5, Zod at the edges, Postgres + pgvector. Frontend: Vite + React 19.

## The one rule

Every passage read goes through `searchChunks(ctx, { principals, query })` in `backend/src/search/`. It has no unfiltered version. Any other query that touches `documents` or `chunks` for a person must use `visibleTo()` from `backend/src/auth/principals.js`. Titles, citations and conflict notices count as document content.

Background jobs that read everything (sync, conflict scan) never return their results straight to a person.

## ctx

Every service function takes `ctx` first. Tests pass fakes (`backend/tests/helpers/fakes.js`).

```js
ctx = {
  config,    // src/config.js, frozen
  db,        // src/db/client.js: query(sql, params) -> { rows, rowCount }, tx(fn), exec(sql)
  embedder,  // embedQuery(text) -> number[384], embedTexts(texts) -> number[][]
  reranker,  // score(query, texts) -> number[] raw cross-encoder logits, higher is better
  llm,       // isConfigured() -> bool, complete({ messages, maxTokens, temperature, purpose, isVisitor }) -> { text, provider, model }
  google,    // verifyIdToken(credential) -> { sub, email, emailVerified, name, picture, hostedDomain }
  driveClientFor,  // (source) -> Drive client
  slackClientFor,  // (source) -> Slack client; the simulator for demo sources
  now,       // () -> Date
}
```

## Modules

| Module | Exports |
|---|---|
| `auth/principals.js` | `principalsForEmail(ctx, email)`, `principalsForAccount(ctx, row)` for a row from `findUserById`, `visibleTo(alias, param)`, `assertPrincipals`, `normalizeEmail`, `isAdmin`, `isVisitor` |
| `auth/middleware.js` | `attachUser(ctx)` sets `req.user` (or null), `req.principals` and `req.sessionId`; `requireUser`, `requireAdmin`, `requireWriter` (blocks demo personas) |
| `search/searchChunks.js` | `searchChunks(ctx, { principals, query, limit = 5, candidates = 20 })` -> `{ passages, candidates, timings }` |
| `ingest/chunker.js` | `chunkSections(sections)` -> `[{ text, heading, page, hash }]` |
| `ingest/extract.js` | `extractSections({ buffer, mimeType, fileName })` -> `[{ heading, page, text }]` |
| `ingest/ingestDocument.js` | `ingestDocument(ctx, input)`, `setDocumentAccess(ctx, input)`, `removeDocument(ctx, input)` |
| `answer/answerQuestion.js` | `answerQuestion(ctx, { user, principals, question, history })` -> chat response below |
| `llm/gateway.js` | `createLlm({ config, db, now })`; `llm/json.js`: `safeParseJSON(text)` |
| `connectors/drive/*` | `syncDriveSource(ctx, source)`, `createDriveClient` |
| `connectors/slack/*` | `verifySlackSignature`, `processSlackJob(ctx, job)`, `syncSlackSource(ctx, source)`, `createSlackClient`, `createSlackSimulator` |
| `connectors/sync.js` | `syncSource(ctx, sourceId)`, `startSyncSchedule(ctx)` |
| `actions/slackReply.js` | `proposeReply`, `editDraft`, `approveReply`, `rejectReply`, `listActions`, `checkAudience` |
| `conflicts/scan.js` | `scanConflicts(ctx, { nli, maxLlmCalls })`; `conflicts/read.js`: `listConflicts(ctx, { principals })`, `conflictsForDocuments(ctx, { principals, documentIds })` |
| `quality/read.js` | `qualityReport(ctx)`, `knowledgeGaps(ctx, { user })` |

### Passage

```js
{ chunkId, documentId, title, url, connector, kind, heading, page, chunkIndex, text, updatedAt,
  vectorRank, vectorScore, textRank, rrfScore, rerankScore }   // ranks are 1-based or null
```

`candidates` holds the same objects before the final cut, for the answer trace. If the reranker is off or fails, `rerankScore` is null and RRF order is kept.

### ingestDocument input

```js
{ sourceId, externalId, kind: "file" | "thread", title, url, mimeType, ownerEmail, sections, contentHash,
  sourceUpdatedAt, metadata, access: { principals: string[], status: "ok" | "unreadable", note } }
-> { documentId, changed, embedded, kept, removed }
```

- Access is written in the same transaction as the content, so a document is never searchable with the wrong permissions.
- Chunks are matched by `chunk_hash`; only new ones are embedded. An unchanged `contentHash` embeds nothing but still updates access.
- `status: "unreadable"` always stores exactly one principal, `admin`, whatever `principals` says. Fail closed.

`setDocumentAccess(ctx, { documentId, access })` replaces the grants in one transaction. `removeDocument(ctx, { sourceId, externalId })` deletes the document; chunks, grants and conflicts cascade.

## Principals

| Principal | Granted when |
|---|---|
| `user:<email>` | always, for a verified email |
| `domain:<domain>` | Google's verified `hd` claim matches, the domain is in `COMPANY_DOMAINS`, or the user is a demo persona |
| `group:<email>` | a source recorded the membership |
| `slack-channel:<team>/<channel>` | a source recorded the membership |
| `anyone` | every real account; never demo personas or guests, so public visitors can't reach real files |
| `admin` | the email is in `ADMIN_EMAILS`, and is a Gmail address or matches Google's `hd` claim |

A guest, someone without an account, holds exactly one principal: `user:<their made-up address>`. That address ends in `@guest.invalid`, a name that can never exist, and `principalsForEmail` returns before it looks at memberships, domains or admins.

Link-only sharing (Drive `allowFileDiscovery: false`) is not treated as `anyone`: people with the link can open the file, but search must not reveal it to others.

## HTTP API

JSON, `Authorization: Bearer <token>`. Errors are `{ error: string, code?: string }`; `error` is written for the person reading it. A document the caller can't see is a 404, never a 403.

| Route | Who | Response |
|---|---|---|
| `GET /api/health` | anyone | `{ status, version }`, never touches the database |
| `GET /api/config` | anyone | `{ demoMode, googleClientId, googlePicker: { apiKey, appId } \| null, guest: { hours, maxFiles } \| null, llmConfigured, upload: { maxBytes, extensions } }` |
| `GET /api/auth/personas` | anyone | `{ personas: [{ key, name, title, email, blurb }] }` |
| `POST /api/auth/google` `{ credential }` | anyone | `{ token, user }` |
| `POST /api/auth/demo` `{ persona }` | anyone | `{ token, user }` |
| `POST /api/auth/guest` | anyone, 20 an hour per address | `{ token, user }` for a visit of 24 hours |
| `GET /api/me` | signed in | `{ user }` |
| `DELETE /api/me` | account or guest | 204, and the account with its files, questions and drafts is gone. 403 for demo people |
| `GET /api/suggestions` | signed in | `{ suggestions: [{ question, hint }] }` |
| `POST /api/chat` `{ question, history }` | signed in | chat response |
| `GET /api/documents` | signed in | `{ documents: [Document] }` |
| `GET /api/documents/:id` | signed in | `{ document, passages: [{ id, index, heading, page, text }] }` |
| `POST /api/documents` multipart `file` | writer | 201 `{ document }`; one upload at a time per person and one for the whole server, others wait up to 2 minutes (429 `upload_busy`). 408 when sending takes over 2 minutes (1 minute without an account), 409 `upload_limit` when there is no room, 422 for a file that is too big or too slow to read |
| `DELETE /api/documents/:id` | owner of an upload | 204 |
| `GET /api/sources` | admin | `{ sources: [Source], serviceAccountEmail? }` |
| `POST /api/sources/drive` `{ name, folderId, serviceAccountJson? }` | admin | 201 `{ source, serviceAccountEmail }` |
| `POST /api/sources/slack` `{ name, botToken? }` | admin | 201 `{ source }` |
| `POST /api/sources/:id/sync` | admin | `{ source }` after the sync |
| `DELETE /api/sources/:id` | admin | 204 |
| `POST /api/slack/events` | Slack, signed | 200 within 3 seconds |
| `GET /api/actions` | signed in | `{ actions: [Action], channels: [{ sourceId, id, name, threads: [{ ts, excerpt, author }] }] }` |
| `POST /api/actions/slack-reply` `{ sourceId, channelId, threadTs }` | signed in | `{ action }` |
| `PATCH /api/actions/:id` `{ draft }` | requester | `{ action }` |
| `POST /api/actions/:id/approve` `{ text }` | requester | `{ action }` |
| `POST /api/actions/:id/reject` | requester | `{ action }` |
| `GET /api/conflicts` | signed in | `{ conflicts: [Conflict] }` |
| `POST /api/conflicts/:id/status` `{ status }` | admin | `{ conflict }` |
| `GET /api/quality` | signed in | `{ versions: [...], leak, conflicts, generatedAt }` |
| `GET /api/gaps` | signed in | `{ gaps: [{ question, count, lastAskedAt }], isSample }` |

Codes a client may act on: `rate_limited`, `invalid_input`, `llm_unavailable`, `database_missing`, `google_not_configured`, `email_taken`, `upload_busy`, `upload_limit`, `file_too_large`, `unsupported_type`, `already_connected`.

### Shapes

```js
User     = { id, email, name, pictureUrl, isAdmin, isDemo, isGuest, guestExpiresAt, personaKey, title, canUpload }
Document = { id, title, url, connector, kind, sourceName, updatedAt, chunkCount, access: [{ principal, label }],
             aclStatus, aclNote, isMine }
Source   = { id, connector, name, status, lastError, lastSyncedAt, stats: { added, updated, removed, unchanged, embedded, restricted } }

ChatResponse = {
  id, status: "answered" | "refused" | "passages",   // passages: no LLM available, best passages shown instead
  answer,                                            // markdown with [1] markers
  citations: [{ n, chunkId, documentId, title, url, connector, kind, heading, page, text, updatedAt, score }],
  conflicts: [Conflict],                             // only between documents this person can see
  trace: { rewritten, llmCalls, model, isPrepared,
           timings: { rewriteMs, embedMs, searchMs, rerankMs, generateMs, totalMs },
           candidates: [{ chunkId, title, heading, vectorRank, textRank, rrfScore, rerankScore, isUsed }] }
}
// score: the raw reranker score, or the merged search score without a reranker. For ordering, not a percentage.
// isUsed: the passage was given to the model, or shown when there was none. Not the same as cited.

// Always only between documents the reader can open. confirmed: shown to all of them. candidate (local model only,
// mostly false alarms): admins. isSample: planted in the demo company, found by the scan, shown to demo personas.
Conflict = { id, topic, summary, stage: "candidate" | "confirmed", status, isSample, detectedAt, newer: "a" | "b" | null,
             a: { documentId, title, url, updatedAt, claim, text }, b: { ...same } }

Action = { id, kind, status, isSimulated, channelId, channelName, threadTs, threadExcerpt, question, draft, approvedText,
           citations, audience: { ok, reason, blockedDocuments: [title], unknownMembers: number }, sentAt, error, createdAt }
// audience is null when Slack couldn't be asked; approving checks again.
// audience.reason: null | "members" | "public_channel"
//   members: someone in the channel can't see a document, or has no known email (unknownMembers)
//   public_channel: people outside the channel can read it too, and a document isn't open to the whole company
//   null with ok false: a passage behind the draft has gone, so it can't be checked any more

// version: "v1" | "v2" | "v2-small"; v2-small is v2 without the reranker, as the free server runs it
Quality.versions[] = { version, kind, label, createdAt, gitSha, metrics }
  retrieval metrics: { hitRate5, hitRate5All, mrr, givenRate, givenRateAll, passagesGiven, questions, latencyMsP50, latencyMsP95 }
  answers metrics:   { faithfulness, correctRefusals, questions }
```

## Demo company

Brightpine Supply Co., `brightpine.example` (a reserved domain, so it can never belong to anyone). The corpus lives in `backend/eval/corpus/`; `backend/eval/corpus/manifest.json` lists each document, who may see it, and the planted contradictions. Everything in it is invented.

Personas: `intern`, `hr`, `finance`, `ceo`. They are read-only, and see only the demo company.

## Decisions

- **Exact vector search.** Add HNSW with iterative scan only past about 50k chunks; filtering after an approximate search can drop results.
- **CPU.** Reranking 20 passages takes about 3 CPU-seconds, half a minute on Render's free 0.1 CPU. `RERANK_ENABLED` defaults to on only when the server has more than one CPU; without it the merged search order is used and the language model gets 15 passages instead of 5, so the right one still reaches it as often. The evaluation reports both. Slack drafts always use 5, because everything the model sees must be open to the whole channel.
- **Memory.** Embedder + reranker measured 163 MB resident together, so both fit a 512 MB server. Embedded Postgres (PGlite) peaked at about 1.15 GB, so it is for local use only and production requires `DATABASE_URL`.
- **Sessions are Bearer tokens,** because the frontend and API are on different sites and third-party cookies are blocked in some browsers. A token carries the user id and a random session id, never permissions: those are read from the database on every request. The session id has one job: visitors share the demo accounts, so each browser session sees and changes only its own demo drafts. Signing in again, or switching the demo person, starts a new session. Real accounts see their drafts from any session.
- **Guests are ordinary user rows with an end date.** The permission checks that keep accounts apart then keep guests apart too, with nothing new to get wrong. The end is checked on every request, so it doesn't depend on the cleaning. A file that is still being read when its guest leaves is deleted right after it is stored; a row lock makes the two wait for each other. Nothing from a guest's file outlives it, because what they ask isn't logged.
- **The contradiction scan skips every uploaded file.** Only its owner can open it, so a finding would reach nobody else, and the verdicts quote both passages: they would outlive a file its owner deleted.
- **Private documents, private models.** The gateway takes `isPrivate` and skips every provider that may learn from what it is sent. It is set for everyone but the demo personas, whose documents are invented.
- **The Drive button runs in the browser.** The visitor's token stays there, covers only files they pick, and the file goes through the same upload route as any other.
- **Visitor addresses.** Behind Render a request passes Cloudflare and Render's balancer, so `trust proxy` is 3 there and 1 elsewhere. The `RateLimit-Policy` header names whom a request was counted as (`pk`, a hash of the address), which is how to check it on a live server.
- **`backend/eval/`, not a top-level `eval/`,** so the server can seed the demo when only `backend/` is deployed.
