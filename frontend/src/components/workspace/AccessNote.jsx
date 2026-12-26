import Tag from "../pages/shared/Tag.jsx";
import { isAdminsOnly } from "./documentList.js";

const DEFAULT_NOTE = "We couldn't read who this file is shared with.";

/** Who can see a document, or why only admins can. */
export default function AccessNote({ document, isFull = false }) {
  if (isAdminsOnly(document)) {
    return (
      <span className="access-note">
        <Tag tone="orange">Admins only</Tag>
        <span>{document.aclNote || DEFAULT_NOTE} It stays hidden from everyone else until that works.</span>
      </span>
    );
  }
  const labels = document.access.map((a) => a.label);
  return (
    <span className="access-note">
      <span className={isFull ? undefined : "visually-hidden"}>Who can see it: </span>
      {labels.map((label) => (
        <Tag key={label}>{label}</Tag>
      ))}
    </span>
  );
}
