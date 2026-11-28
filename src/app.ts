// The HTTP side: the page, the API it uses, and a few plain routes for curl and Shortcuts.
// There is no sign-in. It listens on localhost and is reached through `tailscale serve`, so being on the tailnet
// is the only key; see the README.
import { basename, join } from "node:path";
import { Store, type Item } from "./store.ts";

const WEB = join(import.meta.dir, "web");

/** The most text the page itself carries for its first drawing; a fuller scratchpad is fetched for the rest. */
const BOOT_MAX = 256 * 1024;

/** Text larger than this is kept as a file: it is offered for download instead of being drawn in the page. */
const TEXT_MAX = 512 * 1024;

/** Types a browser may show in place when a raw link is opened; anything else is downloaded. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml|heic|heif|bmp)|application\/pdf|text\/plain|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm))$/;

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/heic": "heic",
  "application/pdf": "pdf",
  "application/json": "json",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/html": "html",
  "text/csv": "csv",
};

export interface App {
  fetch(req: Request, server?: { timeout(req: Request, seconds: number): void }): Promise<Response>;
  close(): void;
  store: Store;
}

interface Asset {
  body: string;
  gzip: Uint8Array<ArrayBuffer>;
  type: string;
  etag: string;
}

/**
 * `publicUrl` is the full HTTPS address the page is served at. With it, a request that arrives under any other
 * name (the short `http://pasta/`) or over plain HTTP is sent on to it: browsers only let a page use the
 * clipboard over HTTPS, and the certificate is for the full name.
 */
export async function createApp(dataDir: string, publicUrl?: string): Promise<App> {
  const home = publicUrl ? new URL(publicUrl) : null;
  const store = new Store(dataDir);
  const assets = await buildAssets();

  // Everyone with the page open: told to look again whenever anything changes.
  const listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  function changed(): void {
    const chunk = encoder.encode("event: change\ndata: {}\n\n");
    for (const c of listeners) {
      try {
        c.enqueue(chunk);
      } catch {
        listeners.delete(c);
      }
    }
  }
  const beat = setInterval(() => {
    const chunk = encoder.encode(": beat\n\n");
    for (const c of listeners) {
      try {
        c.enqueue(chunk);
      } catch {
        listeners.delete(c);
      }
    }
  }, 20_000);

  function events(): Response {
    let mine: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        mine = c;
        listeners.add(c);
        c.enqueue(encoder.encode("retry: 2000\n\n"));
      },
      cancel() {
        listeners.delete(mine);
      },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" },
    });
  }

  /**
   * The page, with the scratchpad already in it: the newest thing is drawn, and can be copied, without the page
   * asking for anything more. If the newest is a picture, the browser is told to start fetching it at once.
   */
  const template = assets.get("/index.html")!.body;
  function page(): Asset {
    const all = store.scratchpad();
    const items: Item[] = [];
    let weight = 0;
    for (const item of all) {
      weight += item.text?.length ?? 0;
      if (items.length > 0 && weight > BOOT_MAX) break;
      items.push(item);
    }
    const boot = JSON.stringify({ items, partial: items.length < all.length }).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const first = all[0];
    const preload = first && first.stored === "file" && first.mime.startsWith("image/") ? `<link rel="preload" as="image" href="/api/items/${first.id}/raw">\n` : "";
    return make(template.replace("__BOOT__", () => boot).replace("__PRELOAD__", preload), "text/html; charset=utf-8");
  }

  /** Takes whatever was sent and keeps it: text as text, anything else as a file. */
  async function takeOne(bytes: Uint8Array, mime: string, name: string | null): Promise<Item> {
    const type = (mime.split(";")[0] ?? "").trim().toLowerCase() || "application/octet-stream";
    const text = type.startsWith("image/") ? null : asText(bytes);
    if (text !== null) return store.addText(text, name, type.startsWith("text/") || type === "application/json" ? type : "text/plain");
    return store.addFile(bytes, type, name);
  }

  async function take(req: Request, url: URL, nameFromPath: string | null = null): Promise<Item[]> {
    const type = req.headers.get("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const form = await req.formData();
      const made: Item[] = [];
      for (const [, value] of form) {
        if (typeof value === "string") {
          if (value.length > 0) made.push(await takeOne(encoder.encode(value), "text/plain", null));
        } else if (value.size > 0) {
          made.push(await takeOne(new Uint8Array(await value.arrayBuffer()), value.type, value.name || null));
        }
      }
      return made;
    }
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) return [];
    const name = nameFromPath ?? url.searchParams.get("name") ?? req.headers.get("x-filename");
    // curl sends a piped body as a form unless told otherwise: what it is comes from the bytes, not the label.
    const mime = type.startsWith("application/x-www-form-urlencoded") ? "" : type;
    return [await takeOne(bytes, mime, name ? cleanName(name) : null)];
  }

  function raw(item: Item, download: boolean): Response {
    const headers = new Headers({
      "x-content-type-options": "nosniff",
      // Whatever was pasted is never run as a page of this site.
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, max-age=31536000, immutable",
    });
    const inline = !download && (item.stored === "text" || INLINE.test(item.mime));
    headers.set("content-disposition", `${inline ? "inline" : "attachment"}; ${dispositionName(fileName(item))}`);
    if (item.stored === "text") {
      headers.set("content-type", "text/plain; charset=utf-8");
      return new Response(item.text ?? "", { headers });
    }
    headers.set("content-type", inline || download ? item.mime : "application/octet-stream");
    return new Response(Bun.file(store.blobPath(item.id)), { headers });
  }

  async function api(req: Request, url: URL, path: string): Promise<Response> {
    const method = req.method;
    if (path === "/api/events" && method === "GET") return events();

    if (path === "/api/items") {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "1";
        const items = archived ? store.archive(url.searchParams.get("q")?.trim() ?? "") : store.scratchpad();
        return json({ items });
      }
      if (method === "POST") {
        const made = await take(req, url);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed();
        return json({ items: made }, 201);
      }
    }

    if (path === "/api/archive-all" && method === "POST") {
      const n = store.archiveAll();
      if (n) changed();
      return json({ archived: n });
    }

    const m = /^\/api\/items\/([a-z0-9]+)(?:\/(raw|archive|restore))?$/.exec(path);
    if (m) {
      const id = m[1]!;
      const action = m[2];
      const item = store.get(id);
      if (!item) return fail(404, "no such item");
      if (action === "raw" && (method === "GET" || method === "HEAD")) return raw(item, url.searchParams.has("download"));
      if ((action === "archive" || action === "restore") && method === "POST") {
        store.setArchived(id, action === "archive");
        changed();
        return json({ item: store.get(id) });
      }
      if (!action && method === "GET") return json({ item });
      if (!action && method === "DELETE") {
        store.remove(id);
        changed();
        return json({ deleted: id });
      }
      if (!action && method === "PATCH") {
        const body = (await req.json().catch(() => null)) as { show?: unknown } | null;
        const show = body?.show;
        if (show !== null && (typeof show !== "string" || !/^[a-z]{1,16}$/.test(show))) return fail(400, "bad `show`");
        store.setShow(id, show);
        changed();
        return json({ item: store.get(id) });
      }
    }
    return fail(404, "not found");
  }

  async function fetch(req: Request, server?: { timeout(req: Request, seconds: number): void }): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // Tailscale Funnel would put this on the public internet. Never.
    if (req.headers.has("tailscale-funnel-request")) return fail(403, "never served over Tailscale Funnel");
    if (home) {
      const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host).toLowerCase();
      const name = host.replace(/:\d+$/, "");
      const local = name === "127.0.0.1" || name === "localhost" || name === "[::1]";
      if (!local && (host !== home.host || req.headers.get("x-forwarded-proto") === "http")) {
        return new Response(null, { status: 308, headers: { location: home.origin + path + url.search, "cache-control": "no-store" } });
      }
    }
    // Another site open in the same browser must not be able to paste, archive or delete here.
    if (method !== "GET" && method !== "HEAD" && !sameSite(req)) return fail(403, "cross-site request refused");

    try {
      if (path === "/api/events") server?.timeout(req, 0);
      if (path.startsWith("/api/")) return await api(req, url, path);

      if (method === "GET" || method === "HEAD") {
        if (path === "/") return asset(req, page(), "no-cache");
        const a = assets.get(path);
        // The script's later pieces are named by what is in them, and the first by `?v=`: both can be kept for good.
        if (a) return asset(req, a, url.searchParams.has("v") || path.startsWith("/chunk-") ? "public, max-age=31536000, immutable" : "no-cache");
        // For a terminal: `curl https://pasta…/raw` prints the newest thing on the scratchpad.
        if (path === "/raw") {
          const item = store.latest();
          return item ? raw(item, false) : fail(404, "the scratchpad is empty");
        }
      }
      // For a terminal: `… | curl --data-binary @- https://pasta…/` and `curl -T file https://pasta…/`.
      if ((method === "POST" && path === "/") || (method === "PUT" && /^\/[^/]+$/.test(path))) {
        const name = method === "PUT" ? cleanName(decodeURIComponent(path.slice(1))) : null;
        const made = await take(req, url, name);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed();
        const base = `${req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${req.headers.get("host") ?? url.host}`;
        return new Response(made.map((i) => `${base}/api/items/${i.id}/raw\n`).join(""), { status: 201 });
      }
      return fail(404, "not found");
    } catch (err) {
      console.error(err);
      return fail(500, "something went wrong");
    }
  }

  return {
    fetch,
    store,
    close() {
      clearInterval(beat);
      for (const c of listeners) {
        try {
          c.close();
        } catch {}
      }
      listeners.clear();
      store.close();
    },
  };
}

/**
 * The page's files, made once, at start. The page itself carries its styles, so the paste box is drawn from the
 * first answer alone. The script is bundled from TypeScript in pieces: a small one that makes the page work, and
 * the Markdown and code-colouring libraries, which the page fetches afterwards.
 */
async function buildAssets(): Promise<Map<string, Asset>> {
  const built = await Bun.build({ entrypoints: [join(WEB, "app.ts")], target: "browser", format: "esm", splitting: true, minify: true });
  if (!built.success) throw new AggregateError(built.logs, "the page's script did not build");
  const assets = new Map<string, Asset>();
  const hasher = new Bun.CryptoHasher("sha1");
  for (const out of built.outputs) {
    const js = await out.text();
    hasher.update(js);
    assets.set(out.kind === "entry-point" ? "/app.js" : `/${basename(out.path)}`, make(js, "text/javascript; charset=utf-8"));
  }
  const css = await Bun.file(join(WEB, "app.css")).text();
  hasher.update(css);
  const version = hasher.digest("hex").slice(0, 12);
  const html = (await Bun.file(join(WEB, "index.html")).text()).replaceAll("__V__", version).replace("__CSS__", () => css);
  assets.set("/index.html", make(html, "text/html; charset=utf-8"));
  assets.set("/icon.svg", make(await Bun.file(join(WEB, "icon.svg")).text(), "image/svg+xml"));
  assets.set("/manifest.webmanifest", make(await Bun.file(join(WEB, "manifest.webmanifest")).text(), "application/manifest+json"));
  return assets;
}

function make(body: string, type: string): Asset {
  return { body, gzip: Bun.gzipSync(body), type, etag: `"${Bun.hash(body).toString(36)}"` };
}

/** A file of the page: unchanged since last time is answered with 304, and it travels compressed. */
function asset(req: Request, a: Asset, cache: string): Response {
  const headers = new Headers({
    "content-type": a.type,
    "cache-control": cache,
    etag: a.etag,
    vary: "accept-encoding",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  if (a.type.startsWith("text/html")) {
    headers.set(
      "content-security-policy",
      "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    );
  }
  if (req.headers.get("if-none-match") === a.etag) return new Response(null, { status: 304, headers });
  if (/\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
    headers.set("content-encoding", "gzip");
    return new Response(a.gzip, { headers });
  }
  return new Response(a.body, { headers });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function fail(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}

/** True for the page's own requests and for anything that is not a browser (curl, a Shortcut). */
function sameSite(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.get("host") || host === req.headers.get("x-forwarded-host");
  } catch {
    return false;
  }
}

/** The bytes as text, when they are text: small enough, valid UTF-8, and nothing a text file would not hold. */
function asText(bytes: Uint8Array): string | null {
  if (bytes.length > TEXT_MAX) return null;
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 200) || "file";
}

export function fileName(item: Item): string {
  if (item.name) return item.name;
  return `pasta-${item.id.slice(0, 6)}.${EXT[item.mime] ?? (item.stored === "text" ? "txt" : "bin")}`;
}

function dispositionName(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
