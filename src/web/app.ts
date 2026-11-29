// The page. Two views of the same list of things, newest first: the scratchpad and the
// archive. Pasting anywhere adds a thing; every thing has Copy as its first button.
import { detect, URL_ANY, type Kind } from "../detect.ts";

interface Item {
  id: string;
  created: number;
  archived: number | null;
  stored: "text" | "file";
  mime: string;
  name: string | null;
  size: number;
  text: string | null;
  show: string | null;
  /** A person's login, or "" for the scratchpad everybody shares. */
  owner: string;
  /** Its link's name, `/<slug>`, or null while it has none. */
  slug: string | null;
}

type View = "pad" | "archive";

const KINDS: Kind[] = ["text", "link", "markdown", "code"];
const KIND_NAME: Record<Kind, string> = { text: "Text", link: "Link", markdown: "Markdown", code: "Code" };

function $<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const app = $("app");
const list = $("list");
const scroll = $("scroll");
const empty = $("empty");
const box = $<HTMLTextAreaElement>("box");
const send = $<HTMLButtonElement>("send");
const search = $<HTMLInputElement>("search");
const picker = $<HTMLInputElement>("picker");
const archiveAll = $<HTMLButtonElement>("archive-all");
const toastEl = $("toast");
const touch = matchMedia("(pointer: coarse)").matches;

let view: View = "pad";
/** Which scratchpad this page is: the person's own (`/`) or the one everybody shares (`/all`). */
let space: "mine" | "all" = location.pathname.startsWith("/all") ? "all" : "mine";
/** Whether the server knows who this is. Without that there is only the common scratchpad. */
let known = false;
let items: Item[] = [];
/** This page is one linked thing someone shared, shown read-only, not a scratchpad. */
const shared = app.classList.contains("shared");
/** What a shared link starts with: `go/pasta`, say, or this page's own address. */
let linkBase = location.origin;
/** Which things are shown raw; the rest are shown as a preview when there is one. */
const rawIds = new Set<string>();
const openIds = new Set<string>();
/** The card drawn for each thing, and what it was drawn from. */
const cards = new Map<string, { el: HTMLElement; sig: string }>();
let loads = 0;

// ---------- talking to the server

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? (res.status === 413 ? "that is too large" : `failed (${res.status})`));
  }
  return (await res.json()) as T;
}

/** The light beside the name hops: something arrived from another device. */
function arrived(): void {
  const dot = $("dot");
  dot.classList.remove("arrive");
  void dot.offsetWidth;
  dot.classList.add("arrive");
  window.setTimeout(() => dot.classList.remove("arrive"), 700);
}

/** `told`: the server said something changed, so what is new came from elsewhere. */
async function load(told = false): Promise<void> {
  if (shared) return;
  const mine = ++loads;
  const wanted = view;
  const q = `?space=${space}${view === "archive" ? `&archived=1&q=${encodeURIComponent(search.value.trim())}` : ""}`;
  // A twirl while the pantry is slow to come, and only then.
  const slow = window.setTimeout(() => {
    if (mine !== loads || view !== "archive" || items.length > 0) return;
    empty.innerHTML = `${TWIRL}<small>Fetching from the pantry…</small>`;
    empty.hidden = false;
  }, 300);
  try {
    const got = await call<{ items: Item[] }>(`/api/items${q}`);
    clearTimeout(slow);
    if (mine !== loads || wanted !== view) return;
    // What this page sent itself is already shown, or still on its way: only what came from elsewhere is news.
    const had = new Set(items.map((i) => i.id));
    if (told && view === "pad" && working === 0 && got.items.some((i) => !had.has(i.id))) arrived();
    items = got.items;
    render();
  } catch (err) {
    clearTimeout(slow);
    toast(message(err), true);
  }
}

function connect(): void {
  const source = new EventSource("/api/events");
  source.onopen = () => {
    online(true);
    void load();
  };
  source.addEventListener("change", () => void load(true));
  source.onerror = () => online(false);
}

function online(on: boolean): void {
  $("dot").classList.toggle("on", on);
  $("dot").title = on ? "Connected" : "Reconnecting";
  $("offline").hidden = on;
}

/**
 * Words typed or pasted here that the server has not yet answered for. They are shown at once, at the top, and can
 * be copied at once: the page does not wait for the server to show what it already has.
 */
let sending: Item[] = [];
let sendingCount = 0;
/** Cards that take a sending card's place: they do not arrive with a movement of their own. */
const settled = new Set<string>();
let working = 0;

function isSending(item: Item): boolean {
  return item.id.startsWith("sending-");
}

/** What the list shows: on the scratchpad, what is being sent comes first. */
function shown(): Item[] {
  return view === "pad" && sending.length > 0 ? [...sending, ...items] : items;
}

/** While anything is on its way to the server, the paste box says so with a light running round its edge. */
function busy(change: number): void {
  working += change;
  app.classList.toggle("busy", working > 0);
}

async function addText(text: string): Promise<void> {
  if (shared || !text.trim()) return;
  if (view !== "pad") show("pad");
  const temp: Item = {
    id: `sending-${++sendingCount}`,
    created: Date.now(),
    archived: null,
    stored: "text",
    mime: "text/plain",
    name: null,
    size: new Blob([text]).size,
    text,
    show: null,
    owner: "",
    slug: null,
  };
  sending.unshift(temp);
  render();
  toTop();
  busy(1);
  try {
    const made = (await call<{ items: Item[] }>(`/api/items?space=${space}`, { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: text })).items;
    for (const item of made) {
      settled.add(item.id);
      if (!items.some((i) => i.id === item.id)) items.unshift(item);
    }
  } catch (err) {
    toast(`Not added: ${message(err)}`, true);
    // The words go back in the box, so they are not lost.
    if (box.value === "") {
      box.value = text;
      boxChanged();
    }
  } finally {
    sending = sending.filter((i) => i !== temp);
    busy(-1);
    render();
  }
}

async function addFiles(files: Iterable<File | Blob>): Promise<void> {
  if (shared) return;
  busy(1);
  try {
    for (const file of files) {
      const name = `?space=${space}${file instanceof File && file.name ? `&name=${encodeURIComponent(file.name)}` : ""}`;
      await added(
        call<{ items: Item[] }>(`/api/items${name}`, {
          method: "POST",
          headers: { "content-type": file.type || "application/octet-stream" },
          body: file,
        }),
      );
    }
  } finally {
    busy(-1);
  }
}

/** What was just added is drawn at once, without waiting to be told of the change. */
async function added(request: Promise<{ items: Item[] }>): Promise<void> {
  try {
    const made = (await request).items;
    if (view !== "pad") return show("pad");
    for (const item of made) if (!items.some((i) => i.id === item.id)) items.unshift(item);
    render();
    toTop();
  } catch (err) {
    toast(`Not added: ${message(err)}`, true);
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------- pasting

/** The paste button: reads the clipboard. Safari asks with its own small "Paste" bubble first. */
async function pasteFromClipboard(): Promise<void> {
  if (!navigator.clipboard?.read) {
    box.focus();
    toast(touch ? "Hold the box and choose Paste" : "Press ⌘V or Ctrl+V");
    return;
  }
  try {
    const entries = await navigator.clipboard.read();
    let any = false;
    for (const entry of entries) {
      const image = entry.types.find((t) => t.startsWith("image/"));
      if (image) {
        await addFiles([await entry.getType(image)]);
        any = true;
      } else if (entry.types.includes("text/plain")) {
        const text = await (await entry.getType("text/plain")).text();
        if (text.trim()) {
          await addText(text);
          any = true;
        }
      }
    }
    if (!any) toast("Nothing on the clipboard to paste");
  } catch (err) {
    // The person dismissed the browser's own question, or the browser refused.
    if (err instanceof DOMException && err.name === "NotAllowedError") return;
    toast(`Could not read the clipboard: ${message(err)}`, true);
  }
}

document.addEventListener("paste", (e) => {
  const data = e.clipboardData;
  if (!data) return;
  const target = e.target as HTMLElement | null;
  if (target === search) return;
  const files = [...data.files];
  // Words pasted into words already being typed join them, as in any text box.
  if (target === box && box.value !== "" && files.length === 0) return;
  e.preventDefault();
  if (files.length > 0) void addFiles(files);
  else void addText(data.getData("text/plain"));
});

let dragDepth = 0;
function hasFiles(e: DragEvent): boolean {
  return [...(e.dataTransfer?.types ?? [])].some((t) => t === "Files" || t === "text/plain");
}
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  $("drop").hidden = false;
});
window.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $("drop").hidden = true;
});
window.addEventListener("drop", (e) => {
  dragDepth = 0;
  $("drop").hidden = true;
  if (!e.dataTransfer) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  if (files.length > 0) void addFiles(files);
  else void addText(e.dataTransfer.getData("text/plain"));
});

// ---------- the paste box

function boxChanged(): void {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight}px`;
  const has = box.value.trim() !== "";
  app.classList.toggle("has-text", has);
  send.title = has ? "Add" : "Paste from the clipboard";
  send.setAttribute("aria-label", send.title);
}

function sendBox(): void {
  const text = box.value;
  if (!text.trim()) return;
  box.value = "";
  boxChanged();
  void addText(text);
}

box.addEventListener("input", boxChanged);
box.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  // On a phone Return is a new line; with a keyboard it adds, and Shift+Return is a new line.
  if (touch ? e.metaKey || e.ctrlKey : !e.shiftKey) {
    e.preventDefault();
    sendBox();
  }
});
send.addEventListener("click", () => {
  if (box.value.trim()) sendBox();
  else void pasteFromClipboard();
});
$("add").addEventListener("click", () => picker.click());
picker.addEventListener("change", () => {
  const files = [...(picker.files ?? [])];
  picker.value = "";
  void addFiles(files);
});

// ---------- copying

function pngOf(item: Item): Promise<Blob> {
  return (async () => {
    const blob = await (await fetch(rawUrl(item))).blob();
    if (blob.type === "image/png") return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not make a PNG"))), "image/png"),
    );
  })();
}

function copyTextOld(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  area.remove();
  return ok;
}

/** Copies a thing: its text, its picture, or for any other file its address. Says what it copied. */
async function copyItem(item: Item): Promise<string> {
  if (item.stored === "text") {
    const text = item.text ?? "";
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else if (!copyTextOld(text)) throw new Error("this browser would not copy");
    return "Al dente";
  }
  if (item.mime.startsWith("image/") && item.mime !== "image/svg+xml" && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    // Safari wants the item made at once, in the press itself, with the picture to follow.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(item) })]);
    return "Al dente";
  }
  const link = new URL(rawUrl(item), location.href).href;
  if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
  else if (!copyTextOld(link)) throw new Error("this browser would not copy");
  return "Link copied";
}

function copyPlain(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return copyTextOld(text) ? Promise.resolve() : Promise.reject(new Error("this browser would not copy"));
}

function shareUrl(item: Item): string {
  return `${linkBase}/${item.slug}`;
}

/**
 * Gives a thing a link, if it has none, and copies the link. Safari only copies in the press itself, so the
 * clipboard is handed the words to come before the server has said what they are.
 */
function share(button: HTMLButtonElement, item: Item): void {
  const made = item.slug
    ? Promise.resolve(item)
    : call<{ item: Item }>(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: true }) }).then((r) => r.item);
  const url = made.then(shareUrl);
  const copied =
    !item.slug && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ "text/plain": url.then((u) => new Blob([u], { type: "text/plain" })) })])
      : url.then(copyPlain);
  made.then((got) => {
    item.slug = got.slug;
    render();
  }, () => {});
  Promise.all([url, copied]).then(
    ([u]) => {
      toast(`Copied ${u}`);
      button.classList.add("done");
      setTimeout(() => button.classList.remove("done"), 1200);
    },
    (err) => toast(`Not shared: ${message(err)}`, true),
  );
}

/** A new name for a thing's link, or none at all. */
function renameLink(item: Item): void {
  const wanted = prompt("Link name, in words joined by dashes. Leave it empty to take the link away.", item.slug ?? "");
  if (wanted === null || wanted.trim() === item.slug) return;
  call<{ item: Item }>(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: wanted.trim() || null }) }).then(
    (r) => {
      item.slug = r.item.slug;
      render();
      if (item.slug) void copyPlain(shareUrl(item)).then(() => toast(`Copied ${shareUrl(item)}`), () => toast(`Renamed to ${shareUrl(item)}`));
      else toast("Link taken away");
    },
    (err) => toast(message(err), true),
  );
}

function copyWith(button: HTMLButtonElement, item: Item): void {
  const words = button.textContent;
  copyItem(item).then(
    (said) => {
      button.textContent = said;
      button.classList.add("done");
      setTimeout(() => {
        button.textContent = words;
        button.classList.remove("done");
      }, 1200);
    },
    (err) => toast(`Not copied: ${message(err)}`, true),
  );
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    $("viewer").hidden = true;
    return;
  }
  // ⌘C with nothing selected copies the newest thing on the scratchpad.
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c" && (view === "pad" || fullId)) {
    if (String(getSelection() ?? "") !== "") return;
    const active = document.activeElement;
    if ((active === box || active === search) && (active as HTMLTextAreaElement).selectionStart !== (active as HTMLTextAreaElement).selectionEnd) return;
    // With one thing open over the whole screen, that is the one meant.
    const opened = fullId ? shown().find((i) => i.id === fullId) : undefined;
    const newest = opened ?? shown()[0];
    if (!newest) return;
    e.preventDefault();
    const button = opened ? full.querySelector<HTMLButtonElement>(".copy") : cards.get(newest.id)?.el.querySelector<HTMLButtonElement>(".copy");
    if (button) copyWith(button, newest);
  }
});

// ---------- drawing

function rawUrl(item: Item): string {
  // Someone else's thing, seen through its link, is fetched through the link too.
  if (shared && item.slug) return `/${item.slug}/raw`;
  return `/api/items/${item.id}/raw`;
}

function kindOf(item: Item): { kind: Kind; lang?: string; hasLinks?: boolean; guessed: Kind } {
  const found = detect(item.text ?? "");
  const chosen = KINDS.find((k) => k === item.show);
  if (!chosen || chosen === found.kind) return { ...found, guessed: found.kind };
  URL_ANY.lastIndex = 0;
  return { kind: chosen, hasLinks: chosen === "text" && URL_ANY.test(item.text ?? ""), guessed: found.kind };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function link(href: string, text = href): HTMLAnchorElement {
  const a = el("a", "", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

/** Plain text with its addresses made into links. */
function linkified(text: string): HTMLElement {
  const out = el("div", "plain");
  let at = 0;
  URL_ANY.lastIndex = 0;
  for (const m of text.matchAll(URL_ANY)) {
    out.append(text.slice(at, m.index), link(m[0]));
    at = m.index + m[0].length;
  }
  out.append(text.slice(at));
  return out;
}

/**
 * What draws Markdown and colours code. It is most of the page's weight, so it is fetched after the paste box
 * works and the list is shown; until it arrives, Markdown and code are shown as their plain text.
 */
let rich: typeof import("./render.ts") | null = null;
function loadRich(): void {
  import("./render.ts").then(
    (loaded) => {
      rich = loaded;
      render();
    },
    () => setTimeout(loadRich, 3000),
  );
}

function preview(item: Item, kind: Kind, lang: string | undefined): { node: HTMLElement; lang?: string } {
  const text = item.text ?? "";
  if (kind === "link") {
    const box = el("div", "links");
    for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      const row = el("div");
      try {
        const url = new URL(line);
        row.append(link(url.href, url.host + (url.pathname === "/" ? "" : url.pathname)), el("small", "", line));
      } catch {
        row.append(line);
      }
      box.append(row);
    }
    return { node: box };
  }
  if (kind === "markdown") {
    if (!rich) return { node: el("div", "plain", text) };
    const box = el("div", "md");
    box.innerHTML = rich.markdown(text);
    return { node: box };
  }
  if (kind === "code") {
    const shown = lang === "json" ? pretty(text) : text;
    const pre = el("pre", "codebox");
    const code = el("code", "hljs");
    const done = rich?.highlighted(shown, lang);
    if (done) code.innerHTML = done.html;
    else code.textContent = shown;
    pre.append(code);
    return { node: pre, lang: done?.lang ?? lang };
  }
  return { node: linkified(text) };
}

function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function fileBody(item: Item): HTMLElement {
  if (item.mime.startsWith("image/")) {
    const img = el("img", "shot");
    img.src = rawUrl(item);
    img.alt = item.name ?? "Pasted image";
    img.loading = "lazy";
    img.addEventListener("click", () => {
      $<HTMLImageElement>("viewer-img").src = img.src;
      $("viewer").hidden = false;
    });
    return img;
  }
  const row = el("div", "filebox");
  const face = el("div", "file-face");
  face.innerHTML =
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13 3v6h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const name = el("div", "file-name", item.name ?? "File");
  name.append(el("small", "", `${item.mime} · ${size(item.size)}`));
  row.append(face, name);
  return row;
}

function act(words: string, cls: string, run: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = el("button", `pillbtn ${cls}`.trim(), words);
  button.type = "button";
  button.addEventListener("click", () => run(button));
  return button;
}

async function change(path: string, method: string): Promise<void> {
  try {
    await call(path, { method });
  } catch (err) {
    toast(message(err), true);
  }
  await load();
}

function drop(id: string): void {
  items = items.filter((i) => i.id !== id);
  render();
}

/** How long ago, and a few facts. The time is in its own element, so it can be kept true without redrawing. */
function when(item: Item, facts: string): HTMLElement {
  const out = el("span", "when");
  out.append(el("span", "ago", ago(item.archived ?? item.created)), ` · ${facts}`);
  out.title = new Date(item.created).toLocaleString();
  return out;
}

const GROW =
  '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';

type Found = ReturnType<typeof kindOf>;

function canPreview(found: Found): boolean {
  return found.kind !== "text" || found.hasLinks === true;
}

/** A text thing drawn: as plain words, raw, or its preview. */
function textBody(item: Item, found: Found, raw: boolean): { node: HTMLElement; lang?: string } {
  // Plain words have nothing to preview: they are shown as words, not as code.
  if (!canPreview(found)) return { node: el("div", "plain", item.text ?? "") };
  if (raw) return { node: el("pre", "raw", item.text ?? "") };
  return preview(item, found.kind, found.lang);
}

/** Preview or Raw, for one thing; the card and the full screen share the choice. */
function rawSwitch(item: Item, raw: boolean): HTMLElement {
  const seg = el("div", "seg small");
  for (const [words, wantsRaw] of [["Preview", false], ["Raw", true]] as const) {
    const b = el("button", `seg-btn${raw === wantsRaw ? " on" : ""}`, words);
    b.type = "button";
    b.addEventListener("click", () => {
      if (wantsRaw) rawIds.add(item.id);
      else rawIds.delete(item.id);
      render();
    });
    seg.append(b);
  }
  return seg;
}

// ---------- one thing over the whole screen

const full = $<HTMLDialogElement>("full");
let fullId: string | null = null;

function openFull(id: string): void {
  fullId = id;
  drawFull();
  if (!full.open) full.showModal();
  full.querySelector<HTMLElement>(".full-body")?.focus();
}

/** Draws the open thing again, keeping the place it was scrolled to; closes if the thing is gone. */
function drawFull(): void {
  if (!fullId) return;
  const item = shown().find((i) => i.id === fullId);
  if (!item || item.stored !== "text") {
    full.close();
    return;
  }
  const old = full.querySelector<HTMLElement>(".full-body");
  const sig = `${item.show}|${rawIds.has(item.id)}|${rich !== null}`;
  if (old && full.dataset.sig === sig && full.dataset.id === item.id) return;
  // Preview and Raw of one thing: stay where it was scrolled to.
  const keep = old && full.dataset.id === item.id ? [old.scrollTop, old.scrollLeft] : [0, 0];
  full.dataset.id = item.id;
  full.dataset.sig = sig;

  const found = kindOf(item);
  const raw = canPreview(found) && rawIds.has(item.id);
  const drawn = textBody(item, found, raw);
  const bar = el("header", "full-bar");
  bar.append(
    el("span", "kind", KIND_NAME[found.kind]),
    when(item, `${size(item.size)}${item.name ? ` · ${item.name}` : ""}${drawn.lang ? ` · ${drawn.lang}` : ""}`),
  );
  if (canPreview(found)) bar.append(rawSwitch(item, raw));
  bar.append(
    act("Copy", "primary copy", (b) => copyWith(b, item)),
    act("Done", "", () => full.close()),
  );
  const body = el("div", "full-body");
  body.tabIndex = 0;
  body.append(drawn.node);
  full.replaceChildren(bar, body);
  body.scrollTop = keep[0]!;
  body.scrollLeft = keep[1]!;
}

full.addEventListener("close", () => {
  fullId = null;
  delete full.dataset.id;
  full.replaceChildren();
});

const TO_ALL =
  '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M9 11a3.200 3.200 0 1 0 0-6.400A3.200 3.200 0 0 0 9 11zM3 19c0-3 2.700-5 6-5s6 2 6 5M16 4.900a3.200 3.200 0 0 1 0 6M17.500 14.300c2.100.600 3.500 2.300 3.500 4.700" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TO_MINE =
  '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M12 11a3.400 3.400 0 1 0 0-6.800A3.400 3.400 0 0 0 12 11zM5 19.500c0-3.200 3-5.500 7-5.500s7 2.300 7 5.500" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const BIN =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 7h16M10 3.500h4M6.500 7l.8 11.200a2 2 0 0 0 2 1.800h5.400a2 2 0 0 0 2-1.800L17.500 7M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function card(item: Item): HTMLElement {
  const root = el("article", "card");
  const head = el("header", "card-head");
  const body = el("div", "card-body");
  const acts = el("footer", "card-acts");
  const isText = item.stored === "text";
  let extra = "";

  if (isText) {
    const found = kindOf(item);
    const select = el("select", "kind");
    select.title = "Show as";
    select.setAttribute("aria-label", "Show as");
    for (const k of KINDS) {
      const option = el("option", "", KIND_NAME[k]);
      option.value = k;
      option.selected = k === found.kind;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const show = select.value === found.guessed ? null : select.value;
      rawIds.delete(item.id);
      item.show = show;
      render();
      // On a shared page the choice is the viewer's own, for now; the thing itself is not theirs to change.
      if (shared) return;
      void call(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ show }) }).catch(
        (err) => toast(message(err), true),
      );
    });
    head.append(select);

    const raw = canPreview(found) && rawIds.has(item.id);
    const drawn = textBody(item, found, raw);
    body.append(drawn.node);
    if (drawn.lang) extra = ` · ${drawn.lang}`;
    head.append(when(item, `${size(item.size)}${item.name ? ` · ${item.name}` : ""}${extra}`));
    if (canPreview(found)) head.append(rawSwitch(item, raw));
    const grow = el("button", "grow");
    grow.type = "button";
    grow.title = "Full screen";
    grow.setAttribute("aria-label", "Full screen");
    grow.innerHTML = GROW;
    grow.addEventListener("click", () => openFull(item.id));
    head.append(grow);
  } else {
    const image = item.mime.startsWith("image/");
    head.append(el("span", "kind", image ? "Image" : "File"));
    head.append(when(item, `${size(item.size)}${image && item.name ? ` · ${item.name}` : ""}`));
    body.append(fileBody(item));
  }

  const isImage = !isText && item.mime.startsWith("image/");
  const copy = act(isText || isImage ? "Copy" : "Copy link", "primary copy", (b) => copyWith(b, item));
  const download = el("a", "pillbtn", "Download");
  download.href = `${rawUrl(item)}?download`;
  download.download = "";
  acts.append(copy, download);
  if (shared) {
    root.append(head, body, acts);
    root.dataset.id = item.id;
    return root;
  }
  // Only what is on everybody's scratchpad can be shared.
  if (space === "all") {
    const shareButton = act("Share", "share", (b) => share(b, item));
    shareButton.title = item.slug ? `Copy ${shareUrl(item)}` : "Make a link to this and copy it";
    acts.append(shareButton);
  }
  if (item.slug && space === "all") {
    // The link it has: a press renames it or takes it away.
    const chip = el("button", "slug", `/${item.slug}`);
    chip.type = "button";
    chip.title = "Rename the link, or take it away";
    chip.addEventListener("click", () => renameLink(item));
    head.querySelector(".when")?.after(chip);
  }
  if (item.archived === null) {
    acts.append(
      act("Shelve", "", () => {
        drop(item.id);
        void change(`/api/items/${item.id}/archive`, "POST");
      }),
    );
  } else {
    acts.append(
      act("Restore", "", () => {
        drop(item.id);
        void change(`/api/items/${item.id}/restore`, "POST");
      }),
    );
  }
  acts.append(el("span", "spacer"));
  if (known) {
    // From the person's own scratchpad to everybody's, or back.
    const to = space === "mine" ? "all" : "mine";
    const move = act("", "quiet bin", () => {
      drop(item.id);
      toast(to === "all" ? "Moved to Everyone" : "Moved to Mine");
      void call(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ space: to }) }).catch((err) => {
        toast(`Not moved: ${message(err)}`, true);
        void load();
      });
    });
    move.innerHTML = to === "all" ? TO_ALL : TO_MINE;
    move.title = to === "all" ? "Move to Everyone" : "Move to Mine";
    move.setAttribute("aria-label", move.title);
    acts.append(move);
  }
  // Deleting is for good, so it takes two presses.
  let armed = 0;
  const bin = act("", "quiet bin", (b) => {
    if (!armed) {
      b.textContent = "Toss this pasta for good?";
      b.className = "pillbtn danger";
      armed = window.setTimeout(() => {
        armed = 0;
        b.innerHTML = BIN;
        b.className = "pillbtn quiet bin";
      }, 3000);
      return;
    }
    clearTimeout(armed);
    drop(item.id);
    void change(`/api/items/${item.id}`, "DELETE");
  });
  bin.innerHTML = BIN;
  if (isSending(item)) {
    // Not yet on the server: it can be read and copied, and nothing else.
    root.classList.add("sending");
    for (const b of [download, bin, ...acts.querySelectorAll<HTMLElement>("button:not(.copy)"), ...head.querySelectorAll<HTMLElement>("select, .grow")]) {
      b.setAttribute("inert", "");
      b.classList.add("wait");
    }
  }
  bin.title = "Toss this pasta";
  bin.setAttribute("aria-label", "Delete");
  acts.append(bin);

  root.append(head, body, acts);
  root.dataset.id = item.id;
  return root;
}

/** A long thing is cut short, with a button to see all of it. */
function clamp(root: HTMLElement, id: string): void {
  const body = root.querySelector<HTMLElement>(".card-body");
  if (!body || root.querySelector(".more") || body.querySelector(".shot")) return;
  if (openIds.has(id) || body.scrollHeight <= Math.min(innerHeight * 0.64, 620) + 60) return;
  body.classList.add("clamped");
  const more = act("Show all", "quiet more", () => {
    openIds.add(id);
    body.classList.remove("clamped");
    more.remove();
  });
  body.after(more);
}

const BOWL =
  '<svg class="bowl" viewBox="0 0 120 80" width="120" height="80" aria-hidden="true"><path class="steam" d="M30 18c4-8 10-8 14 0M54 12c4-8 10-8 14 0M78 18c4-8 10-8 14 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M10 34h100a50 40 0 0 1-100 0z" fill="none" stroke="var(--noodle)" stroke-width="4" stroke-linejoin="round"/></svg>';

const TWIRL =
  '<svg class="twirl" viewBox="0 0 48 48" width="46" height="46" aria-hidden="true"><circle cx="24" cy="24" r="16" fill="none" stroke="var(--noodle)" stroke-width="5" stroke-dasharray="70 30" stroke-linecap="round"/><circle cx="24" cy="24" r="7" fill="var(--sauce)"/></svg>';

function render(): void {
  const seen = new Set<string>();
  let before: Element | null = null;
  const all = shown();
  for (const item of all) {
    seen.add(item.id);
    const sig = `${item.show}|${item.archived}|${item.slug}|${rawIds.has(item.id)}|${rich !== null}`;
    let have = cards.get(item.id);
    if (!have || have.sig !== sig) {
      const made = card(item);
      if (settled.delete(item.id)) made.style.animation = "none";
      if (have) {
        made.style.animation = "none";
        have.el.replaceWith(made);
      }
      have = { el: made, sig };
      cards.set(item.id, have);
    }
    const next: Element | null = before ? before.nextElementSibling : list.firstElementChild;
    if (next !== have.el) list.insertBefore(have.el, next);
    before = have.el;
    clamp(have.el, item.id);
  }
  for (const [id, have] of cards) {
    if (seen.has(id)) continue;
    have.el.remove();
    cards.delete(id);
  }
  archiveAll.hidden = !(view === "pad" && items.length > 0);
  empty.hidden = all.length > 0;
  if (all.length === 0) {
    empty.innerHTML =
      view === "pad"
        ? touch
          ? `${BOWL}<b>Nothing in the pot</b>Tap the blue button to paste what is on your clipboard, or + to add a photo or file.`
          : `${BOWL}<b>Nothing in the pot</b>Press <kbd>⌘V</kbd> anywhere to paste text, an image or a file, or drop one on the page.`
        : search.value.trim()
          ? "<b>No matches</b>No pasta in the pantry has those words."
          : "<b>The pantry is empty</b>Pasta you shelve from the scratchpad is kept here.";
  }
  drawFull();
}

function toTop(): void {
  requestAnimationFrame(() => {
    scroll.scrollTop = 0;
  });
}

let toastTimer = 0;
function toast(words: string, bad = false): void {
  toastEl.textContent = words;
  toastEl.classList.toggle("bad", bad);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), bad ? 4000 : 2000);
}

// ---------- the two views

function show(next: View): void {
  view = next;
  items = [];
  for (const have of cards.values()) have.el.remove();
  cards.clear();
  app.classList.toggle("pad", view === "pad");
  for (const [id, on] of [["tab-pad", view === "pad"], ["tab-archive", view === "archive"]] as const) {
    $(id).classList.toggle("on", on);
    $(id).setAttribute("aria-selected", String(on));
  }
  $("pad-inputs").hidden = view !== "pad";
  $("archive-inputs").hidden = view !== "archive";
  archiveAll.hidden = true;
  empty.hidden = true;
  void load().then(() => {
    scroll.scrollTop = 0;
  });
  if (view === "pad" && !touch) box.focus();
}

$("tab-pad").addEventListener("click", () => show("pad"));
$("tab-archive").addEventListener("click", () => show("archive"));
archiveAll.addEventListener("click", () => {
  items = [];
  render();
  void change(`/api/archive-all?space=${space}`, "POST");
});
let searchTimer = 0;
search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void load(), 150);
});
$("viewer").addEventListener("click", () => ($("viewer").hidden = true));

// A phone stops the page while it is in the background: look again when it comes back.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void load();
});
setInterval(() => {
  // Keeps "5m ago" true.
  for (const item of items) {
    const ago_ = cards.get(item.id)?.el.querySelector(".ago");
    if (ago_) ago_.textContent = ago(item.archived ?? item.created);
  }
}, 30_000);

// The keyboard on a phone covers the bottom of the page: keep the paste box above it.
const vv = window.visualViewport;
if (vv) {
  const fit = (): void => {
    const up = window.innerHeight - vv.height > 120;
    app.classList.toggle("kb", up);
    app.style.height = up ? `${vv.height}px` : "";
    app.style.bottom = up ? "auto" : "";
    if (up) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
}

/**
 * The page arrives with the scratchpad in it (see `page` in the server). The newest thing is drawn first, alone,
 * so that it can be read and copied at once; the rest follow a moment later.
 */
function start(): void {
  type Boot = { items: Item[]; partial: boolean; space?: "mine" | "all"; me?: unknown; link?: string | null };
  let boot = null as Boot | null;
  try {
    boot = JSON.parse($("boot").textContent ?? "") as Boot;
  } catch {}
  if (boot?.space) space = boot.space;
  if (boot?.link) linkBase = boot.link;
  known = Boolean(boot?.me);
  if (!boot || !Array.isArray(boot.items)) return show("pad");
  const all = boot.items;
  const partial = boot.partial;
  items = all.slice(0, 1);
  render();
  setTimeout(() => {
    // Nothing newer has been fetched meanwhile.
    if (loads === 0 && view === "pad") {
      items = all;
      render();
    }
    if (partial) void load();
  }, 0);
}

start();
if (!shared) connect();
loadRich();
