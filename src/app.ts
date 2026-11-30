// The HTTP side: the page, the API it uses, and a few plain routes for curl and Shortcuts.
// There is no sign-in. It listens on localhost and is reached through `tailscale serve`, so being on the tailnet
// is the only key; see the README.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { COMMON, SLUG_MAX, Store, type Item } from "./store.ts";

const WEB = join(import.meta.dir, "web");

/** The most text the page itself carries for its first drawing; a fuller scratchpad is fetched for the rest. */
const BOOT_MAX = 256 * 1024;

/** Text larger than this is kept as a file: it is offered for download instead of being drawn in the page. */
const TEXT_MAX = 512 * 1024;

/** Types a browser may show in place when a raw link is opened; anything else is downloaded. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml|heic|heif|bmp)|application\/pdf|text\/plain|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm))$/;

/** A link's name: lowercase words and digits joined by single dashes. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Names the site already uses at its top level. */
const RESERVED = new Set(["all", "raw", "api", "index", "app", "icon", "manifest", "apple-touch-icon", "fonts"]);

/** What unnamed things' links are called. */
export const SHAPES = [
  "fusilli", "rigatoni", "orzo", "penne", "farfalle", "linguine", "orecchiette", "gnocchi", "ravioli", "tortellini",
  "conchiglie", "rotini", "ziti", "bucatini", "tagliatelle", "pappardelle", "cavatappi", "gemelli", "ditalini", "radiatori",
];
/** Names that say nothing about a thing: what a pasted picture or an unnamed file is called. */
const GENERIC = /^(?:image|img|screenshot|screen-shot|photo|file|blob|untitled|pasted|paste|clipboard|download|pasta)(?:-[a-z]?[0-9][a-z0-9-]*)?$|^[0-9-]+$/;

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

const SWAP =
  '<svg class="t-caret" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 4L3 8l4 4M3 8h13M17 12l4 4-4 4M21 16H8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

interface Who {
  login: string | null;
  name: string | null;
}

/**
 * Tofu's few lines that set the theme a person chose before the page is first drawn, without the comment at
 * their head. They are written into the page, and the page's policy names them by their hash, so that nothing
 * else written into a page can run.
 */
const THEME_EARLY = readFileSync(Bun.resolveSync("tofu/theme-early.js", WEB), "utf8").replace(/^\s*\/\*[\s\S]*?\*\//, "").trim();
const PAGE_POLICY =
  `default-src 'self'; script-src 'self' 'sha256-${new Bun.CryptoHasher("sha256").update(THEME_EARLY).digest("base64")}'; ` +
  "img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";

interface Asset {
  body: string | Uint8Array<ArrayBuffer>;
  /** The same, compressed; a font has none, being compressed already. */
  gzip: Uint8Array<ArrayBuffer> | null;
  type: string;
  etag: string;
}

/**
 * `publicUrl` is the full HTTPS address the page is served at. With it, a request that arrives under any other
 * name (the short `http://pasta/`) or over plain HTTP is sent on to it: browsers only let a page use the
 * clipboard over HTTPS, and the certificate is for the full name.
 *
 * `linkBase` is what a shared link starts with, such as `go/pasta` when a golink leads here; without it, links
 * start with the page's own address.
 */
export async function createApp(dataDir: string, publicUrl?: string, linkBase?: string): Promise<App> {
  const link = linkBase?.replace(/\/+$/, "") || null;
  const home = publicUrl ? new URL(publicUrl) : null;
  const store = new Store(dataDir);
  const assets = await buildAssets();

  /**
   * Who is asking. `tailscale serve` names the tailnet user behind each request in these headers, and removes
   * any a client sent itself. A device with no user (a tagged one), or a request from this machine that did not
   * come through Tailscale, has no login: it sees the common scratchpad only.
   */
  let unclaimed = true;
  function who(req: Request): Who {
    const login = req.headers.get("tailscale-user-login")?.trim().toLowerCase() || null;
    if (login && unclaimed) {
      // What was pasted before there were private scratchpads goes to the first person who can be named.
      store.claim(login);
      unclaimed = false;
    }
    return { login, name: login ? words(req.headers.get("tailscale-user-name")) || login : null };
  }

  /** The owner a request means: the person's own scratchpad unless it asks for the common one or has no login. */
  function ownerFor(me: Who, space: string | null): string {
    return space === "all" || !me.login ? COMMON : me.login;
  }

  function mayTouch(me: Who, item: Item): boolean {
    return item.owner === COMMON || item.owner === me.login;
  }

  // Everyone with the page open, and who they are: told to look again when something they can see changes.
  const listeners = new Map<ReadableStreamDefaultController<Uint8Array>, string | null>();
  const encoder = new TextEncoder();
  function send(chunk: Uint8Array, owner: string | null): void {
    for (const [c, login] of listeners) {
      if (owner !== null && owner !== COMMON && owner !== login) continue;
      try {
        c.enqueue(chunk);
      } catch {
        listeners.delete(c);
      }
    }
  }
  function changed(...owners: string[]): void {
    const chunk = encoder.encode("event: change\ndata: {}\n\n");
    for (const owner of new Set(owners)) send(chunk, owner);
  }
  const beat = setInterval(() => send(encoder.encode(": beat\n\n"), null), 20_000);

  function events(me: Who): Response {
    let mine: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        mine = c;
        listeners.set(c, me.login);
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
  const template = assets.get("/index.html")!.body as string;
  function page(me: Who, owner: string): Asset {
    const all = store.scratchpad(owner);
    const items: Item[] = [];
    let weight = 0;
    for (const item of all) {
      weight += item.text?.length ?? 0;
      if (items.length > 0 && weight > BOOT_MAX) break;
      items.push(item);
    }
    const boot = bootJson({ items, partial: items.length < all.length, space: owner === COMMON ? "all" : "mine", me: me.login ? me : null, link });
    const first = all[0];
    const preload = first && first.stored === "file" && first.mime.startsWith("image/") ? `<link rel="preload" as="image" href="/api/items/${first.id}/raw">\n` : "";
    // The name in the top bar. For a person with a login it is also the switch between their own and the common one.
    const dot = liveMark(false);
    const common = owner === COMMON;
    const top = me.login
      ? `<a class="t-brand who switch" href="${common ? "/" : "/all"}" title="${common ? "Everyone's scratchpad. Switch to yours" : "Your scratchpad. Switch to everyone's"}">${dot}<span class="t-brand-name">${common ? "Everyone" : "Mine"}</span>${SWAP}</a>`
      : `<span class="t-brand who">${dot}<span class="t-brand-name">Pasta</span></span>`;
    const html = template
      .replace("__BOOT__", () => boot)
      .replace("__PRELOAD__", preload)
      .replace("__WHO__", top)
      .replace("__TITLE__", me.login && common ? "Pasta · Everyone" : "Pasta");
    return make(html, "text/html; charset=utf-8");
  }

  /** One linked thing, on a page of its own: it can be read, copied and downloaded, and nothing else. */
  function sharedPage(item: Item): Asset {
    const boot = bootJson({ items: [item], partial: false, shared: true, link });
    const preload = item.stored === "file" && item.mime.startsWith("image/") ? `<link rel="preload" as="image" href="/${item.slug}/raw">\n` : "";
    const html = template
      .replace('class="app pad"', 'class="app pad shared"')
      .replace("__BOOT__", () => boot)
      .replace("__PRELOAD__", preload)
      .replace("__WHO__", `<a class="t-brand who" href="/">${liveMark(true)}<span class="t-brand-name">Pasta</span></a>`)
      .replace("__TITLE__", () => escapeHtml(`${item.name ?? item.slug} · Pasta`));
    return make(html, "text/html; charset=utf-8");
  }

  /** The name a thing's link is given when none is asked for: from its file name or its first words. */
  function suggestSlug(item: Item): string {
    let words = item.name ? item.name.replace(/\.[a-z0-9]{1,5}$/i, "") : "";
    if (!words && item.text) {
      const first = item.text.trim().split(/\r?\n/)[0] ?? "";
      try {
        const url = new URL(first.trim());
        words = `${url.hostname.replace(/^www\./, "")} ${url.pathname}`;
      } catch {
        words = first.replace(/^[#>*\-\s]+/, "");
      }
    }
    let slug = kebab(words).split("-").slice(0, 6).join("-").slice(0, 40).replace(/-+$/, "");
    // With no words worth saying (a pasted picture is `image.png`), a pasta shape and a number: `fusilli-417`.
    if (!slug || GENERIC.test(slug)) {
      for (let i = 0; i < 20; i++) {
        const shape = `${SHAPES[Math.floor(Math.random() * SHAPES.length)]}-${2 + Math.floor(Math.random() * 998)}`;
        if (!store.bySlug(shape)) return shape;
      }
      slug = SHAPES[0]!;
    }
    if (RESERVED.has(slug)) slug = `${slug}-paste`;
    return store.freeSlug(slug, item.id);
  }

  /** Takes whatever was sent and keeps it: text as text, anything else as a file. */
  async function takeOne(owner: string, bytes: Uint8Array, mime: string, name: string | null): Promise<Item> {
    const type = (mime.split(";")[0] ?? "").trim().toLowerCase() || "application/octet-stream";
    const text = type.startsWith("image/") ? null : asText(bytes);
    if (text !== null) return store.addText(owner, text, name, type.startsWith("text/") || type === "application/json" ? type : "text/plain");
    return store.addFile(owner, bytes, type, name);
  }

  async function take(owner: string, req: Request, url: URL, nameFromPath: string | null = null): Promise<Item[]> {
    const type = req.headers.get("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const form = await req.formData();
      const made: Item[] = [];
      for (const [, value] of form) {
        if (typeof value === "string") {
          if (value.length > 0) made.push(await takeOne(owner, encoder.encode(value), "text/plain", null));
        } else if (value.size > 0) {
          made.push(await takeOne(owner, new Uint8Array(await value.arrayBuffer()), value.type, value.name || null));
        }
      }
      return made;
    }
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) return [];
    const name = nameFromPath ?? url.searchParams.get("name") ?? req.headers.get("x-filename");
    // curl sends a piped body as a form unless told otherwise: what it is comes from the bytes, not the label.
    const mime = type.startsWith("application/x-www-form-urlencoded") ? "" : type;
    return [await takeOne(owner, bytes, mime, name ? cleanName(name) : null)];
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
    const me = who(req);
    if (path === "/api/events" && method === "GET") return events(me);
    if (path === "/api/me" && method === "GET") return json(me);
    const owner = ownerFor(me, url.searchParams.get("space"));

    if (path === "/api/items") {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "1";
        const items = archived ? store.archive(owner, url.searchParams.get("q")?.trim() ?? "") : store.scratchpad(owner);
        return json({ items });
      }
      if (method === "POST") {
        const made = await take(owner, req, url);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed(owner);
        return json({ items: made }, 201);
      }
    }

    if (path === "/api/archive-all" && method === "POST") {
      const n = store.archiveAll(owner);
      if (n) changed(owner);
      return json({ archived: n });
    }

    const m = /^\/api\/items\/([a-z0-9]+)(?:\/(raw|archive|restore))?$/.exec(path);
    if (m) {
      const id = m[1]!;
      const action = m[2];
      const item = store.get(id);
      // Another person's thing is, to this one, not there at all.
      if (!item || !mayTouch(me, item)) return fail(404, "no such pasta");
      if (action === "raw" && (method === "GET" || method === "HEAD")) return raw(item, url.searchParams.has("download"));
      if ((action === "archive" || action === "restore") && method === "POST") {
        store.setArchived(id, action === "archive");
        changed(item.owner);
        return json({ item: store.get(id) });
      }
      if (!action && method === "GET") return json({ item });
      if (!action && method === "DELETE") {
        store.remove(id);
        changed(item.owner);
        return json({ deleted: id });
      }
      if (!action && method === "PATCH") {
        const body = (await req.json().catch(() => null)) as { show?: unknown; space?: unknown; slug?: unknown } | null;
        if (body && "slug" in body) {
          // `true` for a name made from the thing itself, a string for a chosen one, null to take the link away.
          let slug: string | null;
          if (body.slug === null) slug = null;
          else if (body.slug === true) slug = item.slug ?? suggestSlug(item);
          else if (typeof body.slug === "string") {
            slug = kebab(body.slug);
            if (!slug || slug.length > SLUG_MAX || !SLUG.test(slug)) return fail(400, `a link name is words and digits joined by dashes, at most ${SLUG_MAX} long`);
            if (RESERVED.has(slug)) return fail(400, `“${slug}” is taken by pasta itself`);
          } else return fail(400, "bad `slug`");
          // Only what is on everybody's scratchpad can be shared: a person's own stays theirs.
          if (slug && item.owner !== COMMON) return fail(400, "only pasta on Everyone's scratchpad can have a link");
          if (!store.setSlug(id, slug)) return fail(409, `“${slug}” is already the link of another pasta`);
          changed(item.owner);
          return json({ item: store.get(id) });
        }
        if (body && "space" in body) {
          // Moving a thing between the person's own scratchpad and the common one.
          if (body.space !== "all" && body.space !== "mine") return fail(400, "bad `space`");
          if (body.space === "mine" && !me.login) return fail(400, "there is no scratchpad of your own without a Tailscale login");
          const to = ownerFor(me, body.space);
          store.setOwner(id, to);
          // Taken to a person's own scratchpad, a thing's link ends.
          if (to !== COMMON) store.setSlug(id, null);
          changed(item.owner, to);
          return json({ item: store.get(id) });
        }
        const show = body?.show;
        if (show !== null && (typeof show !== "string" || !/^[a-z]{1,16}$/.test(show))) return fail(400, "bad `show`");
        store.setShow(id, show);
        changed(item.owner);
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
        // The person's own scratchpad at `/`, the common one at `/all`.
        if (path === "/" || path === "/all") {
          const me = who(req);
          return asset(req, page(me, ownerFor(me, path === "/all" ? "all" : "mine")), "private, no-cache");
        }
        const a = assets.get(path);
        // The script's later pieces and the fonts are named by what is in them, and the first piece by `?v=`: all
        // can be kept for good.
        if (a) return asset(req, a, url.searchParams.has("v") || /^\/(chunk-|fonts\/)/.test(path) ? "public, max-age=31536000, immutable" : "no-cache");
        // For a terminal: `curl https://pasta…/raw` prints the newest thing on the scratchpad (`/all/raw`, the common one).
        if (path === "/raw" || path === "/all/raw") {
          const item = store.latest(ownerFor(who(req), path === "/raw" ? "mine" : "all"));
          return item ? raw(item, false) : fail(404, "the scratchpad is empty");
        }
        // A shared link, `/<slug>`, to one thing on everybody's scratchpad (or in its archive).
        // A browser gets a page; a terminal, and `/<slug>/raw`, get the thing itself.
        const linked = /^\/([A-Za-z0-9-]{1,80})(\/raw)?\/?$/.exec(path);
        if (linked) {
          const item = store.bySlug(linked[1]!.toLowerCase());
          if (!item || item.owner !== COMMON) return fail(404, "no such link");
          const browser = /\btext\/html\b/.test(req.headers.get("accept") ?? "");
          if (linked[2] || !browser) return raw(item, url.searchParams.has("download"));
          return asset(req, sharedPage(item), "private, no-cache");
        }
      }
      // For a terminal: `… | curl --data-binary @- https://pasta…/` and `curl -T file https://pasta…/`;
      // `…/all` and `…/all/` for the common scratchpad.
      const put = method === "PUT" ? /^\/(all\/)?([^/]+)$/.exec(path) : null;
      if ((method === "POST" && (path === "/" || path === "/all")) || put) {
        const owner = ownerFor(who(req), path === "/all" || put?.[1] ? "all" : "mine");
        const name = put ? cleanName(decodeURIComponent(put[2]!)) : null;
        const made = await take(owner, req, url, name);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed(owner);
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
      for (const c of listeners.keys()) {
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
  const css = await buildStyles(assets);
  hasher.update(css);
  const version = hasher.digest("hex").slice(0, 12);
  // The font most words are in is asked for at once, not when the styles are first found to need it.
  const words = [...assets.keys()].find((path) => /^\/fonts\/nunito-latin-wght-normal-/.test(path));
  const html = (await Bun.file(join(WEB, "index.html")).text())
    .replaceAll("__V__", version)
    .replace("__EARLY__", () => THEME_EARLY)
    .replace("__FONT__", words ? `<link rel="preload" as="font" type="font/woff2" href="${words}" crossorigin>\n` : "")
    .replace("__CSS__", () => css);
  assets.set("/index.html", make(html, "text/html; charset=utf-8"));
  assets.set("/icon.svg", make(await Bun.file(join(WEB, "icon.svg")).text(), "image/svg+xml"));
  // An iPhone's home screen cannot draw an SVG: it wants a square PNG, and rounds the corners itself.
  assets.set("/apple-touch-icon.png", make(await Bun.file(join(WEB, "apple-touch-icon.png")).bytes(), "image/png"));
  assets.set("/manifest.webmanifest", make(await Bun.file(join(WEB, "manifest.webmanifest")).text(), "application/manifest+json"));
  return assets;
}

/**
 * The page's styles as one sheet: tofu's, which app.css imports, and pasta's own after them. Tofu's fonts are
 * files beside its styles. They are left out of the sheet (Bun would otherwise write every one of them into it,
 * a third of a megabyte), served from memory under `/fonts/`, each named by what is in it, and the sheet is
 * made to point at them there.
 */
async function buildStyles(assets: Map<string, Asset>): Promise<string> {
  const built = await Bun.build({ entrypoints: [join(WEB, "app.css")], minify: true, external: ["*.woff2"] });
  const sheet = built.outputs.find((out) => out.path.endsWith(".css"));
  if (!built.success || !sheet) throw new AggregateError(built.logs, "the page's styles did not build");
  const font = /url\(\s*["']?\.\/fonts\/([a-z0-9-]+)\.woff2["']?\s*\)/g;
  const css = await sheet.text();
  const served = new Map<string, string>();
  for (const [, name] of css.matchAll(font)) {
    if (served.has(name!)) continue;
    const bytes = await Bun.file(Bun.resolveSync(`tofu/fonts/${name}.woff2`, WEB)).bytes();
    const path = `/fonts/${name}-${Bun.hash(bytes).toString(36)}.woff2`;
    assets.set(path, make(bytes, "font/woff2", false));
    served.set(name!, path);
  }
  const pointed = css.replace(font, (_, name: string) => `url(${served.get(name)})`);
  // The page is served at `/`, `/all` and `/<link>/`: an address in its styles that leans on the page's own would
  // lead nowhere.
  if (/url\(\s*["']?\.{1,2}\//.test(pointed)) throw new Error("the page's styles point at a file that is not served");
  return pointed;
}

function make(body: string | Uint8Array<ArrayBuffer>, type: string, squeeze = true): Asset {
  return { body, gzip: squeeze ? Bun.gzipSync(body) : null, type, etag: `"${Bun.hash(body).toString(36)}"` };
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
  if (a.type.startsWith("text/html")) headers.set("content-security-policy", PAGE_POLICY);
  if (req.headers.get("if-none-match") === a.etag) return new Response(null, { status: 304, headers });
  if (a.gzip && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
    headers.set("content-encoding", "gzip");
    return new Response(a.gzip, { headers });
  }
  return new Response(a.body, { headers });
}

/**
 * The light beside the name: the clipboard from the icon. Each noodle is a strand two humps longer than the line,
 * slid along under a rounded window so that it seems to ripple in place (see `.wave` in app.css). Its colours are
 * pasta's own, given in app.css.
 */
function liveMark(on: boolean): string {
  const noodles = [
    [229, 144],
    [283, 144],
    [337, 72],
  ]
    .map(([y, len], i) => {
      // Starts two humps (144) before the line, so that it covers the window wherever the slide has it.
      let d = `M40 ${y}q18-18 36 0`;
      for (let k = 1; k < (len! + 180) / 36; k++) d += "t36 0";
      return `<clipPath id="noodle${i}"><rect x="172" y="${y! - 24}" width="${len! + 24}" height="48" rx="22"/></clipPath><g clip-path="url(#noodle${i})"><path class="wave" d="${d}"/></g>`;
    })
    .join("");
  return (
    `<span class="dot${on ? " on" : ""}" id="dot" title="${on ? "Connected" : "Connecting"}"><svg class="mark" viewBox="128 88 256 340" aria-hidden="true"><g class="mark-all">` +
    `<rect class="board" x="136" y="124" width="240" height="296" rx="44"/><rect class="clip" x="200" y="96" width="112" height="64" rx="24"/>` +
    `${noodles}<circle class="sauce" cx="318" cy="340" r="16"/></g></svg></span>`
  );
}

/** Data for the page, safe to put inside its `<script>`. */
function bootJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Any words as a link's name: `Notes for Tuesday!` becomes `notes-for-tuesday`. */
export function kebab(words: string): string {
  return words
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

/** A header's words. Tailscale sends a name with letters outside ASCII in the mail-header encoding. */
function words(value: string | null): string {
  if (!value) return "";
  return value
    .replace(/=\?utf-8\?q\?(.*?)\?=/gi, (_, q: string) => {
      try {
        return decodeURIComponent(q.replace(/_/g, " ").replace(/%/g, "%25").replace(/=([0-9a-f]{2})/gi, "%$1"));
      } catch {
        return q;
      }
    })
    .trim()
    .slice(0, 100);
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
