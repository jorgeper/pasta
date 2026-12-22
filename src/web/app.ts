// The page. Two views of the same list of things, newest first: the scratchpad and the
// archive. Pasting anywhere adds a thing; every thing has Copy as its first button.
// The look, the toast, the dialogs and the icons are tofu's; importing it also sets the theme and draws <tofu-icon>.
import { applyMotion, ask, askText, copy, getMotion, icon, settingsGroup, type TofuDictate, toast } from "tofu";
import { saywhatSource } from "saywhat/web";
import { settings } from "spacemonkey/settings";

// Pasta moves at tofu's full setting unless the person has chosen less in this browser. The page says so itself
// (`data-motion` in index.html); tofu's script, having no choice to apply, takes that away, and this puts it back.
if (getMotion() === "system") applyMotion("full");
import type { ItemAction, PageAccess } from "../access.ts";
import { detect, URL_ANY, type Kind } from "../detect.ts";
import { chosenLang, errorIn, LANG_COOKIE, type Lang, t } from "../i18n.ts";

/** The language the server drew the page in, which everything the script says follows. */
const lang: Lang = document.documentElement.lang === "es" ? "es" : "en";
/** An English phrase in the page's language. */
const tr = (phrase: string, ...words: (string | number)[]): string => t(lang, phrase, ...words);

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
const KIND_NAME: Record<Kind, string> = { text: tr("Text"), link: tr("Link"), markdown: tr("Markdown"), code: tr("Code") };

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
const touch = matchMedia("(pointer: coarse)").matches;

let view: View = "pad";
/** Which scratchpad this page is: the person's own (`/`), the one everybody shares (`/all`), or a pot (`/pot/<name>`). */
let space: string = /^\/pot\/([^/]+)/.exec(location.pathname)?.[1] ?? (location.pathname.startsWith("/all") ? "all" : "mine");
/** The pots this person shares with a few others: each one's name in addresses, and its title. */
let pots: { name: string; title: string }[] = [];

/** What a pot is called: Mine, Everyone, or its title. */
const placeName = (s: string): string => (s === "mine" ? tr("Mine") : s === "all" ? tr("Everyone") : (pots.find((p) => p.name === s)?.title ?? s));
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

// ---------- permissions

let access: PageAccess | undefined;
const can = (action: ItemAction) => !access || access.actions.includes(action);
const canMoveTo = (to: string) => can("items.move") && (!access || to === "mine" || to === "all" || access.moveTo.includes(to));
const noPermission: Record<ItemAction, string> = {
  "items.upload": tr("You don't have permission to upload files or images to this pot."),
  "items.createText": tr("You don't have permission to add text to this pot."),
  "items.archive": tr("You don't have permission to shelve items in this pot."),
  "items.restore": tr("You don't have permission to restore items in this pot."),
  "items.delete": tr("You don't have permission to delete items in this pot."),
  "items.move": tr("You don't have permission to move items from this pot."),
  "items.edit": tr("You don't have permission to change how items are displayed in this pot."),
  "items.read": tr("You don't have permission to read this pot."),
  "items.share": tr("You don't have permission to share items from this pot."),
};
const moveDenied = tr("You don't have permission to move items to this pot.");
const banner = $("permission-error");
function permissionError(reason: string): void {
  banner.hidden = false;
  $("permission-message").textContent = reason;
}
$("permission-dismiss").addEventListener("click", () => { banner.hidden = true; });

const tip = $("permission-tip");
function hideTip(): void {
  if (tip.matches(":popover-open")) tip.hidePopover();
}
document.addEventListener("pointerover", (e) => {
  const target = (e.target as Element).closest<HTMLElement>("[data-denied]");
  if (!target?.dataset.denied || e.pointerType === "touch") return;
  tip.textContent = target.dataset.denied;
  tip.showPopover();
  const r = target.getBoundingClientRect();
  const x = r.left + (r.width - tip.offsetWidth) / 2;
  tip.style.left = Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = (r.top > tip.offsetHeight + 16 ? r.top - tip.offsetHeight - 8 : r.bottom + 8) + "px";
});
document.addEventListener("pointerout", hideTip);
document.addEventListener("scroll", hideTip, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
document.addEventListener("pointerup", (e) => {
  const reason = (e.target as Element).closest<HTMLElement>("[data-denied]")?.dataset.denied;
  if (reason && e.pointerType === "touch") permissionError(reason);
});

function restrict<T extends HTMLElement>(control: T, reason?: string): T {
  if (control instanceof HTMLTextAreaElement) control.readOnly = Boolean(reason);
  else control.toggleAttribute("disabled", Boolean(reason));
  if (reason) {
    if (control.title) {
      control.dataset.originalTitle = control.title;
      control.removeAttribute("title");
    }
    control.dataset.denied = reason;
    control.setAttribute("aria-description", reason);
  } else {
    if (control.dataset.originalTitle) {
      control.title = control.dataset.originalTitle;
      delete control.dataset.originalTitle;
    }
    delete control.dataset.denied;
    control.removeAttribute("aria-description");
  }
  return control;
}

function setAccess(next?: PageAccess): void {
  if (JSON.stringify(next) === JSON.stringify(access)) return;
  if (access && !can("items.read") && next?.actions.includes("items.read")) banner.hidden = true;
  access = next;
  hideTip();
  const text = can("items.createText");
  restrict($("add"), can("items.upload") ? undefined : noPermission["items.upload"]);
  restrict(archiveAll, can("items.archive") ? undefined : noPermission["items.archive"]);
  restrict(box, text ? undefined : noPermission["items.createText"]);
  box.placeholder = text ? tr("Throw some pasta in the pot…") : noPermission["items.createText"];
  if (mic) restrict(mic, text ? undefined : noPermission["items.createText"]);
  updateSend();
}

// ---------- talking to the server

class PageError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    // The server says what went wrong in English; it is said here in the page's language.
    if (res.status === 403 && init?.method && init.method !== "GET") void load();
    throw new PageError(res.status, res.status === 401 ? tr("Your session expired. Sign in again.")
      : res.status === 403 ? tr("Your role doesn't allow this action in this pot.")
      : body?.error ? errorIn(lang, body.error) : res.status === 413 ? tr("that is too large") : tr("failed ({0})", res.status));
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
    empty.innerHTML = `${TWIRL}<small>${tr("Fetching from the pantry…")}</small>`;
    empty.hidden = false;
  }, 300);
  try {
    const got = await call<{ items: Item[]; access?: PageAccess }>(`/api/items${q}&access=1`);
    clearTimeout(slow);
    if (mine !== loads || wanted !== view) return;
    // What this page sent itself is already shown, or still on its way: only what came from elsewhere is news.
    const had = new Set(items.map((i) => i.id));
    if (told && view === "pad" && working === 0 && got.items.some((i) => !had.has(i.id))) arrived();
    setAccess(got.access);
    items = got.items;
    render();
  } catch (err) {
    clearTimeout(slow);
    if (mine !== loads || wanted !== view) return;
    if (err instanceof PageError && [401, 403, 404].includes(err.status)) {
      setAccess({ actions: [], moveTo: [] });
      items = [];
      render();
      permissionError(err.status === 403 ? noPermission["items.read"] : message(err));
    } else oops(message(err));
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
  $("dot").title = tr(on ? "Connected" : "Reconnecting");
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
  if (!can("items.createText")) return permissionError(noPermission["items.createText"]);
  banner.hidden = true;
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
    if (err instanceof PageError && err.status === 403) permissionError(noPermission["items.createText"]);
    else oops(tr("Not added: {0}", message(err)));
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
  if (!can("items.upload")) return permissionError(noPermission["items.upload"]);
  banner.hidden = true;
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
    if (err instanceof PageError && err.status === 403) permissionError(noPermission["items.upload"]);
    else oops(tr("Not added: {0}", message(err)));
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
    toast(tr(touch ? "Hold the box and choose Paste" : "Press ⌘V or Ctrl+V"));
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
    if (!any) toast(tr("Nothing on the clipboard to paste"));
  } catch (err) {
    // The person dismissed the browser's own question, or the browser refused.
    if (err instanceof DOMException && err.name === "NotAllowedError") return;
    oops(tr("Could not read the clipboard: {0}", message(err)));
  }
}

document.addEventListener("paste", (e) => {
  const data = e.clipboardData;
  if (!data) return;
  const target = e.target as HTMLElement | null;
  if (target === search) return;
  const files = [...data.files];
  // Words pasted into words already being typed join them, as in any text box.
  if (target === box && !box.readOnly && box.value !== "" && files.length === 0) return;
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
  const file = e.dataTransfer?.types.includes("Files");
  const action = file ? "items.upload" : "items.createText";
  $("drop").querySelector("span")!.textContent = can(action) ? tr("Drop it in the pot") : noPermission[action];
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
  updateSend();
}

function updateSend(): void {
  const has = box.value.trim() !== "";
  const blocked = !can("items.createText") && (has || !can("items.upload"));
  restrict(send, blocked ? noPermission["items.createText"] : undefined);
  const label = tr(has ? "Add" : "Paste from the clipboard");
  if (!blocked) send.title = label;
  send.setAttribute("aria-label", label);
}

/** The microphone beside the box, when saywhat is set up (see `dictation`). */
const mic = document.querySelector<TofuDictate>("tofu-dictate");

/** Whether words are still coming into the box from the microphone. */
const dictating = (): boolean => mic !== null && mic.state !== "idle";

function sendBox(): void {
  const text = box.value;
  // What is said is only ever sent by the person, once they have stopped the microphone.
  if (!text.trim() || dictating()) return;
  if (!can("items.createText")) return permissionError(noPermission["items.createText"]);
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
  if (dictating()) return;
  if (box.value.trim()) sendBox();
  else void pasteFromClipboard();
});

/**
 * Dictation, when the server says saywhat is set up: the microphone streams to pasta's own `/api/dictate`, which
 * passes it on to saywhat, and the words come back into the box. Without a source the microphone stays hidden,
 * as it does on a page that is not HTTPS.
 */
function dictation(on: boolean): void {
  if (!mic || !on) return;
  mic.source = saywhatSource({
    connect: () => ({ url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/dictate` }),
    worklet: "/dictate-worklet.js",
  });
}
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
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(tr("could not make a PNG")))), "image/png"),
    );
  })();
}

/** Tofu's copy, which also works where the page is served over plain http. A refusal is an error like any other. */
async function copyText(text: string): Promise<void> {
  if (!(await copy(text))) throw new Error(tr("this browser would not copy"));
}

/** Copies a thing: its text, its picture, or for any other file its address. Says what it copied. */
async function copyItem(item: Item): Promise<string> {
  if (item.stored === "text") {
    await copyText(item.text ?? "");
    return tr("Al dente");
  }
  if (item.mime.startsWith("image/") && item.mime !== "image/svg+xml" && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    // Safari wants the item made at once, in the press itself, with the picture to follow.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(item) })]);
    return tr("Al dente");
  }
  await copyText(new URL(rawUrl(item), location.href).href);
  return tr("Link copied");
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
      : url.then(copyText);
  made.then((got) => {
    item.slug = got.slug;
    render();
  }, () => {});
  Promise.all([url, copied]).then(
    ([u]) => {
      toast(tr("Copied {0}", u));
      button.classList.add("success");
      setTimeout(() => button.classList.remove("success"), 1200);
    },
    (err) => oops(tr("Not shared: {0}", message(err))),
  );
}

/** A new name for a thing's link, or none at all. */
async function renameLink(item: Item): Promise<void> {
  const wanted = await askText({
    title: tr("Name this link"),
    body: tr("Words joined by dashes. Leave it empty to take the link away."),
    value: item.slug ?? "",
    ok: tr("Save"),
    cancel: tr("Cancel"),
  });
  if (wanted === null || wanted.trim() === item.slug) return;
  call<{ item: Item }>(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: wanted.trim() || null }) }).then(
    (r) => {
      item.slug = r.item.slug;
      render();
      if (item.slug) void copyText(shareUrl(item)).then(() => toast(tr("Copied {0}", shareUrl(item))), () => toast(tr("Renamed to {0}", shareUrl(item))));
      else toast(tr("Link taken away"));
    },
    (err) => oops(message(err)),
  );
}

function copyWith(button: HTMLButtonElement, item: Item): void {
  const words = button.textContent;
  copyItem(item).then(
    (said) => {
      button.textContent = said;
      button.classList.add("success");
      setTimeout(() => {
        button.textContent = words;
        button.classList.remove("success");
      }, 1200);
    },
    (err) => oops(tr("Not copied: {0}", message(err))),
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
  if (s < 45) return tr("now");
  if (s < 3600) return tr("{0}m ago", Math.round(s / 60));
  if (s < 86400) return tr("{0}h ago", Math.round(s / 3600));
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(lang, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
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
    img.alt = item.name ?? tr("Pasted image");
    img.loading = "lazy";
    img.addEventListener("click", () => {
      $<HTMLImageElement>("viewer-img").src = img.src;
      $("viewer").hidden = false;
    });
    return img;
  }
  const row = el("div", "t-item filebox");
  const face = el("span", "t-tile");
  face.append(icon("file", 18));
  const name = el("span", "t-item-main");
  name.append(el("span", "t-item-title", item.name ?? tr("File")), el("span", "t-item-sub", `${item.mime} · ${size(item.size)}`));
  row.append(face, name);
  return row;
}

function act(words: string, cls: string, run: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = el("button", `t-btn ${cls}`.trim(), words);
  button.type = "button";
  button.addEventListener("click", () => run(button));
  return button;
}

async function change(path: string, method: string): Promise<void> {
  try {
    await call(path, { method });
  } catch (err) {
    if (err instanceof PageError && err.status === 403) return permissionError(message(err));
    oops(message(err));
  }
  await load();
}

function drop(id: string): void {
  items = items.filter((i) => i.id !== id);
  render();
}

/** How long ago, and a few facts. The time is in its own element, so it can be kept true without redrawing. */
function when(item: Item, facts: string): HTMLElement {
  const out = el("span", "t-card-meta when");
  out.append(el("span", "ago", ago(item.archived ?? item.created)), ` · ${facts}`);
  out.title = new Date(item.created).toLocaleString(lang);
  return out;
}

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
  const seg = el("div", "t-seg small");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", tr("Show"));
  for (const [words, wantsRaw] of [[tr("Preview"), false], [tr("Raw"), true]] as const) {
    const b = el("button", "", words);
    b.type = "button";
    b.setAttribute("aria-pressed", String(raw === wantsRaw));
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
  const bar = el("header", "t-bar full-bar");
  bar.append(
    el("span", "t-chip", KIND_NAME[found.kind]),
    when(item, `${size(item.size)}${item.name ? ` · ${item.name}` : ""}${drawn.lang ? ` · ${drawn.lang}` : ""}`),
  );
  if (canPreview(found)) bar.append(rawSwitch(item, raw));
  bar.append(
    act(tr("Copy"), "primary copy", (b) => copyWith(b, item)),
    act(tr("Done"), "", () => full.close()),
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

function card(item: Item): HTMLElement {
  const root = el("article", "t-card card");
  const head = el("header", "t-card-head");
  const body = el("div", "t-card-body");
  const acts = el("footer", "t-card-acts");
  const isText = item.stored === "text";
  let extra = "";

  if (isText) {
    const found = kindOf(item);
    const select = el("select", "t-chip kind");
    select.title = tr("Show as");
    select.setAttribute("aria-label", tr("Show as"));
    for (const k of KINDS) {
      const option = el("option", "", KIND_NAME[k]);
      option.value = k;
      option.selected = k === found.kind;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const show = select.value === found.guessed ? null : select.value;
      const draw = () => {
        rawIds.delete(item.id);
        item.show = show;
        render();
      };
      if (shared) return draw();
      select.disabled = true;
      void call(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ show }) })
        .then(draw, (err) => {
          select.value = found.kind;
          if (err instanceof PageError && err.status === 403) permissionError(noPermission["items.edit"]);
          else oops(message(err));
        }).finally(() => { select.disabled = false; });
    });
    head.append(restrict(select, shared || can("items.edit") ? undefined : noPermission["items.edit"]));

    const raw = canPreview(found) && rawIds.has(item.id);
    const drawn = textBody(item, found, raw);
    body.append(drawn.node);
    if (drawn.lang) extra = ` · ${drawn.lang}`;
    head.append(when(item, `${size(item.size)}${item.name ? ` · ${item.name}` : ""}${extra}`));
    if (canPreview(found)) head.append(rawSwitch(item, raw));
    const grow = act("", "icon small quiet grow", () => openFull(item.id));
    grow.title = tr("Full screen");
    grow.setAttribute("aria-label", tr("Full screen"));
    grow.append(icon("expand", 17));
    head.append(grow);
  } else {
    const image = item.mime.startsWith("image/");
    head.append(el("span", "t-chip", tr(image ? "Image" : "File")));
    head.append(when(item, `${size(item.size)}${image && item.name ? ` · ${item.name}` : ""}`));
    body.append(fileBody(item));
  }

  const isImage = !isText && item.mime.startsWith("image/");
  const copy = act(tr(isText || isImage ? "Copy" : "Copy link"), "primary copy", (b) => copyWith(b, item));
  const download = el("a", "t-btn", tr("Download"));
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
    const shareButton = act(tr("Share"), "share", (b) => share(b, item));
    shareButton.title = item.slug ? tr("Copy {0}", shareUrl(item)) : tr("Make a link to this and copy it");
    acts.append(restrict(shareButton, can("items.share") ? undefined : noPermission["items.share"]));
  }
  if (item.slug && space === "all") {
    // The link it has: a press renames it or takes it away.
    const chip = act(`/${item.slug}`, "small quiet slug", () => void renameLink(item));
    chip.title = tr("Rename the link, or take it away");
    head.querySelector(".when")?.after(restrict(chip, can("items.share") ? undefined : noPermission["items.share"]));
  }
  const shelve = item.archived === null;
  const action = shelve ? "items.archive" : "items.restore";
  const toggle = act(tr(shelve ? "Shelve" : "Restore"), "", (button) => {
    button.disabled = true;
    void change(`/api/items/${item.id}/${shelve ? "archive" : "restore"}`, "POST")
      .finally(() => { button.disabled = !can(action); });
  });
  acts.append(restrict(toggle, can(action) ? undefined : noPermission[action]));
  acts.append(el("span", "t-spacer"));
  if (known) {
    // To another of the person's scratchpads: their own, everybody's, or a pot they are in.
    const moveTo = (to: string): void => {
      if (!canMoveTo(to)) return permissionError(moveDenied);
      void call(`/api/items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ space: to }) }).then(() => {
        drop(item.id);
        toast(tr("Moved to {0}", placeName(to)));
      }).catch((err) => {
        if (err instanceof PageError && err.status === 403) return permissionError(message(err));
        oops(tr("Not moved: {0}", message(err)));
        void load();
      });
    };
    const places = ["mine", "all", ...pots.map((p) => p.name)].filter((s) => s !== space);
    // With only one other place it goes straight there; with pots, a menu of them.
    const only = places.length === 1 ? places[0]! : null;
    const move = act("", "icon quiet", () => {
      if (only) moveTo(only);
    });
    move.append(icon(only === "all" ? "users" : only === "mine" ? "user" : "swap", 19));
    move.title = only ? tr("Move to {0}", placeName(only)) : tr("Move to…");
    move.setAttribute("aria-label", move.title);
    acts.append(restrict(move, !can("items.move") ? noPermission["items.move"] : !places.some(canMoveTo) ? moveDenied : undefined));
    if (!only) {
      const menu = el("div", "t-menu");
      menu.id = `move-${item.id}`;
      menu.popover = "auto";
      menu.append(el("div", "t-menu-label", tr("Move to pot")));
      for (const to of places) {
        const entry = el("button", "t-menu-item", placeName(to));
        entry.type = "button";
        entry.addEventListener("click", () => moveTo(to));
        menu.append(restrict(entry, canMoveTo(to) ? undefined : moveDenied));
      }
      move.setAttribute("popovertarget", menu.id);
      acts.append(menu);
    }
  }
  // Deleting is for good, so it is asked about first.
  const bin = act("", "icon quiet", () => {
    void ask({ title: tr("Toss this pasta for good?"), body: tr("It cannot be brought back."), ok: tr("Toss"), cancel: tr("Cancel"), danger: true }).then((yes) => {
      if (!yes) return;
      void change(`/api/items/${item.id}`, "DELETE");
    });
  });
  bin.append(icon("delete", 18));
  if (isSending(item)) {
    // Not yet on the server: it can be read and copied, and nothing else.
    root.classList.add("sending");
    for (const b of [download, bin, ...acts.querySelectorAll<HTMLElement>("button:not(.copy)"), ...head.querySelectorAll<HTMLElement>("select, .grow")]) {
      b.setAttribute("inert", "");
      b.classList.add("wait");
    }
  }
  bin.title = tr("Toss this pasta");
  bin.setAttribute("aria-label", tr("Delete"));
  acts.append(restrict(bin, can("items.delete") ? undefined : noPermission["items.delete"]));

  root.append(head, body, acts);
  root.dataset.id = item.id;
  return root;
}

/** A long thing is cut short, with a button to see all of it. */
function clamp(root: HTMLElement, id: string): void {
  const body = root.querySelector<HTMLElement>(".t-card-body");
  if (!body || root.querySelector(".more") || body.querySelector(".shot")) return;
  if (openIds.has(id) || body.scrollHeight <= Math.min(innerHeight * 0.64, 620) + 60) return;
  body.classList.add("clamped");
  const more = act(tr("Show all"), "quiet more", () => {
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
  const rights = JSON.stringify(access);
  let before: Element | null = null;
  const all = shown();
  for (const item of all) {
    seen.add(item.id);
    const sig = `${rights}|${item.show}|${item.archived}|${item.slug}|${rawIds.has(item.id)}|${rich !== null}`;
    let have = cards.get(item.id);
    if (!have || have.sig !== sig) {
      const made = card(item);
      // A card rises into place when it is new: not when it is drawn again, or takes the place of one being sent.
      if (!settled.delete(item.id) && !have) made.classList.add("new");
      if (have) have.el.replaceWith(made);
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
          ? `${BOWL}<b>${tr("Nothing in the pot")}</b>${tr("Tap the blue button to paste what is on your clipboard, or + to add a photo or file.")}`
          : `${BOWL}<b>${tr("Nothing in the pot")}</b>${tr("Press <kbd>⌘V</kbd> anywhere to paste text, an image or a file, or drop one on the page.")}`
        : search.value.trim()
          ? `<b>${tr("No matches")}</b>${tr("No pasta in the pantry has those words.")}`
          : `<b>${tr("The pantry is empty")}</b>${tr("Pasta you shelve from the pot is kept here.")}`;
  }
  if (!all.length && !can("items.read")) empty.hidden = true;
  else if (!all.length && view === "pad" && (!can("items.upload") || !can("items.createText"))) {
    const hint = can("items.createText") ? tr("Type or paste text to add it here.")
      : can("items.upload") ? tr("Drop a file or photo here.") : tr("You can only read items in this pot.");
    empty.innerHTML = BOWL;
    empty.append(el("b", "", tr("Nothing in the pot")), hint);
  }
  drawFull();
}

function toTop(): void {
  requestAnimationFrame(() => {
    scroll.scrollTop = 0;
  });
}

/** Says what went wrong, in tofu's toast, for a little longer than good news stays. */
function oops(words: string): void {
  toast(words, { tone: "bad", ms: 4000 });
}

// ---------- the views: the scratchpad and the pantry

function show(next: View): void {
  view = next;
  items = [];
  for (const have of cards.values()) have.el.remove();
  cards.clear();
  app.classList.toggle("pad", view === "pad");
  for (const [id, on] of [["tab-pad", view === "pad"], ["tab-archive", view === "archive"]] as const) $(id).setAttribute("aria-selected", String(on));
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
// ---------- settings: the kit's, with Pasta's one page of its own before them

// The language: Auto (the browser's), English or Spanish. The choice is a cookie, so that the server draws the page
// in it from the first answer; choosing one draws the page again.
function languagePage(): Node {
  const chosen = chosenLang(document.cookie) ?? "auto";
  const seg = document.createElement("div");
  seg.className = "t-seg small";
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", tr("Language"));
  for (const [choice, name] of [["auto", tr("Auto")], ["en", "English"], ["es", "Español"]] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    if (choice !== "auto") b.lang = choice;
    b.setAttribute("aria-pressed", String(choice === chosen));
    b.addEventListener("click", () => {
      if (choice === chosen) return;
      document.cookie =
        choice === "auto" ? `${LANG_COOKIE}=; path=/; max-age=0; samesite=lax` : `${LANG_COOKIE}=${choice}; path=/; max-age=${60 * 60 * 24 * 3650}; samesite=lax`;
      location.reload();
    });
    seg.append(b);
  }
  const row = document.createElement("div");
  row.className = "t-row";
  const name = document.createElement("span");
  name.className = "t-row-main";
  name.textContent = tr("Language");
  row.append(name, seg);
  return settingsGroup(undefined, [row], tr("Auto follows this browser's language. The choice is kept in this browser."));
}

// The gear opens the settings. The theme, what is running, Administration and signing out are the kit's pages.
$("settings").addEventListener("click", async () => {
  try {
    const chosen = chosenLang(document.cookie);
    const sub = chosen === "es" ? "Español" : chosen === "en" ? "English" : tr("Auto");
    (await settings({ name: "Pasta", groups: [{ pages: [{ name: tr("Language"), icon: "chat", sub, draw: languagePage }] }] })).open();
  } catch {
    oops(errorIn(lang, "something went wrong"));
  }
});
// The kit's row for Administration leads to `./admin`, which from a pot's page (`/pot/<name>`) is not where
// Administration is. Until the kit names it from the top, the link is put right as it is pressed.
document.addEventListener(
  "click",
  (e) => {
    const link = (e.target as HTMLElement | null)?.closest?.("a");
    if (link?.getAttribute("href") === "./admin") link.setAttribute("href", "/admin");
  },
  true,
);
archiveAll.addEventListener("click", () => {
  archiveAll.disabled = true;
  void change(`/api/archive-all?space=${space}`, "POST").finally(() => { archiveAll.disabled = !can("items.archive"); });
});
let searchTimer = 0;
search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void load(), 150);
});
$("viewer").addEventListener("click", () => ($("viewer").hidden = true));

// Access may have changed in a separate administration window.
window.addEventListener("focus", () => { if (access) void load(); });
window.addEventListener("pageshow", (e) => { if (e.persisted) void load(); });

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

// The keyboard on a phone covers the bottom of the page: keep the paste box above it. (A dialog at the bottom of
// the screen stands on the keyboard by tofu's own doing.)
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
  type Boot = { access?: PageAccess; items: Item[]; partial: boolean; space?: string; pots?: { name: string; title: string }[]; me?: unknown; link?: string | null; dictate?: boolean };
  let boot = null as Boot | null;
  try {
    boot = JSON.parse($("boot").textContent ?? "") as Boot;
  } catch {}
  dictation(boot?.dictate === true);
  if (boot?.space) space = boot.space;
  if (Array.isArray(boot?.pots)) pots = boot.pots;
  if (boot?.link) linkBase = boot.link;
  known = Boolean(boot?.me);
  setAccess(boot?.access);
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
