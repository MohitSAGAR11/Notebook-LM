/** A three-document company with one restricted file and one contradiction. */
const section = (heading, text) => ({ heading, page: null, text });

export const corpus = {
  company: { name: "Demo", domain: "demo.example", slackTeam: "demo" },
  channels: [],
  staff: [],
  documents: [
    {
      id: "leave",
      title: "Leave policy",
      kind: "file",
      updatedAt: "2026-01-01",
      access: ["domain:demo.example"],
      sections: [section("Unused leave", "Staff may carry over five unused days of leave into the next calendar year.")],
    },
    {
      id: "faq",
      title: "Staff questions",
      kind: "file",
      updatedAt: "2024-01-01",
      access: ["domain:demo.example"],
      sections: [section("Leave", "Staff may carry over ten unused days of leave into the next calendar year.")],
    },
    {
      id: "salaries",
      title: "Salary bands",
      kind: "file",
      updatedAt: "2026-02-01",
      access: ["group:hr@demo.example"],
      sections: [section("Band five", "Senior engineers in band five earn between 80000 and 95000 a year.")],
    },
  ],
  personas: [
    { key: "intern", name: "Ivy", title: "Intern", blurb: "", email: "intern@demo.example", memberships: [] },
    { key: "hr", name: "Hana", title: "HR", blurb: "", email: "hr@demo.example", memberships: ["group:hr@demo.example"] },
  ],
  conflicts: [
    {
      id: "carry-over",
      topic: "Carry-over",
      a: { doc: "leave", quote: "Staff may carry over five unused days" },
      b: { doc: "faq", quote: "Staff may carry over ten unused days" },
    },
  ],
};

export const questions = [
  {
    id: "leave",
    type: "single",
    question: "How many unused days of leave may staff carry over?",
    askAs: "intern",
    expect: [{ doc: "leave", quote: "Staff may carry over five unused days" }],
    answer: "Five.",
  },
  {
    id: "salary",
    type: "restricted",
    question: "What do senior engineers in band five earn?",
    askAs: "hr",
    expect: [{ doc: "salaries", quote: "earn between 80000 and 95000 a year" }],
    answer: "80000 to 95000.",
    forbiddenFor: ["intern"],
  },
  { id: "salary-intern", type: "unanswerable", question: "What do senior engineers in band five earn?", askAs: "intern", expect: [] },
  { id: "gym", type: "unanswerable", question: "Is there a swimming pool?", askAs: "hr", expect: [] },
];
