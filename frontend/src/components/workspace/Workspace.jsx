import { useCallback, useRef, useState } from "react";
import { plural } from "../pages/shared/format.js";
import AccessCard from "../shell/AccessCard";
import Columns from "../shell/Columns";
import Composer from "./Composer";
import SourceList from "./SourceList";
import SourceViewer from "./SourceViewer";
import Transcript from "./Transcript";
import "./workspace.css";
import "./answer.css";

const MARKDOWN_SIGNS = /\[\d+\]|[*_`#>|]/g;

/** One sentence for screen readers when something changes. Failures announce themselves. */
function announce(turn) {
  if (!turn) return "";
  const passages = plural(Object.keys(turn.numbers ?? {}).length, "source");
  const disagree = turn.conflicts?.length ? " Two of the documents disagree." : "";
  const lines = {
    pending: "Looking through your documents.",
    answered: `Answer ready, with ${passages}.${disagree} ${turn.answer?.replace(MARKDOWN_SIGNS, "")}`,
    refused: "The documents you can open don't answer this.",
    passages: `No written answer. ${passages} found.`,
    stopped: "Stopped.",
  };
  return lines[turn.status] ?? "";
}

/** Which source is open, and where focus goes when it closes. */
function useSourceViewer(fallbackRef) {
  const [activeSource, setActiveSource] = useState(null);
  const openerRef = useRef(null);

  const openSource = useCallback((number, opener) => {
    openerRef.current = opener ?? null;
    setActiveSource(number);
  }, []);

  const closeSource = useCallback(() => {
    setActiveSource(null);
    const opener = openerRef.current;
    requestAnimationFrame(() => (opener?.isConnected ? opener : fallbackRef.current)?.focus());
  }, [fallbackRef]);

  return { activeSource, setActiveSource, openSource, closeSource };
}

export default function Workspace({ user, documents, session, conversation, suggestions, moveKey }) {
  const { turns, register, isAsking, ask, askAgain, stop, clear, markRead } = conversation;
  const [draft, setDraft] = useState("");
  const inputRef = useRef(null);
  const { activeSource, setActiveSource, openSource, closeSource } = useSourceViewer(inputRef);

  const submit = () => {
    if (ask(draft)) setDraft("");
  };

  const source = register.find((s) => s.number === activeSource);
  const usedIn = source ? turns.filter((t) => Object.values(t.numbers ?? {}).includes(source.number)).length : 0;
  const card = (
    <AccessCard user={user} documents={documents}>
      <SourceList
        register={register}
        activeSource={activeSource}
        onOpenSource={openSource}
        onClear={turns.length > 0 ? clear : null}
      />
    </AccessCard>
  );

  return (
    <>
      <Columns aside={card} moveKey={moveKey} className="ask">
        <Transcript
          user={user}
          documents={documents}
          carried={session.carried}
          suggestions={suggestions.data?.suggestions ?? []}
          turns={turns}
          register={register}
          activeSource={activeSource}
          onAsk={ask}
          onAskAgain={askAgain}
          onStop={stop}
          onRead={markRead}
          onOpenSource={openSource}
        />
        <div className="ask__compose">
          <Composer value={draft} onChange={setDraft} onSubmit={submit} isBusy={isAsking} inputRef={inputRef} />
        </div>
      </Columns>
      <p className="visually-hidden" role="status">
        {announce(turns.at(-1))}
      </p>
      {source && (
        <SourceViewer
          source={source}
          usedIn={usedIn}
          total={register.length}
          onClose={closeSource}
          onStep={(by) => setActiveSource(source.number + by)}
        />
      )}
    </>
  );
}
