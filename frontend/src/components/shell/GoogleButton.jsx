import { useGoogleButton } from "../../hooks/useGoogleButton.js";
import { Failed } from "../pages/shared/States.jsx";

/** Google renders its own button into the slot, so its height is reserved up front. */
export default function GoogleButton({ clientId, onSignIn }) {
  const { slotRef, status, error, retry } = useGoogleButton(clientId, onSignIn);
  return (
    <div className="google">
      <div className="google__slot" ref={slotRef} hidden={status === "failed"} />
      {status === "loading" && <p className="visually-hidden">Loading Google sign-in…</p>}
      {status === "failed" && <Failed title="No Google button" error={error} onRetry={retry} />}
    </div>
  );
}
