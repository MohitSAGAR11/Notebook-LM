// Landing copy. Every claim about how it works links to the file that does it.
// Measured numbers are left out on purpose: the Quality page shows them live.
// The one exception is the zero leaks, because CI fails on a single one.

export const REPO_URL = "https://github.com/MohitSAGAR11/Notebook-LM";
export const APP_HREF = "#/ask";

/** The first version, which answered questions about one uploaded file. */
export const V1_VIDEO_URL =
  "https://cdn.jsdelivr.net/gh/MohitSAGAR11/Notebook-LM@9e6674b0091c50fd2a4fff87b14d208d93cfae5e/docs/demo.mp4";

const FILES = `${REPO_URL}/blob/main`;
const SRC = `${FILES}/backend/src`;

export const STATS = [
  { value: "1", label: ["Model call per", "new question"] },
  { value: "0", label: ["Leaks in the", "last test"] },
  { value: "4", label: ["People you can", "ask as"] },
];

/** One question, and which files each demo person can open that speak to it. */
export const EXAMPLE = {
  intro:
    "No file at hand? Look around Brightpine Supply Co., a made-up company. Its people can open different documents, so the same question gets each of them a different answer.",
  question: "How do pay rises work here?",
  people: [
    {
      key: "intern",
      title: "Ask as the intern",
      body: "Can open the staff handbook. It says when pay is reviewed, but gives no figures.",
    },
    {
      key: "hr",
      title: "Ask as HR",
      body: "Can also open the salary bands, which say what rise to give for good work.",
    },
    {
      key: "finance",
      title: "Ask as finance",
      body: "Can open the budget instead, which says how much is set aside in total.",
    },
    {
      key: "ceo",
      title: "Ask as the CEO",
      body: "Can open all three, so the answer can use the guidance and the total.",
    },
  ],
};

export const PROOF = {
  body: "Four demo people ask every test question. If one of them is shown a passage, title, citation or conflict from a document they can't open, the build fails.",
  links: [
    { label: "See the latest leak rate", href: "#/quality?as=intern" },
    { label: "See the check that runs", href: `${FILES}/.github/workflows/ci.yml`, isExternal: true },
  ],
};

export const FEATURES = [
  {
    title: "Spots documents that disagree",
    body: "Two policies, two answers. A nightly scan puts both passages side by side with their dates, and shows them only to people who can open both. Some findings are false alarms, so a person decides.",
    href: "#/conflicts?as=hr",
    icon: "compare",
  },
  {
    title: "Drafts a reply, then waits",
    body: "It writes a Slack reply from your policy. You edit it, and only the text you approve can go out. It is blocked if someone in the channel can't open a document it is based on.",
    href: "#/actions?as=hr",
    icon: "reply",
  },
  {
    title: "Publishes its own marks",
    body: "Leaks, search quality and correct refusals for each version. What hasn't been measured says so.",
    href: "#/quality?as=intern",
    icon: "chart",
  },
  {
    title: "Lists what nobody wrote down",
    body: "Questions that got no answer are grouped and counted, so you know which document to write next.",
    href: "#/gaps?as=intern",
    icon: "gap",
  },
];

export const PIPELINE = [
  {
    title: "Sync files and threads",
    body: "It reads one Google Drive folder and the Slack channels its app was invited to. Each Slack thread becomes one document.",
    meta: ["sync.js", "Drive · Slack"],
    href: `${SRC}/connectors/sync.js`,
  },
  {
    title: "Cut them into passages",
    body: "Text is cut at headings, paragraphs and sentences. A passage repeats up to 150 characters of the one before it, so a fact on the edge stays whole.",
    meta: ["passages.js", "Up to 1,000 characters"],
    href: `${SRC}/shared/passages.js`,
  },
  {
    title: "Save who may open each one",
    body: "Permissions are saved in the same step as the text. If they can't be read, the document is hidden from everyone who isn't an admin.",
    meta: ["ingestDocument.js", "Postgres"],
    href: `${SRC}/ingest/ingestDocument.js`,
  },
  {
    title: "Search only what you may open",
    body: "Search goes through one function that refuses to run without knowing who is asking, and every other read uses the same permission check. It looks for the meaning and the exact words, then merges both lists.",
    meta: ["searchChunks.js", "pgvector + full text"],
    href: `${SRC}/search/searchChunks.js`,
  },
  {
    title: "Put the best first",
    body: "A small model reads each candidate next to your question and puts the best passages first. It runs on the server, so nothing is sent out for this. A server too small for it, like the free one behind this demo, gives the language model more passages instead.",
    meta: ["reranker.js", "ms-marco-MiniLM-L-6-v2"],
    href: `${SRC}/search/reranker.js`,
  },
  {
    title: "Answer with numbered sources",
    body: "One call to a language model writes the answer from those passages. Every citation is checked against what was sent. If they don't cover your question, it says so.",
    meta: ["answerQuestion.js", "One call, two for follow-ups"],
    href: `${SRC}/answer/answerQuestion.js`,
  },
];

export const STACK_NOTE =
  "Small open models do the embedding and ranking, on the server or, for your own long files, in your browser. Only the final answer uses a hosted language model.";

export const FAQ = [
  {
    q: "Can I use my own files?",
    a: "Yes, without an account. Add up to three PDF, Markdown or text files of up to 2 GB, about 750 pages together, and ask about them. They are deleted after a day, or as soon as you click “Delete and leave”. With a Google account there is room for 25 files and about 10,000 pages, and they stay until you delete them.",
    meta: ["Your files", "No account"],
  },
  {
    q: "Who can see my file?",
    a: "Only your browser tab can open it. The file itself never leaves your device: your browser reads it, and only its text is sent and stored. To write an answer, your question and the matching passages are sent to Groq, which runs the language model. Groq says it doesn't keep requests by default, but may log some for up to 30 days to look into faults or abuse. Don't add anything secret.",
    meta: ["Your files", "Privacy"],
  },
  {
    q: "Is this a real company?",
    a: "No. The demo runs on Brightpine Supply Co., an invented outdoor wholesaler. Its files, people and channels are made up, its Slack is simulated, and nothing is ever sent to Slack.",
    meta: ["Demo", "Invented data"],
  },
  {
    q: "Can I connect a whole Drive or Slack?",
    a: "Not in this public demo. The code for both is in the repository, but each needs an account only you can create: a Google service account, and an app in your own Slack workspace. Run your own copy to use them.",
    meta: ["Google Drive", "Slack"],
  },
  {
    q: "What if someone loses access?",
    a: "Permissions are looked up for every question and never stored in the login, so a removed permission counts from the next question. A change made in Google Drive arrives with the next sync.",
    meta: ["Permissions", "Revoking"],
  },
  {
    q: "Does it make things up?",
    a: "It is told to use only the passages it found, and an answer that cites none of them isn't shown. A language model can still misread a passage, so every source opens in one click.",
    meta: ["Grounding", "Answers"],
  },
  {
    q: "Why is the first answer slow?",
    a: "The server runs on a free plan. After a quiet spell it needs up to a minute to wake up.",
    meta: ["Speed", "Hosting"],
  },
];
