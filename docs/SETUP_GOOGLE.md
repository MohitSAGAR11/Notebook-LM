# Set up Google sign-in and Google Drive

About 20 minutes. You need a Google account and a folder in Google Drive with a few test files. No billing account is needed.

You will create two separate things in one Google Cloud project:

- an **OAuth client ID**, so people can sign in with Google;
- a **service account**, a robot account that reads the one folder you share with it.

> **Use test files first.** Questions and the matching passages are sent to the language model you configure. Free tiers may use them for training: [Google's terms](https://ai.google.dev/gemini-api/terms) say that content sent to the unpaid Gemini API is used to improve its products, may be read by human reviewers, and must not be confidential. Don't connect private company files while you use a free tier.

## 1. Create the project

1. Open <https://console.cloud.google.com/projectcreate>.
2. Give it a name, for example `company-brain`, and click **Create**.
3. Check that this project is selected in the bar at the top. Every step below happens inside it.

## 2. Sign in with Google

1. Open <https://console.cloud.google.com/auth/branding> and click **Get started** if asked.
2. Enter an app name and your email address. For **Audience**, choose **External** (or **Internal** if you have Google Workspace and only colleagues will sign in). Don't choose **Personal**: then nobody but you can sign in, and it can't be changed later. Finish the form.
3. You don't need to add any scopes. Sign-in only uses the name and email address.
4. Open <https://console.cloud.google.com/auth/clients> and click **Create client**.
5. For **Application type**, choose **Web application**.
6. Under **Authorized JavaScript origins**, add each of these on its own line, with no slash at the end:
   - `http://localhost`
   - `http://localhost:5173`
   - `https://rag-notebook-lm.netlify.app` (your live site)
7. Leave **Authorized redirect URIs** empty and click **Create**.
8. Copy the **Client ID**. It ends in `.apps.googleusercontent.com`. This is `GOOGLE_CLIENT_ID`. It isn't a secret. You don't need the client secret.

A new origin can take a few minutes to start working.

The app can stay in testing. Because it only asks for a name and email address, [people don't have to be on the test user list](https://support.google.com/cloud/answer/15549945).

## 3. Turn on the Drive API

1. Open <https://console.cloud.google.com/apis/library/drive.googleapis.com>.
2. Check the project name at the top and click **Enable**.

## 4. Create the service account and its key

1. Open <https://console.cloud.google.com/iam-admin/serviceaccounts> and click **Create service account**.
2. Name it, for example `drive-reader`, then click **Create and continue**.
3. Skip the optional steps (roles, user access) and click **Done**. It needs no roles in Google Cloud.
4. Copy its email address, which looks like `drive-reader@company-brain.iam.gserviceaccount.com`.
5. Click that address, open the **Keys** tab, then **Add key** > **Create new key** > **JSON** > **Create**. A file is downloaded.

This file is a password. Don't commit it, email it or paste it into a chat. If it leaks, delete the key on the same page and create a new one.

**If creating a key is blocked:** organizations created since 3 May 2024 forbid service account keys by default. An organization policy administrator has to [allow it for this project](https://cloud.google.com/iam/docs/keys-create-delete#allow-creation). A personal Google account without an organization isn't affected.

## 5. Share the folder with the service account, as Editor

1. In Google Drive, create a folder with only test files in it.
2. Right-click it > **Share** > **Share**.
3. Paste the service account's email address and set its role to **Editor**.
4. Untick **Notify people** and click **Share**. If Google warns that the address is outside your organization, confirm.
5. In the same dialog, click the gear icon and leave **Editors can change permissions and share** on.

**Why Editor, when the app only reads?** Google shows who a file is shared with [only to accounts that can share it](https://developers.google.com/workspace/drive/api/reference/rest/v3/files), and a Viewer can't. The app has to know who may see each file. As a Viewer, every file would be visible to admins only.

The app asks Google for the read-only permission (`drive.readonly`), so it can't change or delete anything with the token it gets. The key itself belongs to an account that is an Editor, which is one more reason to keep it safe.

**In a shared drive:** the service account needs the **Contributor** role or higher. If you add it as a member of the drive, changes are noticed through the drive's own change log.

## 6. Set the environment variables

In `backend/.env` for local work, and in Render under **Environment** for the live server:

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | the client ID from step 2 |
| `ADMIN_EMAILS` | your Gmail or Google Workspace address (others are never made admin). Admins connect sources and see files whose permissions couldn't be read |
| `ENCRYPTION_KEY` | 32 or more random characters. Needed if you paste the key file into the app |
| `SESSION_SECRET` | another 32 or more random characters |
| `ALLOWED_ORIGINS` | the addresses of your frontend, comma separated |
| `COMPANY_DOMAINS` | optional. Only domains where you know who owns each address |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | optional. The whole key file on one line, if you'd rather not paste it into the app |
| `SYNC_INTERVAL_MINUTES` | `30` is a good value. `0` turns automatic syncing off |

Make a random value with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the key file on one line with:

```bash
node -e "console.log(JSON.stringify(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))))" path/to/key.json
```

**Two settings decide who gets in, so check them twice:**

- `ADMIN_EMAILS` works only for a Gmail address, or a Google Workspace account whose company Google confirms. A personal Google account that was opened with a company address (for example `you@company.com` without Workspace) signs in as an ordinary person.
- `COMPANY_DOMAINS` gives everyone with a verified address at that domain every file shared with the whole domain. Never put a public mail provider such as `gmail.com` in it.

Keep `ENCRYPTION_KEY` the same from then on. If it changes, saved keys can't be opened and each source has to be connected again.

## 7. Connect the folder

1. Restart the backend, open the app and sign in with the address in `ADMIN_EMAILS`.
2. Open **Sources**, give the folder a name and paste its link.
3. Paste the contents of the key file, unless you set `GOOGLE_SERVICE_ACCOUNT_JSON`.
4. Click **Connect**, then **Sync now**.

You can also sync from the terminal with `npm run sync` in `backend/`.

## 8. Check it by hand (5 minutes)

The automated tests run against a stand-in for Google Drive. These steps check the real one. You need a second Google account; use a private window for it. Click **Sync now** once after each change.

| Do this in Google Drive | Then ask again | Expected |
|---|---|---|
| Share a Google Doc with the second account as Viewer | as the second account | the answer cites the document |
| Edit a sentence in it | as the second account | the answer uses the new sentence |
| Remove the second account from the document | as the second account | no answer from it, and it isn't in the document list |
| Set the document to "Anyone with the link" | as the second account | still nothing: a link isn't the same as being shared with someone |
| Delete another file | as yourself | it is gone from the document list |
| Change nothing | look at **Sources** | "Nothing changed" |

If any of these is wrong, stop and find out why before you add real files.

## What gets synced

- Google Docs, PDF, `.txt` and `.md`, in the folder and all folders inside it. Files over 20 MB are skipped, and Google exports at most 10 MB of a Google Doc.
- Sheets, Slides, images and shortcuts are skipped. The target of a shortcut is only included if it is in the folder itself.
- A scanned PDF has no text, so it can't be searched until you run text recognition (OCR) on it.

## Who can see what

- People see a file here if it is shared with them, or with their whole domain or the public **and** set to be findable in search.
- **Google Groups:** the app can't see who is in a group. If a file is shared only with a group, its members won't find it here, only admins and people it is shared with by name will. Share it with people directly, or with the domain.
- Changes to sharing count from the next sync, so up to `SYNC_INTERVAL_MINUTES` later. Use **Sync now** when it can't wait.
- If a sync can't read the folder (the key was deleted, the folder was unshared, Google is down), its files are hidden from everyone but admins until a sync works again. Nothing has to be processed again.

## Limits and costs

Reading through the API is free within Google's [standard limits](https://developers.google.com/workspace/drive/api/guides/limits). A sync makes about one request per folder, plus one per file in a shared drive.

From 1 February 2027 Google requires "external AI agents" that read Workspace data to use its MCP servers or command-line tool, and says that [internal use may keep using the API](https://developers.google.com/workspace/guides/quota-usage-tiers). Running this for your own team looks like internal use. Read those terms before you offer it to other companies.

## If something goes wrong

| Message | What to do |
|---|---|
| Google Drive can't find that folder | Share it with the service account's address, as Editor (step 5) |
| The app can open this folder but can't see who it is shared with | Change Viewer to Editor, and let editors share (step 5) |
| The Google Drive API isn't turned on | Step 3, in the same project as the service account |
| Google didn't accept the service account key | The key was deleted, or this computer's clock is wrong. Set the clock, or create a new key |
| The saved Google key can't be read | `ENCRYPTION_KEY` changed. Put the old value back, or connect the folder again |
| "origin is not allowed" when signing in | The address in the browser must match step 2 exactly, including the port |
