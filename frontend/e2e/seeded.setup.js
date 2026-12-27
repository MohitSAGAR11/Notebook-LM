// The demo company is loaded in the background after the server starts.
import { test as setup, expect } from "@playwright/test";
import { API, documentsFor } from "./company.js";

setup("the demo company is loaded", async ({ request }) => {
  setup.setTimeout(240_000);
  const countForCeo = async () => {
    const signIn = await request.post(`${API}/auth/demo`, { data: { persona: "ceo" } });
    if (!signIn.ok()) return 0;
    const { token } = await signIn.json();
    const list = await request.get(`${API}/documents`, { headers: { Authorization: `Bearer ${token}` } });
    return (await list.json()).documents.length;
  };
  // The server is busy embedding the documents, so a failed request only means "not yet".
  const countOrNotYet = () => countForCeo().catch(() => 0);
  await expect.poll(countOrNotYet, { timeout: 220_000, intervals: [5_000] }).toBe(documentsFor("ceo").length);
});
