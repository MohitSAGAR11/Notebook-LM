// Google's own scripts. They are only fetched when someone uses a Google button.

const SIGN_IN_URL = "https://accounts.google.com/gsi/client";
const PICKER_URL = "https://apis.google.com/js/api.js";

const scripts = new Map();

function loadScript(url) {
  if (!scripts.has(url)) {
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        scripts.delete(url); // allow another try
        reject(new Error("Google didn't load. A blocker or your network may have stopped it."));
      };
      document.head.append(script);
    });
    scripts.set(url, loading);
  }
  return scripts.get(url);
}

/** @returns {Promise<object>} `google.accounts`: sign-in (`id`) and permissions (`oauth2`) */
export async function loadAccounts() {
  await loadScript(SIGN_IN_URL);
  return window.google.accounts;
}

/** @returns {Promise<object>} `google.picker`, the window for choosing a file */
export async function loadPicker() {
  await loadScript(PICKER_URL);
  await new Promise((resolve, reject) => {
    const onerror = () => reject(new Error("Google's file window didn't load. Try again."));
    window.gapi.load("picker", { callback: resolve, onerror });
  });
  return window.google.picker;
}
