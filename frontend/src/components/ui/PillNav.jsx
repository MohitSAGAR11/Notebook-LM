const FEW = 5; // this many names fit on a phone

/**
 * The app's menu: icons with their names under them.
 * @param {{ label: string, items: Array<{ label: string, href: string, icon: Function, external?: boolean, current?: boolean }> }} props
 */
export default function PillNav({ items, label }) {
  return (
    <nav className={`pill-nav${items.length > FEW ? " pill-nav--long" : ""}`} aria-label={label}>
      {items.map(({ label: name, href, icon: Icon, external, current }) => (
        <a
          key={name}
          href={href}
          className="pill-nav__item"
          aria-label={external ? `${name} (new tab)` : name}
          aria-current={current ? "page" : undefined}
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          <Icon size={20} />
          <span className="pill-nav__name" aria-hidden="true">
            {name}
          </span>
        </a>
      ))}
    </nav>
  );
}
