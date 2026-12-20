import DOMPurify from "dompurify";
import { marked } from "marked";
import { detect } from "../detect.ts";
import type { Browse } from "../paste-tools.ts";
import { byId, call, connect, destinations, request, status, wait } from "./bridge.ts";

const pot = byId<HTMLSelectElement>("pot");
const q = byId<HTMLInputElement>("q");
const body = byId("body");
const list = byId("items");
const more = byId("more");
let data: Browse;
let raw = false;

function show(asRaw: boolean) {
  raw = asRaw;
  byId("raw").setAttribute("aria-pressed", String(raw));
  byId("preview").setAttribute("aria-pressed", String(!raw));
  const { text, name } = data.selected!;
  const { kind } = detect(text);
  body.className = raw || kind === "code" ? "mono" : "";
  if (!raw && (kind === "markdown" || /\.md$/i.test(name ?? ""))) {
    // Unlike the full page, a result is inert: no links, images, attributes or controls.
    body.className = "markdown";
    body.replaceChildren(DOMPurify.sanitize(marked.parse(text, { async: false, breaks: true }), {
      ALLOWED_TAGS: ["h1", "h2", "h3", "h4", "p", "pre", "code", "blockquote", "strong", "em", "br", "ul", "ol", "li", "del", "hr", "table", "thead", "tbody", "tr", "td", "th"],
      ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true,
    }));
  } else body.textContent = text;
  body.scrollTop = 0;
}

function load(args: object) {
  return wait("Reading pastes…", async () => {
    try {
      render(await call("paste_browse", { pot: pot.value, limit: data.limit, ...args }));
      status("");
    } catch (error) {
      pot.value = data.pot;
      throw error;
    }
  });
}

const date = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function render(next: Browse) {
  data = next;
  destinations(data);
  q.value = data.q;
  const { selected, items, limit } = data;
  byId("results").textContent = data.q ? "Matches" : "Recent";
  list.replaceChildren();
  for (const item of items) {
    const row = document.createElement("button");
    row.className = "t-item";
    row.setAttribute("aria-current", String(item.id === selected?.id));
    const main = document.createElement("span");
    main.className = "t-item-main";
    const title = document.createElement("span");
    title.className = "t-item-title";
    title.textContent = item.name ?? (item.preview || "Blank text");
    const sub = document.createElement("span");
    sub.className = "t-item-sub";
    sub.textContent = date(item.created) + (item.name ? ` · ${item.preview}` : "");
    main.append(title, sub);
    row.append(main);
    row.onclick = () => load({ q: data.q, id: item.id });
    list.append(row);
  }
  if (!items.length) list.textContent = data.q ? "No matching text." : "No active text here.";
  more.hidden = items.length < limit || limit >= 50;
  byId("detail").hidden = !selected;
  if (!selected) {
    body.replaceChildren();
    return;
  }
  byId("title").textContent = selected.name ?? "Untitled";
  byId("info").textContent = `${date(selected.created)} · ${selected.size.toLocaleString()} bytes`;
  show(raw);
  const current = list.querySelector<HTMLElement>('[aria-current="true"]');
  list.scrollTop = current ? current.offsetTop - list.offsetTop : 0;
}

const search = () => load({ q: q.value });
byId("search").onclick = search;
q.onkeydown = event => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    void search();
  }
};
pot.onchange = () => load({ q: q.value });
byId("latest").onclick = () => load({});
more.onclick = () => load({ q: data.q, id: data.selected?.id, limit: Math.min(data.limit + 12, 50) });
byId("preview").onclick = () => show(false);
byId("raw").onclick = () => show(true);
byId("copy").onclick = () => wait("Copying…", async () => {
  const text = data.selected!.text;
  if (window.origin !== "null" && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return status("Copied.");
    } catch { /* Let the host offer Copy instead. */ }
  }
  try {
    const result = await request("ui/copy-text", { text });
    if (result?.isError) throw new Error("Copy unavailable.");
    status("Use the host’s Copy button.");
  } catch {
    show(true);
    window.getSelection()?.selectAllChildren(body);
    status("Text selected. Use Copy on your device.");
  }
});
byId("download").onclick = () => wait("Preparing download…", async () => {
  const { text, name, id } = data.selected!;
  const uri = "file:///" + encodeURIComponent(name || `pasta-${id}.txt`);
  const answer = await request("ui/download-file", { contents: [{ type: "resource", resource: { uri, text, mimeType: "text/plain" } }] });
  if (answer?.isError) throw new Error("Download unavailable. Try Copy instead.");
  status("Download requested.");
});
byId("ask").onclick = () => wait("Preparing question…", async () => {
  const text = `What does Pasta paste ${data.selected!.id} in pot ${data.pot} say?`;
  const result = await request("ui/message", { role: "user", content: [{ type: "text", text }] });
  if (result?.isError) throw new Error("Could not prepare a question. Try again in chat.");
  status("Review the question in chat.");
});
connect(render);
