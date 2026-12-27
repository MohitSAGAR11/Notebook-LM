import { useEffect, useState } from "react";
import { AlertIcon, RetryIcon } from "../../ui/Icons";
import ActionButton from "./ActionButton.jsx";

const SLOW_AFTER_MS = 6000;

export function Loading({ children, onCancel }) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setIsSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(id);
  }, []);

  return (
    <div className="pg-loading" role="status">
      <p>{children}</p>
      <div className="meter meter--busy" aria-hidden="true">
        <span />
      </div>
      {isSlow && (
        <p className="pg-note">
          Still working. The server sleeps when nobody is using it and can take up to a minute to wake.
        </p>
      )}
      {onCancel && (
        <button type="button" className="btn btn--plate btn--small" onClick={onCancel}>
          Stop
        </button>
      )}
    </div>
  );
}

export function Failed({ title, error, onRetry, retryLabel = "Try again", isRetryUnavailable = false, children }) {
  return (
    <div className="alert" role="alert">
      <AlertIcon size={18} />
      <div>
        <p className="alert__title">{title}</p>
        {error && <p>{error.message}</p>}
        {children}
        {onRetry && (
          <ActionButton isSmall isUnavailable={isRetryUnavailable} onClick={onRetry}>
            <RetryIcon size={14} /> {retryLabel}
          </ActionButton>
        )}
      </div>
    </div>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="pg-empty">
      <p className="row__title">{title}</p>
      <p className="row__body">{children}</p>
    </div>
  );
}

/**
 * Loading and error states for a page's data. Children render once there is
 * data, and stay on screen if a later refresh fails.
 */
export function ResourceView({ resource, loading, failedTitle, children }) {
  const { status, data, error, reload } = resource;
  return (
    <>
      {status === "loading" && !data && <Loading>{loading}</Loading>}
      {status === "failed" && <Failed title={failedTitle} error={error} onRetry={reload} />}
      {data && children(data)}
    </>
  );
}
