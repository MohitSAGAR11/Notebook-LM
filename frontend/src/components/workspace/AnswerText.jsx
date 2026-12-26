import { useMemo } from "react";
import { parseAnswer } from "../../lib/markdown.js";
import { placeLabel } from "../../lib/sources.js";
import { safeUrl } from "../pages/shared/format.js";

function Marker({ number, source, isActive, onOpenSource }) {
  const about = source ? `: ${source.title}, ${placeLabel(source)}` : "";
  return (
    <button
      type="button"
      className={`cite${isActive ? " is-active" : ""}`}
      aria-label={`Source ${number}${about}`}
      onClick={(e) => onOpenSource(number, e.currentTarget)}
    >
      {number}
    </button>
  );
}

function Element({ node, children }) {
  const { tag: Tag, attrs } = node;
  if (Tag === "br" || Tag === "hr") return <Tag />;
  if (Tag === "a") {
    const href = safeUrl(attrs.href);
    if (!href) return <span>{children}</span>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    );
  }
  if (Tag === "table") {
    return (
      <div className="scroller" tabIndex={0} role="region" aria-label="Table">
        <table>{children}</table>
      </div>
    );
  }
  if (Tag === "ol") return <ol start={Number(attrs.start) || undefined}>{children}</ol>;
  return <Tag style={attrs.align ? { textAlign: attrs.align } : undefined}>{children}</Tag>;
}

function Nodes({ nodes, ...reading }) {
  return nodes.map((node, i) => {
    if (typeof node === "string") return node;
    if (node.marker) {
      return (
        <Marker
          key={i}
          number={node.number}
          source={reading.register.find((s) => s.number === node.number)}
          isActive={reading.activeSource === node.number}
          onOpenSource={reading.onOpenSource}
        />
      );
    }
    return (
      <Element key={i} node={node}>
        {node.children.length > 0 ? <Nodes nodes={node.children} {...reading} /> : null}
      </Element>
    );
  });
}

/** The answer's markdown as React elements, with each [1] as a button. */
export default function AnswerText({ text, numbers, ...reading }) {
  const nodes = useMemo(() => parseAnswer(text, numbers), [text, numbers]);
  return (
    <div className="prose">
      <Nodes nodes={nodes} {...reading} />
    </div>
  );
}
