import { APP_HREF } from "./content";

const LINKS = [
  { label: "How to use it", href: "#how-to" },
  { label: "Demo", href: "#demo" },
  { label: "Questions", href: "#faq" },
  { label: "How it works", href: "#pipeline" },
];

/** Stays at the top while you read, so the way into the app is never out of sight. */
export default function SiteNav({ onLaunch }) {
  return (
    <nav className="site-nav" aria-label="Main">
      <a className="site-nav__brand" href="#top">
        Notebook-LLM
      </a>
      <span className="site-nav__links">
        {LINKS.map(({ label, href }) => (
          <a key={href} className="site-nav__link" href={href}>
            {label}
          </a>
        ))}
      </span>
      <a className="btn btn--orange" href={APP_HREF} onClick={onLaunch}>
        Open the app
      </a>
    </nav>
  );
}
