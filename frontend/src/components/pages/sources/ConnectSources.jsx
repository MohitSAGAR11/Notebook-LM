import { addDriveSource, addSlackSource } from "../../../lib/pagesApi.js";
import ConnectForm from "./ConnectForm.jsx";
import Field from "./Field.jsx";
import { readDriveForm, readSlackForm, serviceAccountEmail } from "./sourceForms.js";

const MAX_NAME = 80; // the server's limit
const BLANK_DRIVE = { name: "", folder: "", key: "" };
const BLANK_SLACK = { name: "", token: "" };

function ShareWith({ email }) {
  if (!email) {
    return (
      <p className="pg-note">
        First share the folder with your service account as an <strong>Editor</strong>. Its address ends in
        gserviceaccount.com.
      </p>
    );
  }
  return (
    <p className="pg-banner">
      Share the folder with <strong className="pg-break">{email}</strong> as an <strong>Editor</strong>.
    </p>
  );
}

function DriveForm({ knownEmail, onConnected }) {
  return (
    <ConnectForm
      blank={BLANK_DRIVE}
      read={readDriveForm}
      send={addDriveSource}
      onConnected={onConnected}
      submitLabel="Connect this folder"
      fields={(bind, values) => (
        <>
          <ShareWith email={serviceAccountEmail(values.key) ?? knownEmail} />
          <p className="pg-note">
            Google shows who may open a file only to people who can share it, which is why it has to be Editor.
            The app itself asks for read-only access and never changes your files.
          </p>
          <Field id="drive-name" label="Name" maxLength={MAX_NAME} placeholder="Company handbook" {...bind("name")} />
          <Field
            id="drive-folder"
            label="Folder link or id"
            inputMode="url"
            placeholder="https://drive.google.com/drive/folders/…"
            {...bind("folder")}
          />
          <Field
            id="drive-key"
            as="textarea"
            rows={4}
            label="Service account key (optional)"
            hint="Paste the JSON file only if the server has no key of its own. It is stored encrypted and never shown again."
            spellCheck={false}
            {...bind("key")}
          />
        </>
      )}
    />
  );
}

function SlackForm({ onConnected }) {
  return (
    <ConnectForm
      blank={BLANK_SLACK}
      read={readSlackForm}
      send={addSlackSource}
      onConnected={onConnected}
      submitLabel="Connect this workspace"
      fields={(bind) => (
        <>
          <p className="pg-note">
            Use an app you created in your own workspace. It reads the channels you invite it to, and people see
            a thread here only while they are members of its channel.
          </p>
          <Field id="slack-name" label="Name" maxLength={MAX_NAME} placeholder="Our workspace" {...bind("name")} />
          <Field
            id="slack-token"
            type="password"
            label="Bot token (optional)"
            hint="Starts with xoxb-. Leave it empty if the server has one already. It is stored encrypted and never shown again."
            autoComplete="off"
            spellCheck={false}
            {...bind("token")}
          />
        </>
      )}
    />
  );
}

/** Two disclosures, closed by default: connecting is rare, checking status is not. */
export default function ConnectSources({ knownEmail, onConnected }) {
  return (
    <section className="pg-section" aria-labelledby="connect-title">
      <h2 id="connect-title" className="pg-h2">
        Connect something new
      </h2>
      <details className="pg-disclosure">
        <summary>A Google Drive folder</summary>
        <DriveForm knownEmail={knownEmail} onConnected={onConnected} />
      </details>
      <details className="pg-disclosure">
        <summary>A Slack workspace</summary>
        <SlackForm onConnected={onConnected} />
      </details>
    </section>
  );
}
