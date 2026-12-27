import { getConfig, getPersonas } from "../../lib/api.js";
import { GUEST } from "../../lib/session.js";
import { Failed, Loading, ResourceView } from "../pages/shared/States.jsx";
import { useResource } from "../pages/shared/useResource.js";
import { ArrowRight, QuoteIcon, UploadIcon } from "../ui/Icons";
import Columns from "./Columns";
import GoogleButton from "./GoogleButton";

const loadEntry = async () => {
  const config = await getConfig();
  const { personas } = config.demoMode ? await getPersonas() : { personas: [] };
  return { config, personas };
};

function Card() {
  return (
    <aside className="id-card access" aria-label="About this app">
      <div className="access__tile">
        <QuoteIcon size={30} />
        <span className="access__count">Answers with their sources</span>
      </div>
      <p className="id-card__name">Notebook-LLM</p>
      <p className="id-card__desc">It only answers from documents you are allowed to open.</p>
    </aside>
  );
}

function OwnFile({ guest, onEnter }) {
  return (
    <section className="entry__part" aria-labelledby="entry-own">
      <h2 id="entry-own" className="entry__title">
        Try it with your own file
      </h2>
      <p className="entry__note">
        No account needed. Only you can open your files, and they are deleted after {guest.hours} hours.
      </p>
      <button type="button" className="btn btn--orange entry__go" onClick={() => onEnter(GUEST)}>
        <UploadIcon size={16} /> Use my own file
      </button>
    </section>
  );
}

function Personas({ personas, onEnter }) {
  return (
    <section className="entry__part" aria-labelledby="entry-demo">
      <h2 id="entry-demo" className="entry__title">
        Look around as someone at Brightpine
      </h2>
      <p className="entry__note">Brightpine Supply Co. is made up. Each person can open different files.</p>
      <ul className="list">
        {personas.map((p) => (
          <li key={p.key}>
            <button type="button" className="row entry__person" onClick={() => onEnter(p.key)}>
              <span className="row__title">{p.name}</span>
              <span className="row__meta">{p.title}</span>
              <span className="row__body">{p.blurb}</span>
              <span className="row__arrow" aria-hidden="true">
                <ArrowRight size={18} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Choices({ config, personas, onEnter, onGoogle }) {
  const { googleClientId, guest } = config;
  if (personas.length === 0 && !googleClientId && !guest) {
    return (
      <Failed title="There's no way in yet">
        <p>This server has neither demo people nor Google sign-in turned on.</p>
      </Failed>
    );
  }
  return (
    <>
      {guest && <OwnFile guest={guest} onEnter={onEnter} />}
      {googleClientId && (
        <section className="entry__part" aria-labelledby="entry-google">
          <h2 id="entry-google" className="entry__title">
            Use your own account
          </h2>
          <p className="entry__note">Sign in to keep your files, and to see what your company shared with you.</p>
          <GoogleButton clientId={googleClientId} onSignIn={onGoogle} />
        </section>
      )}
      {personas.length > 0 && <Personas personas={personas} onEnter={onEnter} />}
    </>
  );
}

function Pick({ session, onEnter, onGoogle }) {
  const resource = useResource(loadEntry);
  return (
    <>
      {session.notice && <p className="pg-banner">{session.notice}</p>}
      {session.error && <Failed title="You're not signed in yet" error={{ message: session.error }} />}
      <ResourceView resource={resource} loading="Getting the sign-in options…" failedTitle="The sign-in options didn't load">
        {(data) => <Choices {...data} onEnter={onEnter} onGoogle={onGoogle} />}
      </ResourceView>
    </>
  );
}

/** The first thing on any app page without a session. */
export default function EntryScreen({ session, step, moveKey, onEnter, onGoogle, onRetry }) {
  return (
    <Columns aside={<Card />} moveKey={moveKey} className="entry">
      <h1 className="display display--l">
        <span>Who is</span> <span className="dim">asking?</span>
      </h1>
      {step === "choose" && <Pick session={session} onEnter={onEnter} onGoogle={onGoogle} />}
      {step === "retry" && (
        <Failed title="We couldn't check your session" error={{ message: session.error }} onRetry={onRetry} />
      )}
      {step !== "choose" && step !== "retry" && <Loading>Signing you in…</Loading>}
    </Columns>
  );
}
