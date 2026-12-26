import { useCallback, useState } from "react";
import { approveReply, getActions, proposeReply, rejectReply, saveDraft } from "../../../lib/pagesApi.js";
import { useResource } from "../shared/useResource.js";
import { useSubmit } from "../shared/useSubmit.js";
import { isGone, isOpen, isUncertain, outcomeLine, upsertAction } from "./actionRules.js";

const UNCERTAIN = "The connection broke while this was being approved. The list below is being refreshed. Check it before you try again.";

/** State for the Actions page: the list, the open draft and the one running request. */
export function useReplies() {
  const resource = useResource(getActions);
  const { busy, run, cancel } = useSubmit();
  const [currentId, setCurrentId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const { update, reload } = resource;
  const accept = useCallback(
    (action) => {
      update((data) => ({ ...data, actions: upsertAction(data.actions, action) }));
      setCurrentId(isOpen(action) ? action.id : null);
    },
    [update],
  );

  /** The draft stays open unless it no longer exists or was decided elsewhere. */
  const fail = (title, cause) => {
    setError({ title, cause });
    if (!isGone(cause)) return;
    setCurrentId(null);
    reload();
  };

  const submit = (name, title, task, onError) => {
    setError(null);
    setNotice(null);
    return run(name, task, onError ?? ((cause) => fail(title, cause)));
  };

  const draft = (thread) =>
    submit("draft", "No draft this time", async (signal) => {
      const { action } = await proposeReply(thread, signal);
      accept(action);
    });

  const decide = (name, title, send, onError) =>
    submit(
      name,
      title,
      async (signal) => {
        const { action } = await send(signal);
        accept(action);
        setNotice({ status: action.status, text: outcomeLine(action) });
      },
      onError,
    );

  const save = (action, text) =>
    decide("save", "The draft wasn't saved", (signal) => saveDraft(action.id, text, signal));

  const approve = (action, text) =>
    decide("approve", "This wasn't approved", (signal) => approveReply(action.id, text, signal), (cause) => {
      if (!isUncertain(cause)) {
        fail("This wasn't approved", cause);
        return;
      }
      // It may have been posted. Close the draft so nobody approves it twice by reflex.
      setError({ title: "We don't know if this was posted", cause: new Error(UNCERTAIN, { cause }) });
      setCurrentId(null);
      reload();
    });

  const reject = (action) =>
    decide("reject", "This wasn't rejected", (signal) => rejectReply(action.id, signal));

  const open = (id) => {
    setError(null);
    setNotice(null);
    setCurrentId(id);
  };

  const current = resource.data?.actions.find((a) => a.id === currentId && isOpen(a)) ?? null;
  return { resource, busy, cancel, current, notice, error, draft, save, approve, reject, open };
}
