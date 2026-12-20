import type { Draft } from "../paste-tools.ts";
import { byId, call, connect, destinations, status, wait } from "./bridge.ts";

const pot = byId<HTMLSelectElement>("pot");
const text = byId<HTMLTextAreaElement>("text");
const name = byId<HTMLInputElement>("name");
const send = byId<HTMLButtonElement>("send");
let request: string | undefined;

function edit() {
  request = undefined;
  send.disabled = !text.value;
  byId("hint").textContent = pot.value === "all"
    ? "Everyone can read this once you approve."
    : "Nothing is saved until you approve.";
  status("");
}

for (const field of [pot, text, name]) field.oninput = edit;
send.onclick = () => wait("Waiting for your approval in the host…", async () => {
  request ??= crypto.randomUUID();
  const result = await call("paste_send", { pot: pot.value, text: text.value, name: name.value || undefined, request });
  send.disabled = true;
  byId("hint").textContent = "Edit to prepare another paste.";
  status(`Saved to ${pot.selectedOptions[0]!.text} · ${result.id}`);
});

connect((data: Draft | { pot: string; id: string }) => {
  if ("id" in data) {
    document.querySelector("fieldset")!.textContent = `Saved to ${data.pot} · ${data.id}`;
    return;
  }
  destinations(data);
  text.value = data.text;
  name.value = data.name ?? "";
  edit();
});
