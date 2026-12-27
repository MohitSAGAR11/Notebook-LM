import { useCallback, useRef, useState } from "react";
import AccessCard from "../shell/AccessCard";
import Columns from "../shell/Columns";
import Composer from "./Composer";
import SourceList from "./SourceList";
import SourceViewer from "./SourceViewer";
import Transcript from "./Transcript";
import { announce } from "./announce.js";
import "./workspace.css";
import "./answer.css";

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

export default function Workspace({ user, documents, session, conversation, suggestions, upload, moveKey }) {
  const { turns, register, isAsking, ask, askAgain, stop, clear, markRead } = conversation;
  const [draft, setDraft] = useState("");
  const [clears, setClears] = useState(0);
  const inputRef = useRef(null);
  const { activeSource, setActiveSource, openSource, closeSource } = useSourceViewer(inputRef);

  const submit = () => {
    if (ask(draft)) setDraft("");
  };

  const startOver = () => {
    clear();
    setClears((n) => n + 1);
  };

  const source = register.find((s) => s.number === activeSource);
  const usedIn = source ? turns.filter((t) => Object.values(t.numbers ?? {}).includes(source.number)).length : 0;
  const card = (
    <AccessCard user={user} documents={documents}>
      <SourceList
        register={register}
        activeSource={activeSource}
        onOpenSource={openSource}
        onClear={turns.length > 0 ? startOver : null}
      />
    </AccessCard>
  );

  return (
    <>
      {/* Starting over is like opening the page anew, so focus goes to its heading. */}
      <Columns aside={card} moveKey={moveKey + clears} className="ask">
        <Transcript
          user={user}
          documents={documents}
          upload={upload}
          carried={session.carried}
          suggestions={suggestions.data?.suggestions ?? []}
          turns={turns}
          register={register}
          isAsking={isAsking}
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
