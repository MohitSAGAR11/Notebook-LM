import { useRef, useState } from "react";
import { formatBytes, listExtensions } from "../../lib/api.js";
import { UploadIcon } from "../ui/Icons";

/**
 * Where a file is dropped or chosen.
 * @param {{ limits: { extensions: string[], maxBytes: number }, maxPages?: number, isUnavailable: boolean, onFiles: (files: File[]) => void }} props
 *   `maxPages` is missing for the minutes in which the site is updated already and the server isn't
 */
export default function Dropzone({ limits, maxPages, isUnavailable, onFiles }) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);
  const drop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isUnavailable) onFiles([...e.dataTransfer.files]);
  };
  return (
    <>
      <button
        type="button"
        className={`dropzone${isDragging ? " is-dragging" : ""}`}
        aria-disabled={isUnavailable || undefined}
        onClick={() => !isUnavailable && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={drop}
      >
        <span className="dropzone__icon">
          <UploadIcon size={22} />
        </span>
        <span className="dropzone__main">{isDragging ? "Let go to add it" : "Drop a file here, or choose one"}</span>
        <span className="dropzone__terms">
          {listExtensions(limits.extensions)}, up to {formatBytes(limits.maxBytes)}
          {maxPages && ` or about ${maxPages.toLocaleString("en")} pages of text`}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={limits.extensions.join(",")}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
    </>
  );
}
