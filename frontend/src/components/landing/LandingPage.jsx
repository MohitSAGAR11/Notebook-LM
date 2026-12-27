import { FRONT_STEPS } from "../guide/guideContent.js";
import Steps from "../guide/Steps";
import { askAsHref, PRIVACY_HREF } from "../shell/routes.js";
import Reveal from "../ui/Reveal";
import { ArrowRight, ChartIcon, CompareIcon, GapIcon, NotebookIcon, ReplyIcon } from "../ui/Icons";
import DocArt from "./DocArt";
import Heading from "./Heading";
import IdCard from "./IdCard";
import Row from "./Row";
import SiteNav from "./SiteNav";
import { APP_HREF, EXAMPLE, FAQ, FEATURES, PIPELINE, PROOF, REPO_URL, STACK_NOTE, STATS, V1_VIDEO_URL } from "./content";
import { STACK } from "./stackLogos";
import "./landing.css";

const FEATURE_ICONS = { compare: CompareIcon, reply: ReplyIcon, chart: ChartIcon, gap: GapIcon };
const STAGGER_MS = 70;

/** Decoration only: lines behind the text of a coloured panel. */
function Lines({ box, paths }) {
  return (
    <svg className="tile__lines" viewBox={box} preserveAspectRatio="none" aria-hidden="true">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

const WAVES = {
  box: "0 0 300 240",
  paths: ["M-20 170c60-40 120 30 170-10s40-120 90-130 70 40 90 20", "M-20 215c80-30 140 20 210-20s70-70 130-60"],
};
const ZIGZAG = { box: "0 0 366 240", paths: ["M-10 40 40 120 90 10l40 150 60-140 40 160 60-150 50 120 40-100"] };

/** What to do comes first and fits on the first screen, on a phone too. */
function Hero({ onLaunch }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <Heading as="h1" id="hero-title" size="xl" top="Ask your" dim="files" />
      <p className="lede">
        Add a PDF, Markdown or text file and ask about it in plain words. Every answer shows the passage it came from.
      </p>
      <div className="hero__go">
        <a className="btn btn--orange btn--large" href={APP_HREF} onClick={onLaunch}>
          Open the app <ArrowRight size={18} />
        </a>
        <a className="btn btn--plate btn--large" href={askAsHref("intern")}>
          Try the demo
        </a>
      </div>
      <p className="hero__note">No sign-up needed. Without an account, your files are deleted after a day.</p>
      <div className="hero__art">
        <DocArt />
      </div>
    </section>
  );
}

function HowTo({ onLaunch }) {
  return (
    <section className="block" id="how-to" aria-labelledby="how-to-title">
      <Heading id="how-to-title" top="How to" dim="use it" />
      <Steps steps={FRONT_STEPS} />
      <Reveal className="start">
        <a className="btn btn--orange btn--large" href={APP_HREF} onClick={onLaunch}>
          Open the app <ArrowRight size={18} />
        </a>
      </Reveal>
    </section>
  );
}

function Demo() {
  return (
    <section className="block" id="demo" aria-labelledby="demo-title">
      <Heading id="demo-title" top="Try the" dim="demo" />
      <Reveal as="p" className="block__intro">
        {EXAMPLE.intro}
      </Reveal>
      <Reveal className="tile tile--lime example" delay={60}>
        <Lines {...ZIGZAG} />
        <p className="example__label">Ask this as each of them</p>
        <p className="example__q">“{EXAMPLE.question}”</p>
      </Reveal>
      <ul className="list">
        {EXAMPLE.people.map((p, i) => (
          <Row key={p.key} href={askAsHref(p.key)} title={p.title} body={p.body} delay={i * STAGGER_MS} />
        ))}
      </ul>
    </section>
  );
}

function Stats() {
  return (
    <Reveal as="dl" className="stats" delay={60}>
      {STATS.map((s) => (
        <div key={s.label[0]} className="stat">
          <dt className="stat__label">{s.label.join(" ")}</dt>
          <dd className="stat__value">{s.value}</dd>
        </div>
      ))}
    </Reveal>
  );
}

function Proof() {
  return (
    <section className="block" id="proof" aria-labelledby="proof-title">
      <Heading id="proof-title" top="Every commit" dim="is checked" />
      <Stats />
      <Reveal className="proof" delay={60}>
        <p>{PROOF.body}</p>
        <div className="proof__links">
          {PROOF.links.map((l) => (
            <a key={l.href} className="btn btn--plate" href={l.href} {...(l.isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              {l.label}
              {l.isExternal && <span className="visually-hidden"> (new tab)</span>}
            </a>
          ))}
        </div>
      </Reveal>
    </section>
  );
}

function Features() {
  return (
    <section className="block" id="more" aria-labelledby="more-title">
      <Heading id="more-title" top="More than" dim="answers" />
      <ul className="list">
        {FEATURES.map((f, i) => (
          <Row key={f.title} href={f.href} icon={FEATURE_ICONS[f.icon]} title={f.title} body={f.body} delay={i * STAGGER_MS} />
        ))}
      </ul>
    </section>
  );
}

function Pipeline() {
  return (
    <section className="block" id="pipeline" aria-labelledby="pipeline-title">
      <Heading id="pipeline-title" top="Six steps" dim="to an answer" />
      <ol className="list">
        {PIPELINE.map((step, i) => (
          <Row key={step.title} {...step} isExternal step={String(i + 1).padStart(2, "0")} delay={(i % 3) * STAGGER_MS} />
        ))}
      </ol>
    </section>
  );
}

function Stack() {
  return (
    <section className="block" id="stack" aria-labelledby="stack-title">
      <Heading id="stack-title" top="Built" dim="with" />
      <ul className="stack">
        {STACK.map((tool, i) => (
          <Reveal as="li" key={tool.name} className="tool" delay={(i % 2) * STAGGER_MS}>
            <span className="tool__logo" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="30" height="30" fill={tool.hex}>
                <path d={tool.path} />
              </svg>
            </span>
            <span>
              <span className="tool__name">{tool.name}</span> <span className="tool__role">{tool.role}</span>
            </span>
          </Reveal>
        ))}
      </ul>
      <Reveal as="p" className="stack__note">
        {STACK_NOTE}
      </Reveal>
    </section>
  );
}

function Faq() {
  return (
    <section className="block" id="faq" aria-labelledby="faq-title">
      <Heading id="faq-title" top="Fair" dim="questions" />
      <ul className="list">
        {FAQ.map((item, i) => (
          <Reveal as="li" key={item.q} delay={i * STAGGER_MS}>
            <article className="row row--hover">
              <h3 className="row__title">{item.q}</h3>
              <p className="row__body">{item.a}</p>
              <p className="row__meta">
                <span>{item.meta[0]}</span>
                <span>{item.meta[1]}</span>
              </p>
            </article>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}

function Start({ onLaunch }) {
  return (
    <section className="block" id="start" aria-labelledby="start-title">
      <Heading id="start-title" top="Start" dim="asking" />
      <Reveal as="a" className="tile tile--orange" href={APP_HREF} onClick={onLaunch}>
        <Lines {...WAVES} />
        <NotebookIcon size={30} />
        <span className="tile__label">Open the app</span>
        <span className="tile__go" aria-hidden="true">
          <ArrowRight size={16} />
        </span>
      </Reveal>
    </section>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <p>
        Built by <span className="accent">Mohit Sagar</span> |{" "}
        <a className="accent" href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Source on GitHub<span className="visually-hidden"> (new tab)</span>
        </a>{" "}
        | <a href={PRIVACY_HREF}>Privacy</a>
      </p>
      <p>
        <a href={V1_VIDEO_URL} target="_blank" rel="noopener noreferrer">
          Video of the first version, which read one uploaded file<span className="visually-hidden"> (new tab)</span>
        </a>
      </p>
    </footer>
  );
}

/** For people who want to use it first, then for people who want to know how it was built. */
export default function LandingPage({ onLaunch }) {
  return (
    <div className="landing" id="top">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteNav onLaunch={onLaunch} />
      <div className="frame">
        <div className="frame__left">
          <Reveal>
            <IdCard />
          </Reveal>
        </div>
        <main id="main" className="frame__right" tabIndex={-1}>
          <Hero onLaunch={onLaunch} />
          <HowTo onLaunch={onLaunch} />
          <Demo />
          <Faq />
          <Features />
          <Proof />
          <Pipeline />
          <Stack />
          <Start onLaunch={onLaunch} />
          <Footer />
        </main>
      </div>
    </div>
  );
}
