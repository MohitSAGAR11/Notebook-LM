# Put it online

The backend runs on Render, the frontend on Netlify, and the database on Neon. All three have a free plan. Do the steps in this order: without a database the live site can't answer anything.

You only need step 1 to 4 for the public demo. Google sign-in, Drive and Slack come after that.

## 1. Create the database (Neon)

1. Sign up at <https://neon.com> and create a project. Choose the region your Render server will run in (see [below](#keep-the-server-and-the-database-in-the-same-region)).
2. Open **Connect**, keep **Connection pooling** on, and copy the connection string. It starts with `postgresql://`.

This string contains a password. Don't commit it or paste it into a chat.

The tables and the `vector` extension are created when the server starts.

## 2. Load the demo company from your computer

This way the demo is complete the moment the site goes live, and you know the database works:

```bash
cd backend
npm ci
cp .env.example .env        # then put the Neon string after DATABASE_URL=
npm run migrate
npm run seed
```

You can run `npm run seed` again at any time. It only processes what changed.

If you skip this step, the server loads the demo itself. That takes about four minutes on the free plan, and until it is done answers are incomplete.

## 3. Set up the backend (Render)

Service settings: root directory `backend`, build command `npm ci`, start command `npm start`, health check path `/api/health`.

Under **Environment**:

| Variable | Needed | Value |
|---|---|---|
| `NODE_ENV` | yes | `production` |
| `NODE_VERSION` | yes | `24` |
| `DATABASE_URL` | **yes** | the Neon string. Without it only the health check works |
| `SESSION_SECRET` | yes | 32 or more random characters. Without it everybody is signed out at each restart |
| `ALLOWED_ORIGINS` | yes | your frontend's address, e.g. `https://rag-notebook-lm.netlify.app` |
| `RERANK_ENABLED` | yes, on the free plan | `false`. See "Speed" below |
| `GROQ_API_KEY` | one of these three | <https://console.groq.com/keys>. The fastest |
| `GEMINI_API_KEY` | | <https://aistudio.google.com/apikey> |
| `OPENROUTER_API_KEY` | | <https://openrouter.ai/settings/keys>. Its free models can take half a minute |
| `LLM_DAILY_LIMITS` | no | the most requests per provider and day, e.g. `{"openrouter":50}` |
| `LLM_PRIVATE_PROVIDERS` | no | who may see people's own documents, e.g. `groq,gemini`. Default: only Groq, because Google learns from its free tier and OpenRouter's free models vary. Without a Groq key, people see passages of their own files instead of written answers |
| `LLM_VISITOR_SHARE_PERCENT` | no | how much of each daily limit visitors may use together, `0` to `100`. Default `60`; the rest is kept for `ADMIN_EMAILS` and `COMPANY_DOMAINS` |
| `DEMO_MODE` | no | `true` lets visitors look around as an invented employee. `false` turns that off |
| `GUEST_MODE` | no | `true` lets visitors try their own files without an account, for a day. Follows `DEMO_MODE` unless you set it |
| `ENCRYPTION_KEY` | for Drive and Slack | another 32 or more random characters |

Make a random value with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

With several LLM keys, they are tried in this order: the next one is used when one fails or its limit is reached. The demo company's invented documents may go to any of them, everyone else's only to private ones. With none, people see the best passages instead of a written answer.

`PINECONE_API_KEY` and `PINECONE_INDEX_NAME` from version 1 are no longer used. Keep them until you are sure you won't go back to version 1.

## Keep the server and the database in the same region

The server asks the database several things in turn for each request, and every one is a full round trip. Between Oregon and Singapore, for example, each is well over a tenth of a second, and opening a new connection takes several. In the same region each takes a few milliseconds. No code change can make up for that, so create both in one region.

Render can't change the region of an existing service ([Regions](https://render.com/docs/regions#changing-a-services-region)). To move a server to a database in Singapore, make a new service next to the old one:

1. In Render, create a **New > Web Service** from the same repository and branch. Choose the region **Singapore**, with the settings in step 3.
2. Copy every environment variable from the old service. `DATABASE_URL`, `SESSION_SECRET` and `ENCRYPTION_KEY` must be exactly the same: with another `ENCRYPTION_KEY` the stored Drive and Slack credentials can't be read.
3. Deploy, and open `/api/health` on the new address. The new service gets an address of its own.
4. In Netlify, set `VITE_API_URL` to the new address and deploy the frontend again. The address is built into the page and its content security policy.
5. If Slack is connected, set the app's **Event Subscriptions > Request URL** to `https://NEW-BACKEND/api/slack/events` and wait until Slack marks it verified.
6. Change anything else of yours that calls the old address, such as an uptime monitor. Google sign-in and Drive list the frontend's address, so they stay as they are.
7. Check the live site as in step 5, then suspend the old service. Two free services would share one month's free hours, and both would sync the same sources.

The server's own keep-alive follows the new address by itself (`RENDER_EXTERNAL_URL`). The nightly GitHub job connects to the database directly and needs no change.

## 4. Set up the frontend (Netlify)

Base directory `frontend`, build command `npm run build`, publish directory `frontend/dist`. Set `VITE_API_URL` to the backend's address without a slash at the end, e.g. `https://notebook-lm-gity.onrender.com`. It is built into the page, so deploy again after changing it.

## 5. Check it

1. Open `https://YOUR-BACKEND/api/health`. It says `ok`.
2. Open the site, click **Try the demo** and ask "How do pay rises work here?".
3. Use **View as** to become the HR manager and ask again. The second answer uses a document the intern can't see.
4. Click **Open the app** on the front page, then **Use my own file**. Add a text file and ask about it. Then click **Delete and leave**.

## 6. Turn on the nightly checks (GitHub)

In the repository, under **Settings > Secrets and variables > Actions**, add `DATABASE_URL` and the LLM keys you use. Every night the workflow then looks for contradicting documents and scores 20 answers with a language model. Without `DATABASE_URL` it does nothing. Without an LLM key the scan still runs, but its findings stay unconfirmed, so only admins see them, and no answers are scored. To run it now: **Actions > Nightly quality > Run workflow**.

## 7. Connect real documents

- Google sign-in and Drive: [SETUP_GOOGLE.md](SETUP_GOOGLE.md)
- Slack: [SETUP_SLACK.md](SETUP_SLACK.md)

## How large a file can be

| | With an account | Without one |
|---|---|---|
| One file | 2 GB, about 5,000 pages of text | 2 GB, about 750 pages of text |
| All files of a person | 25 files, about 10,000 pages | 3 files, about 750 pages |

The visitor's browser reads the file and prepares its text for search. The server only gets text and numbers, so the size of the file costs it nothing. What sets the limits, and what you could raise with paid plans, all in `backend/src/documents/limits.js`:

- **2 GB** is as much as a browser can read of a PDF.
- **5,000 pages** (20,000 passages) in one file: the free Render server takes about a minute and a half to save them.
- **10,000 pages** (40,000 passages) per person, so that one account can't fill the database, and because a question reads all of them: with this many the search takes a little over a second.
- **200,000 passages** for everybody, about 620 MB of the 1 GB in Neon's free plan. Uploads also stop when the database is 90% full, and those without an account at 60%.

These numbers are for text like that of an English book, which takes 3 KB of the database for each passage. Hindi or Chinese takes about twice that, so half as many passages fit.

A book of 300 pages takes some minutes to prepare on a laptop, and longer on a phone. The first time, the browser also downloads the search model, about 26 MB, from Hugging Face and jsDelivr. If it can't, the server prepares files of up to 800 passages itself, 200 without an account.

## Visitors with their own files

- Each visit is an account of its own that ends after 24 hours. Its files, passages and account are deleted then, or at once when the visitor leaves. The server cleans up when it starts and whenever a visit ends.
- A visitor gets room for 3 files and 3,000 passages, about 750 pages. All visitors together get 60,000 of the 200,000 passages that uploads may take, so they can't crowd out people with an account. The numbers are in `backend/src/documents/limits.js`.
- One address can start 20 visits an hour, and add 10 files and ask 30 questions a day without an account. These are counted per address because starting a new visit is free. People who share an address, such as a school, share them too.
- Only one guest's file at a time stands in the line for uploads, so people with an account wait for one of them at most.
- `GUEST_MODE=false` switches this off on the server. The front page and the privacy page are static and still mention it, so change `frontend/src/components/landing`, `FRONT_STEPS` in `frontend/src/components/guide/guideContent.js` and `frontend/public/privacy/index.html` too.
- What visitors ask isn't logged. The nightly scan leaves out every uploaded file, with or without an account.
- Neon keeps a history for restoring the database, so deleted rows can be brought back by the owner until that window has passed.

## Speed

The reranker reads the 20 best passages again and puts them in a better order. That takes about 3 seconds of CPU time per question, so about half a minute on a tenth of a CPU. That is why the free server runs without it and gives the language model 15 passages instead of 5. The quality page shows the scores for both. With one full CPU or more, set `RERANK_ENABLED=true`.

Measured in a container with Render's free limits (0.1 CPU, 512 MB), without a language model:

| | |
|---|---|
| From start to the first response | 72 s |
| Search per question, once the model is loaded | 0.5 to 1.5 s |
| A question asked while the model still loads | 36 s |
| Memory in use | 148 MB, and up to about 240 MB while loading the demo |
| Saving a file of 3,000 passages, about 750 pages | 20 s |
| Saving a file of 20,000 passages, about 5,000 pages | 90 s, with up to 249 MB of memory. Other requests wait up to 8 s meanwhile |

The language model's own time comes on top.

A free Render server sleeps after 15 minutes without visitors. This one calls its own health check every 10 minutes to stay awake. That uses up most of the free hours of one month for one service, so don't run a second free service in the same workspace.

## Go back to version 1

The last version before this one is tagged `v1`. In Render, open **Events** and choose **Rollback** on the last v1 deploy; in Netlify, open **Deploys** and choose **Publish deploy** on it. Version 1 needs its Pinecone variables.

If you have moved the server to another region since then, resume the old Render service first and roll back there. The new service never ran version 1, and the v1 page has the old address built in.
