// How to use the site, for the front page and the guide. Button names in quotes
// match the interface, so change both together.

/** In order. Demo-only steps are about people you can switch between. */
export const STEPS = [
  {
    title: "Choose who to be",
    body: "Open the app and pick one of four invented people. You don't need an account. Each of them can open different documents.",
    isDemoOnly: true,
  },
  {
    title: "Ask a question",
    body: "Click a suggested question, or type your own and press Enter. An answer usually takes a few seconds, or up to half a minute when the free language model is busy.",
  },
  {
    title: "Check where the answer comes from",
    body: "The numbers in an answer are its sources. Click one to read the exact passage.",
  },
  {
    title: "Switch person and ask again",
    body: "Click “View as” at the top and choose somebody else, then click “Ask again”. The answer can change, because they can open other documents.",
    isDemoOnly: true,
  },
  {
    title: "Look around",
    body: "The icons at the top open the other pages, such as the library with every document you can open.",
  },
];

const PAGES = [
  {
    title: "Ask",
    body: "Ask in plain words. Follow-up questions work too, until you start a new conversation.",
    href: "#/ask",
    icon: "ask",
  },
  {
    title: "Library",
    body: "Every document you can open, and who else can see it. Click one to read it.",
    href: "#/library",
    icon: "library",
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

const TIPS = [
  {
    title: "It says it can't answer",
    body: "It only uses documents you can open, and none of them covers your question. Try other words.",
  },
  {
    title: "You only get passages",
    body: "The language model was busy, or today's free answers are used up. The closest passages are still there to read. Try again later.",
  },
  {
    title: "The first page is slow",
    body: "After a quiet spell the server needs up to a minute to wake up.",
  },
  {
    title: "You can't upload a file",
    body: "Demo people can read, but not upload. That needs a sign-in with your own account.",
    isDemoOnly: true,
  },
];

const forPerson = (user) => (item) => !item.isDemoOnly || user.isDemo;

export const stepsFor = (user) => STEPS.filter(forPerson(user));
export const tipsFor = (user) => TIPS.filter(forPerson(user));
export const pagesFor = (user) => PAGES.filter((page) => !page.isAdminOnly || user.isAdmin);
