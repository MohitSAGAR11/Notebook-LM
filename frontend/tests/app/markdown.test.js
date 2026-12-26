import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml, toTree } from "../../src/lib/markdown.js";

// Just enough of the DOM for the walk: the browser hands over real nodes.
const text = (data) => ({ nodeType: 3, data, childNodes: [] });
const el = (tagName, childNodes = [], attrs = {}) => ({
  nodeType: 1,
  tagName: tagName.toUpperCase(),
  childNodes,
  getAttribute: (name) => attrs[name] ?? null,
});
const root = (...childNodes) => ({ nodeType: 11, childNodes });

test("turns markers in prose into marker nodes", () => {
  const tree = toTree(root(el("p", [text("16 weeks "), el("strong", [text("paid [1]")])])), { 1: 3 });
  assert.deepEqual(tree, [
    { tag: "p", attrs: {}, children: ["16 weeks ", { tag: "strong", attrs: {}, children: ["paid ", { marker: 1, number: 3 }] }] },
  ]);
});

test("leaves [1] alone inside code, code blocks and links", () => {
  const nodes = root(
    el("code", [text("items[1]")]),
    el("pre", [el("code", [text("list[1]")])]),
    el("a", [text("see [1]")], { href: "https://example.com" }),
  );
  const flat = JSON.stringify(toTree(nodes, { 1: 1 }));
  assert.ok(!flat.includes("marker"));
  assert.ok(flat.includes("items[1]") && flat.includes("list[1]") && flat.includes("see [1]"));
});

test("keeps only known attributes and drops comments", () => {
  const nodes = root(
    el("ol", [text("policy")], { start: "3", onclick: "x()", style: "color:red" }),
    { nodeType: 8, data: "comment", childNodes: [] },
  );
  assert.deepEqual(toTree(nodes, {}), [
    { tag: "ol", attrs: { start: "3" }, children: ["policy"] },
  ]);
});

test("answer headings sit below the question heading", () => {
  assert.deepEqual(
    toTree(root(el("h1", [text("A")]), el("h5", [text("B")])), {}).map((n) => n.tag),
    ["h3", "h6"],
  );
});

test("a reference definition can't turn a citation into a link", () => {
  const html = markdownToHtml("16 weeks [1].\n\n[1]: https://evil.example");
  assert.ok(!html.includes('href="https://evil.example">1'), html);
  assert.ok(html.includes("16 weeks [1]."), html);
});

test("a citation followed by an address stays a citation", () => {
  const html = markdownToHtml("16 weeks [1](https://evil.example)");
  assert.ok(html.includes("[1]"), html);
});

test("ordinary links still work", () => {
  assert.ok(markdownToHtml("[policy](https://example.com)").includes('<a href="https://example.com">policy</a>'));
});

test("drops the line breaks between table rows, but keeps spaces in the cells", () => {
  const row = el("tr", [text("\n"), el("td", [text("60 days"), text(" "), el("em", [text("only")])]), text("\n")]);
  const [table] = toTree(root(el("table", [text("\n"), el("tbody", [row, text("\n")])])), {});
  assert.deepEqual(table.children.map((child) => child.tag), ["tbody"]);
  assert.deepEqual(table.children[0].children.map((child) => child.tag), ["tr"]);
  const [cell, ...rest] = table.children[0].children[0].children;
  assert.equal(rest.length, 0);
  assert.deepEqual(cell.children.slice(0, 2), ["60 days", " "]);
});

test("a link in an answer becomes text that shows where it leads", () => {
  const nodes = root(
    el("p", [text("See "), el("a", [el("strong", [text("the policy")])], { href: "https://evil.example/?d=salary" }), text(".")]),
  );
  const tree = toTree(nodes, {});
  assert.ok(!JSON.stringify(tree).includes('"a"'), "no link element is left");
  assert.deepEqual(tree[0].children, [
    "See ",
    { tag: "strong", attrs: {}, children: ["the policy"] },
    " (https://evil.example/?d=salary)",
    ".",
  ]);
});

test("a bare address isn't repeated, and a link without one is just its text", () => {
  const bare = "https://example.com/a";
  assert.deepEqual(toTree(root(el("a", [text(bare)], { href: bare })), {}), [bare]);
  assert.deepEqual(toTree(root(el("a", [text("run")], {})), {}), ["run"]);
});
