// How to use the site, for the front page and the guide. Button names in quotes
// match the interface, so change both together.

const ASK_BODY = "An answer usually takes a few seconds, or up to half a minute when the free language model is busy.";

const OPEN_APP = {
  title: "Open the app",
  body: "Click “Open the app”, then “Use my own file”. You don't need an account.",
};
const ADD = {
  title: "Add a file",
  body: "Drop a PDF, Markdown or text file into the box, or click it to choose one. Only you can open it.",
};
const CHOOSE_PERSON = {
  title: "Choose who to be",
  body: "Pick one of four invented people. Each of them can open different documents.",
};
const ADD_AS_GUEST = {
  title: "Add a file",
  body: "Drop a PDF, Markdown or text file into the box on the Ask page or in the library. Only you can open it, and it is deleted after a day.",
};
const ADD_TO_ACCOUNT = {
  title: "Add a file",
  body: "Open the library and click “Upload a file”. Only you can open what you add, and it stays until you delete it.",
};
const ASK = { title: "Ask a question", body: `Type it in plain words and press Enter. ${ASK_BODY}` };
const ASK_IN_DEMO = {
  title: "Ask a question",
  body: `Click a suggested question, or type your own and press Enter. ${ASK_BODY}`,
};
const CHECK = {
  title: "Check where the answer comes from",
  body: "The numbers in an answer are its sources. Click one to read the exact passage.",
};
const SWITCH = {
  title: "Switch person and ask again",
  body: "In the made-up company, click “View as” at the top and choose somebody else, then click “Ask again”. The answer can change, because they can open other documents.",
};
const LOOK_AROUND = {
  title: "Look around",
  body: "The icons at the top open the other pages, such as the library with every document you can open.",
};
const LEAVE = {
  title: "Leave when you're done",
  body: "Click “Delete and leave” at the top to delete your files right away.",
};

/** For someone who hasn't chosen yet. */
export const FRONT_STEPS = [OPEN_APP, ADD, ASK, CHECK];

const STEPS = {
  demo: [CHOOSE_PERSON, ASK_IN_DEMO, CHECK, SWITCH, LOOK_AROUND],
  guest: [ADD_AS_GUEST, ASK, CHECK, LEAVE],
  account: [ADD_TO_ACCOUNT, ASK, CHECK, LOOK_AROUND],
};

const PAGES = [
  {
    title: "Ask",
    body: "Ask in plain words. Follow-up questions work too, until you start a new conversation.",
    href: "#/ask",
    icon: "ask",
    isForGuests: true,
  },
  {
    title: "Library",
    body: "Every document you can open, and who else can see it. Click one to read it.",
    href: "#/library",
    icon: "library",
    isForGuests: true,
  },
  {
    title: "Conflicts",
    body: "Documents that disagree, side by side. Some findings are false alarms, so read both.",
    href: "#/conflicts",
    icon: "conflicts",
  },
  {
    title: "Actions",
    body: "Pick a question from Slack and get a draft reply. You can edit it, and nothing is posted until you approve it.",
    href: "#/actions",
    icon: "actions",
  },
  {
    title: "Quality",
    body: "How well it finds and answers, measured on a fixed set of questions.",
    href: "#/quality",
    icon: "quality",
  },
  {
    title: "Gaps",
    body: "Questions that got no answer, so you know which document is missing.",
    href: "#/gaps",
    icon: "gaps",
  },
  {
    title: "Sources",
    body: "Connect Google Drive and Slack, and update them.",
    href: "#/sources",
    icon: "sources",
    isAdminOnly: true,
  },
];

const NO_ANSWER = {
  title: "It says it can't answer",
  body: "It only uses documents you can open, and none of them covers your question. Try other words.",
};
const ONLY_PASSAGES = {
  title: "You only get passages",
  body: "The language model was busy, or today's free answers are used up. The closest passages are still there to read. Try again later.",
};
const SLOW_START = {
  title: "The first page is slow",
  body: "After a quiet spell the server needs up to a minute to wake up.",
};
const NO_UPLOAD = {
  title: "You can't upload a file",
  body: "Demo people can read, but not upload. Open the library and follow the link to try your own file.",
};
const FILE_REFUSED = {
  title: "Your file isn't accepted",
  body: "PDF, Markdown and text files up to 2 GB work. A scanned PDF has no text to read, so run text recognition (OCR) on it first.",
};
const LONG_FILE = {
  title: "A long file takes a while",
  body: "Your own browser prepares it, which takes some minutes for a book. Keep the tab open until it says that the file is ready. A computer is faster than a phone.",
};
const GUEST_ROOM = {
  title: "There's no more room",
  body: "Without an account you can keep three files, about 750 pages together. Delete one in the library to add another.",
};
const ACCOUNT_ROOM = {
  title: "There's no more room",
  body: "You can keep 25 files and about 10,000 pages together. Delete a file in the library to add another.",
};
const FILES_GONE = {
  title: "Your files are gone",
  body: "Only the browser tab you added them in can open them. After you close it, start again and add the file once more.",
};

const SHARED_TIPS = [NO_ANSWER, ONLY_PASSAGES, SLOW_START];
const TIPS = {
  demo: [...SHARED_TIPS, NO_UPLOAD],
  guest: [FILE_REFUSED, LONG_FILE, GUEST_ROOM, FILES_GONE, ...SHARED_TIPS],
  account: [FILE_REFUSED, LONG_FILE, ACCOUNT_ROOM, ...SHARED_TIPS],
};

const kindOf = (user) => (user.isDemo ? "demo" : user.isGuest ? "guest" : "account");

export const stepsFor = (user) => STEPS[kindOf(user)];
export const tipsFor = (user) => TIPS[kindOf(user)];
export const pagesFor = (user) => PAGES.filter((page) => (user.isGuest ? page.isForGuests : !page.isAdminOnly || user.isAdmin));
