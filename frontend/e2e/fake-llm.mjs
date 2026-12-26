// A stand-in for the language model, for tests only: answers with the sentence
// that shares the most words with the question, and cites its passage. The
// server, database, search models and permissions in these tests are all real.
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_LLM_PORT ?? 3910);
const NO_ANSWER = "NO_ANSWER_IN_PASSAGES";
const PASSAGE = /=== PASSAGE (\d+) (\w+) ===\n([\s\S]*?)\n\n([\s\S]*?)\n=== END PASSAGE \1 \2 ===/g;

const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);

function answer(prompt) {
  const wanted = words(prompt.slice(prompt.lastIndexOf("Question:") + 9));
  const sentences = [...prompt.matchAll(PASSAGE)].flatMap(([, number, , , text]) =>
    text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => ({ number, sentence: sentence.trim() })),
  );
  const [best] = sentences
    .map((s) => ({ ...s, hits: [...words(s.sentence)].filter((w) => wanted.has(w)).length }))
    .sort((a, b) => b.hits - a.hits);
  return best?.hits > 0 ? `${best.sentence.replace(/^[#*\-\s]+/, "")} [${best.number}]` : NO_ANSWER;
}

createServer((req, res) => {
  if (req.method === "GET") return res.end("ok");
  let body = "";
  req.on("data", (part) => (body += part));
  req.on("end", () => {
    const { messages, model } = JSON.parse(body);
    const content = answer(messages.at(-1).content);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ model, choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] }));
  });
}).listen(PORT, "127.0.0.1");
