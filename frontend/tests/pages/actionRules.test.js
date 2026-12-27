import assert from "node:assert/strict";
import test from "node:test";
import {
  approveConsequence,
  approveLabel,
  audienceLine,
  blockedReason,
  canApprove,
  isGone,
  isOpen,
  isUncertain,
  outcomeLine,
  statusOf,
  upsertAction,
} from "../../src/components/pages/actions/actionRules.js";

const action = (over = {}) => ({
  id: "a1",
  status: "proposed",
  isSimulated: false,
  channelName: "people-help",
  draft: "Hello",
  audience: { ok: true, blockedDocuments: [], unknownMembers: 0 },
  ...over,
});

test("only an open, unblocked draft with text can be approved", () => {
  assert.equal(canApprove(action(), "Hello"), true);
  assert.equal(canApprove(action(), "  \n "), false);
  assert.equal(canApprove(action({ audience: { ok: false } }), "Hello"), false);
  for (const status of ["blocked", "sending", "sent", "rejected", "failed"]) {
    assert.equal(canApprove(action({ status }), "Hello"), false, status);
  }
});

test("only proposed and blocked actions stay open", () => {
  const open = ["proposed", "blocked", "sending", "sent", "rejected", "failed"].filter((status) => isOpen({ status }));
  assert.deepEqual(open, ["proposed", "blocked"]);
});

test("the approve button names the channel and never claims a simulated post is sent", () => {
  assert.equal(approveLabel(action()), "Post this reply in #people-help");
  assert.match(approveConsequence(action()), /posts the text above, exactly as written.*#people-help/);
  const demo = action({ isSimulated: true });
  assert.match(approveLabel(demo), /demo, not sent/);
  assert.match(approveConsequence(demo), /nothing is sent to Slack/);
  assert.doesNotMatch(approveConsequence(demo), /This posts/);
});

test("a simulated reply is never reported as sent", () => {
  const sent = action({ status: "sent", isSimulated: true });
  assert.match(statusOf(sent).label, /not sent/);
  assert.match(outcomeLine(sent), /nothing is sent to Slack/);
  assert.equal(statusOf(action({ status: "sent" })).label, "Sent");
});

test("a blocked reply names every document that would leak", () => {
  const blocked = action({ status: "blocked", audience: { ok: false, blockedDocuments: ["Pay bands", "Bonus plan"] } });
  assert.match(blockedReason(blocked), /“Pay bands” and “Bonus plan”/);
  assert.match(blockedReason(blocked), /based on/, "the check covers more than what the text cites");
  assert.equal(blockedReason(action()), null);
});

test("a channel others can read is explained by them, not by a member who can't open a document", () => {
  const audience = { ok: false, reason: "public_channel", blockedDocuments: ["Pay bands"], unknownMembers: 0 };
  const reason = blockedReason(action({ status: "blocked", audience }));
  assert.match(reason, /People outside #people-help can read it too/);
  assert.match(reason, /“Pay bands” isn't open to all of them/);
  assert.doesNotMatch(reason, /Someone in/);

  const several = blockedReason(action({ status: "blocked", audience: { ...audience, blockedDocuments: ["Pay bands", "Bonus plan"] } }));
  assert.match(several, /“Pay bands” and “Bonus plan” aren't open to all of them/);
  const untitled = blockedReason(action({ status: "blocked", audience: { ...audience, blockedDocuments: [] } }));
  assert.match(untitled, /People outside #people-help can read it too.*can't be posted/);

  const members = blockedReason(action({ status: "blocked", audience: { ...audience, reason: "members" } }));
  assert.match(members, /^Someone in #people-help can't open “Pay bands”/);
});

test("a blocked reply without details is still explained as blocked", () => {
  assert.match(blockedReason(action({ status: "blocked", audience: null })), /can't be posted/);
  const unknown = action({ status: "blocked", audience: { ok: false, blockedDocuments: [], unknownMembers: 2 } });
  assert.match(blockedReason(unknown), /2 people in #people-help .*can't be posted/);
});

test("a reply whose document has since gone isn't blamed on the people in the channel", () => {
  const gone = blockedReason(action({ status: "blocked", audience: { ok: false, reason: null, blockedDocuments: [], unknownMembers: 0 } }));
  assert.match(gone, /changed or was removed/);
  assert.match(gone, /can't be posted/);
  assert.doesNotMatch(gone, /Someone|People outside/);
});

test("the audience line doesn't promise more than was checked", () => {
  assert.match(audienceLine(action()), /^Everyone who can read #people-help can open/);
  assert.match(audienceLine(action({ audience: null })), /couldn't check/);
});

test("a draft whose audience couldn't be checked can still be tried, because approving checks again", () => {
  assert.equal(blockedReason(action({ audience: null })), null);
  assert.equal(canApprove(action({ audience: null }), "Hello"), true);
});

test("a failed reply never claims it wasn't posted, because it may have been", () => {
  const error = "Slack didn't confirm this reply, so it may have been posted. Check the thread in Slack before you write another one.";
  const failed = action({ status: "failed", error });
  assert.equal(statusOf(failed).label, "Failed");
  assert.equal(outcomeLine(failed), error);
  assert.doesNotMatch(outcomeLine(action({ status: "failed", error: null })), /not (posted|sent)|nothing/i);
});

test("only a draft that was decided or removed elsewhere is closed after an error", () => {
  assert.equal(isGone({ status: 409, code: "already_decided" }), true);
  assert.equal(isGone({ status: 404 }), true);
  assert.equal(isGone({ status: 409, code: "audience_unchecked" }), false);
  assert.equal(isGone({ status: 400 }), false);
});

test("lost connections and server errors are uncertain, refusals are not", () => {
  assert.equal(isUncertain({ status: 0 }), true);
  assert.equal(isUncertain({ status: 502 }), true);
  assert.equal(isUncertain({ status: 409 }), false);
  assert.equal(isUncertain({ status: 403 }), false);
});

test("upsertAction replaces in place, adds new ones first and leaves the input alone", () => {
  const before = Object.freeze([action(), action({ id: "a2" })]);
  const replaced = upsertAction(before, action({ id: "a2", status: "sent" }));
  assert.deepEqual(replaced.map((a) => [a.id, a.status]), [["a1", "proposed"], ["a2", "sent"]]);
  assert.deepEqual(upsertAction(before, action({ id: "a3" })).map((a) => a.id), ["a3", "a1", "a2"]);
});
