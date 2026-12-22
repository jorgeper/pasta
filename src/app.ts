// The HTTP side, on the page port spacemonkey opens: the page, written here for its first drawing, the API the
// page and Shortcuts use, and a few plain routes for curl. What each of them does is a method in methods.ts;
// only an upload and a download, which a call cannot carry, are done here.
// Who is looking at the page is the kit's to say, from the network Pasta is set up on; nothing here signs anyone in.
import { basename, join } from "node:path";
import { type AppDef, type Caller, type Core, RpcError, type RouteCtx } from "spacemonkey";
import { bundleCss, iconSvg, themeEarly } from "tofu/server";
import { WORKLET_FILE } from "saywhat/web";
import pkg from "../package.json" with { type: "json" };
import { relay } from "./dictate.ts";
import { enablePersonalPots, guard, pageAccess, permissions } from "./access.ts";
import { asText, cleanName, fileName, methods, Pasta, type Settings, type Who } from "./methods.ts";
import { COMMON, type Item, potOf, pots, type Store, tables } from "./store.ts";
import { type Lang, langFor, t } from "./i18n.ts";
import { PORT } from "./settings.ts";

export { SHAPES } from "./methods.ts";

const WEB = join(import.meta.dir, "web");

// The icons and the manifest: a tab and a home screen ask for them before anyone is signed in.
const ICON_FILES = new Map([
  ["/manifest.webmanifest", "application/manifest+json"],
  ["/icon.svg", "image/svg+xml"],
  ["/favicon.ico", "image/x-icon"],
  ["/apple-touch-icon.png", "image/png"],
  ["/icon-192.png", "image/png"],
  ["/icon-512.png", "image/png"],
  ["/icon-maskable.png", "image/png"],
]);
/** The most text the page itself carries for its first drawing; a fuller scratchpad is fetched for the rest. */
const BOOT_MAX = 256 * 1024;

/** Types a browser may show in place when a raw link is opened; anything else is downloaded. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml|heic|heif|bmp)|application\/pdf|text\/plain|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm))$/;

const SWAP = `<tofu-icon class="t-caret" name="swap" size="14">${iconSvg("swap")}</tofu-icon>`;

/**
 * The microphone beside the paste box, on a page of a pot when saywhat is set up. What is said goes into the box.
 * While it records, a soft blob wobbles behind it as speech is heard.
 */
const MIC = '<tofu-dictate for="box" size="small" effect="blob" class="mic"></tofu-dictate>';

/** What a failed call is answered with, by the kind of failure. */
const STATUS: Record<string, number> = { invalid: 400, not_found: 404, taken: 409, forbidden: 403 };

interface Asset {
  body: string | Uint8Array<ArrayBuffer>;
  /** The same, compressed; a font has none, being compressed already. */
  gzip: Uint8Array<ArrayBuffer> | null;
  type: string;
  etag: string;
  /** For a page: what may run in it. */
  policy?: string;
}

/** The page's files and its policy: made once, when the core starts, and not by a command. */
interface Site {
  assets: Map<string, Asset>;
  mark: string;
  /** The page, in each of its languages. */
  templates: Record<Lang, string>;
  /** Names tofu's few lines in the page by their hash, so that nothing else written into a page can run. */
  policy: string;
}

/**
 * Pasta, as spacemonkey runs it. `url` is the address the page is reached at: with it, a request that arrives
 * from off this computer under any other name or over plain HTTP is sent on to it, as browsers only let a page
 * use the clipboard over HTTPS, and the certificate is for the full name. `link` is what a shared
 * link starts with, such as `go/pasta` when a golink leads here; without it, links start with the page's own
 * address.
 */
export function pastaDef(settings: Settings): AppDef {
  const pasta = new Pasta(settings);
  const { link, home } = pasta;
  const saywhat = settings.saywhat ?? null;
  let site: Site | null = null;

  /** Who is asking, as the kit's sign-in named them. Anyone without a login sees the common scratchpad only. */
  const whoIs = (ctx: RouteCtx): Who => pasta.who(ctx.caller, ctx.core.db);

  /**
   * The page, with the scratchpad already in it: the newest thing is drawn, and can be copied, without the page
   * asking for anything more. If the newest is a picture, the browser is told to start fetching it at once.
   */
  function page(ctx:RouteCtx, store: Store, me: Who, owner: string, lang: Lang): Asset {
    const { policy } = site!;
    const template = site!.templates[lang];
    guard(ctx.core,ctx.caller,owner,"items.read");
    const all = store.scratchpad(owner);
    const items: Item[] = [];
    let weight = 0;
    for (const item of all) {
      weight += item.text?.length ?? 0;
      if (items.length > 0 && weight > BOOT_MAX) break;
      items.push(item);
    }
    const pot = potOf(owner);
    const common = owner === COMMON;
    const space = pot ?? (common ? "all" : "mine");
    const pots = me.login ? store.pots(me.login).filter(p=>!ctx.core.def.permissions||ctx.core.allowed(ctx.caller!,"items.read",p.name)).map((p) => ({ name: p.name, title: p.title })) : [];
    const access = pageAccess(ctx, pot, pots.map(p=>p.name));
    const boot = bootJson({ items, partial: items.length < all.length, space, pots, access, me: me.login ? me : null, link, lang, dictate: saywhat !== null });
    const first = all[0];
    const preload = first && first.stored === "file" && first.mime.startsWith("image/") ? `<link rel="preload" as="image" href="/api/items/${first.id}/raw">\n` : "";
    // The name in the top bar. For a person with a login it is also the switch between their pots: Mine, Everyone
    // and the ones they share with a few people. A link to the other when there are only two, a menu when there are more.
    const dot = liveMark(site!.mark, false, lang);
    const titles = new Map(pots.map((p) => [p.name, p.title]));
    const nameOf = (s: string): string => titles.get(s) ?? placeName(s, lang);
    const here = escapeHtml(nameOf(space));
    let top: string;
    if (!me.login) top = `<span class="t-brand who">${dot}<span class="t-brand-name">Pasta</span></span>`;
    else if (pots.length === 0) {
      top = `<a class="t-brand who switch" href="${common ? "/" : "/all"}" title="${escapeHtml(t(lang, common ? "Everyone's pot. Switch to yours" : "Your pot. Switch to Everyone"))}">${dot}<span class="t-brand-name">${here}</span>${SWAP}</a>`;
    } else {
      const entries = ["mine", "all", ...pots.map((p) => p.name)]
        .map((s) => `<a class="t-menu-item" href="${escapeHtml(placePath(s))}"${s === space ? ' aria-current="page"' : ""}>${escapeHtml(nameOf(s))}</a>`)
        .join("");
      top =
        `<button class="t-brand who switch" type="button" popovertarget="places" title="${escapeHtml(t(lang, "Switch pots"))}">${dot}<span class="t-brand-name">${here}</span>${SWAP}</button>` +
        `<div class="t-menu" id="places" popover><div class="t-menu-label">${escapeHtml(t(lang, "Pots"))}</div>${entries}</div>`;
    }
    const html = template
      .replace("__BOOT__", () => boot)
      .replace("__PRELOAD__", preload)
      .replace("__WHO__", () => top)
      .replace("__MIC__", saywhat ? MIC : "")
      .replace("__TITLE__", () => (me.login && space !== "mine" ? `Pasta · ${here}` : "Pasta"));
    return { ...make(html, "text/html; charset=utf-8"), policy };
  }

  /** One linked thing, on a page of its own: it can be read, copied and downloaded, and nothing else. */
  function sharedPage(item: Item, lang: Lang): Asset {
    const { policy } = site!;
    const template = site!.templates[lang];
    const boot = bootJson({ items: [item], partial: false, shared: true, link, lang });
    const preload = item.stored === "file" && item.mime.startsWith("image/") ? `<link rel="preload" as="image" href="/${item.slug}/raw">\n` : "";
    const html = template
      .replace('class="app pad"', 'class="app pad shared"')
      .replace("__BOOT__", () => boot)
      .replace("__PRELOAD__", preload)
      .replace("__WHO__", `<a class="t-brand who" href="/">${liveMark(site!.mark, true, lang)}<span class="t-brand-name">Pasta</span></a>`)
      .replace("__MIC__", "")
      .replace("__TITLE__", () => escapeHtml(`${item.name ?? item.slug} · Pasta`));
    return { ...make(html, "text/html; charset=utf-8"), policy };
  }

  /**
   * Keeps what a request carries: a text body, any other body as a file, or each part of a form. This is the
   * one thing done here and not by a method: a call carries JSON of 1 MB at most, and an upload may be a
   * hundred times that. `add` and `put` keep what they are given the same way.
   */
  async function take(ctx: RouteCtx, owner: string, req: Request, url: URL, nameFromPath: string | null = null): Promise<Item[]> {
    const {core,caller}=ctx;
    const takeOne = (o: string, bytes: Uint8Array, mime: string, name: string | null) => {
      guard(core,caller,o,name||!asText(bytes)||mime.startsWith("image/")?"items.upload":"items.createText");
      return pasta.take(core.db,o,bytes,mime,name);
    };
    const encoder = new TextEncoder();
    const type = req.headers.get("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const form = await req.formData();
      if(Array.from(form.values()).some(x=>typeof x!=="string")) guard(core,caller,owner,"items.upload");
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

  function raw(store: Store, item: Item, download: boolean): Response {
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

  async function api(req: Request, url: URL, path: string, ctx: RouteCtx): Promise<Response> {
    const method = req.method;
    const { core } = ctx;
    const me = whoIs(ctx);
    const store = pasta.store(core.db);
    /** One of pasta's methods, called as whoever is asking: what it may do to what is decided there. */
    const call = <T>(name: string, params: object): Promise<T> => core.call(ctx.caller as Caller, name, params) as Promise<T>;
    if (path === "/api/events" && method === "GET") return ctx.events();
    if (path === "/api/me" && method === "GET") return json(me);
    if (path === "/api/dictate" && method === "GET") {
      if (!saywhat) return fail(404, "dictation is not set up");
      // Whoever may paste on the page may dictate.
      const c = ctx.caller;
      if (c?.kind !== "person" || (c.person.role !== "member" && c.person.role !== "guest")) return fail(403, "not yours to use");
      return ctx.socket(req, relay(saywhat));
    }
    const space = url.searchParams.get("space") || "mine";

    if (path === "/api/items") {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "1";
        const items = await call("list", { space, archived, q: url.searchParams.get("q") ?? undefined });
        const access = url.searchParams.has("access") && core.def.permissions
          ? pageAccess(ctx, potOf(pasta.ownerFor(core.db, me, space)), me.login ? store.pots(me.login).map((p) => p.name) : [])
          : undefined;
        return json({ items, access });
      }
      if (method === "POST") {
        const owner = pasta.ownerFor(core.db, me, space);
        const made = await take(ctx, owner, req, url);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed(core, owner);
        return json({ items: made }, 201);
      }
    }

    if (path === "/api/archive-all" && method === "POST") return json(await call("clear", { space }));

    const m = /^\/api\/items\/([a-z0-9]+)(?:\/(raw|archive|restore))?$/.exec(path);
    if (m) {
      const id = m[1]!;
      const action = m[2];
      // Another person's thing is, to this one, not there at all.
      const item = await call<Item>("get", { id });
      if (action === "raw" && (method === "GET" || method === "HEAD")) return raw(store, item, url.searchParams.has("download"));
      if ((action === "archive" || action === "restore") && method === "POST") return json({ item: await call(action, { id }) });
      if (!action && method === "GET") return json({ item });
      if (!action && method === "DELETE") return json(await call("delete", { id }));
      if (!action && method === "PATCH") {
        const body = (await req.json().catch(() => null)) as { show?: unknown; space?: unknown; slug?: unknown } | null;
        if (body && "slug" in body) {
          // `true` for a name made from the thing itself, a string for a chosen one, null to take the link away.
          if (body.slug === null) return json({ item: await call("unlink", { id }) });
          if (body.slug === true) return json({ item: await call("link", { id }) });
          if (typeof body.slug === "string") return json({ item: await call("link", { id, name: body.slug }) });
          return fail(400, "bad `slug`");
        }
        if (body && "space" in body) {
          // Moving a thing between the person's own scratchpad, the common one and their pots.
          if (typeof body.space !== "string" || !body.space) return fail(400, "bad `space`");
          return json({ item: await call("move", { id, to: body.space }) });
        }
        const show = body?.show;
        if (show !== null && typeof show !== "string") return fail(400, "bad `show`");
        return json({ item: await call("show", { id, as: show }) });
      }
    }
    return fail(404, "not found");
  }

  /** Everyone who can see this scratchpad is told to look again: what a method does with `emit`. */
  function changed(core: Core, owner: string): void {
    pasta.tell(core.db, (e, to) => core.emit(e, to), owner);
  }

  async function routes(req: Request, ctx: RouteCtx): Promise<Response | undefined> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    // `POST /rpc` is spacemonkey's, and it has answered already; nothing else at that address is.
    const { core } = ctx;
    const store = pasta.store(core.db);
    const assets = site!.assets;

    // Nobody is signed in. The kit shows how at `/` where it signs people in itself; every other page leads there,
    // and nothing of anyone's is answered. Only what a tab or a home screen draws the app with is given.
    if (ctx.caller === null) {
      const reads = method === "GET" || method === "HEAD";
      const icon = reads && ICON_FILES.has(path) ? assets.get(path) : undefined;
      if (icon) return asset(req, icon, "no-cache");
      if (reads && path !== "/" && /\btext\/html\b/.test(req.headers.get("accept") ?? "")) {
        return new Response(null, { status: 303, headers: { location: "/", "cache-control": "no-store" } });
      }
      return fail(401, "sign in first");
    }

    try {
      if (path.startsWith("/api/")) return await api(req, url, path, ctx);

      // A pot: its page at `/pot/<name>`, its newest thing at `/pot/<name>/raw`, and a POST to `/pot/<name>` or a
      // PUT to `/pot/<name>/<file>` to add, as for the other scratchpads.
      const inPot = /^\/pot\/([a-z0-9-]{1,40})(?:\/([^/]+))?\/?$/.exec(path);
      const potSpace = inPot?.[1];

      if (method === "GET" || method === "HEAD") {
        // The person's own scratchpad at `/`, the common one at `/all`, a pot at `/pot/<name>`.
        if (path === "/" || path === "/all" || (potSpace && !inPot![2])) {
          const me = whoIs(ctx);
          return asset(req, page(ctx, store, me, pasta.ownerFor(core.db, me, potSpace ?? (path === "/all" ? "all" : "mine")), langOf(req)), "private, no-cache");
        }
        if (potSpace && inPot![2] === "raw") {
          const owner=pasta.ownerFor(core.db,whoIs(ctx),potSpace);
          guard(core,ctx.caller,owner,"items.read");
          const item = store.latest(owner);
          return item ? raw(store, item, false) : fail(404, "the pot is empty");
        }
        const a = assets.get(path);
        // The script's later pieces and the fonts are named by what is in them, and the first piece by `?v=`: all
        // can be kept for good.
        if (a) return asset(req, a, url.searchParams.has("v") || /^\/(chunk-|fonts\/)/.test(path) ? "public, max-age=31536000, immutable" : "no-cache");
        // For a terminal: `curl https://pasta…/raw` prints the newest thing on the scratchpad (`/all/raw`, the common one).
        if (path === "/raw" || path === "/all/raw") {
          const item = store.latest(pasta.ownerFor(core.db, whoIs(ctx), path === "/raw" ? "mine" : "all"));
          return item ? raw(store, item, false) : fail(404, "the pot is empty");
        }
        // A shared link, `/<slug>`, to one thing on everybody's scratchpad (or in its archive).
        // A browser gets a page; a terminal, and `/<slug>/raw`, get the thing itself.
        const linked = /^\/([A-Za-z0-9-]{1,80})(\/raw)?\/?$/.exec(path);
        if (linked) {
          const item = store.bySlug(linked[1]!.toLowerCase());
          if (!item || item.owner !== COMMON) return fail(404, "no such link");
          const browser = /\btext\/html\b/.test(req.headers.get("accept") ?? "");
          if (linked[2] || !browser) return raw(store, item, url.searchParams.has("download"));
          return asset(req, sharedPage(item, langOf(req)), "private, no-cache");
        }
      }
      // For a terminal: `… | curl --data-binary @- https://pasta…/` and `curl -T file https://pasta…/`;
      // `…/all` and `…/all/` for the common scratchpad.
      const potPut = method === "PUT" && potSpace && inPot![2] ? inPot![2] : null;
      const put = method === "PUT" && !potSpace ? /^\/(all\/)?([^/]+)$/.exec(path) : null;
      if ((method === "POST" && (path === "/" || path === "/all" || (potSpace && !inPot![2]))) || put || potPut) {
        const owner = pasta.ownerFor(core.db, whoIs(ctx), potSpace ?? (path === "/all" || put?.[1] ? "all" : "mine"));
        const file = potPut ?? put?.[2];
        const name = file ? cleanName(decodeURIComponent(file)) : null;
        const made = await take(ctx, owner, req, url, name);
        if (made.length === 0) return fail(400, "nothing was sent");
        changed(core, owner);
        const base = `${req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${req.headers.get("host") ?? url.host}`;
        return new Response(made.map((i) => `${base}/api/items/${i.id}/raw\n`).join(""), { status: 201 });
      }
      return fail(404, "not found");
    } catch (err) {
      // A method's refusal is the caller's to read; anything else is ours.
      if (err instanceof RpcError && STATUS[err.code]) return fail(STATUS[err.code]!, err.message);
      if (!(err instanceof RpcError)) console.error(err);
      return fail(500, "something went wrong");
    }
  }

  const access = settings.admin ? permissions(pasta, settings.admin) : undefined;
  // On a person's own installation the administrator may make a pot for themselves in Administration.
  if (access && settings.personal) enablePersonalPots(access);

  return {
    name: "pasta",
    version: pkg.version,
    about: "A scratchpad for your own devices: paste text, a picture or a file on one and copy it on another.",
    // The core's port, for the command line and agents on this machine; the page's is the one after it.
    port: PORT,
    store: join(settings.dataDir, "pasta.db"),
    // The store and the uploaded files are both under the home's state folder, which installing saves and puts back.
    backup: "state",
    migrations: [tables, pots, `CREATE TABLE paste_requests (
      actor TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY(actor, request)
    ) STRICT`],
    maxBody: pasta.maxBytes,
    permissions: access,
    methods: methods(pasta),
    gate: (req) => pageGate(req, home),
    routes,
    async started(core) {
      if(settings.admin) core.db.exec(`
        CREATE TABLE IF NOT EXISTS managed_pots(name TEXT PRIMARY KEY REFERENCES pots(name) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS text_requests(person TEXT,pot TEXT,request TEXT,id TEXT,PRIMARY KEY(person,pot,request));
      `);
      else if(core.db.query("SELECT 1 FROM sqlite_master WHERE name='managed_pots'").get()) {
        throw Error("Restore the administrator before opening managed pots.");
      }
      if(core.def.permissions?.manage?.creator) core.db.exec(`
        CREATE TABLE IF NOT EXISTS pot_creators(
          pot TEXT PRIMARY KEY, login TEXT NOT NULL, role TEXT NOT NULL,
          FOREIGN KEY (pot,login) REFERENCES pot_people(pot,login) ON DELETE CASCADE
        );
      `);
      site = await buildSite();
    },
  };
}

/** What is refused or sent elsewhere before anything else is asked: Funnel, another name for the page, another site's request. */
function pageGate(req: Request, home: URL | null): Response | undefined {
  if (req.headers.has("tailscale-funnel-request")) return fail(403, "never served over Funnel");
  if (home) {
    const url = new URL(req.url);
    const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host).toLowerCase();
    const name = host.replace(/:\d+$/, "");
    const local = name === "127.0.0.1" || name === "localhost" || name === "[::1]";
    if (!local && (host !== home.host || req.headers.get("x-forwarded-proto") === "http")) {
      return new Response(null, { status: 308, headers: { location: home.origin + url.pathname + url.search, "cache-control": "no-store" } });
    }
  }
  if (req.method !== "GET" && req.method !== "HEAD" && !sameSite(req)) return fail(403, "cross-site request refused");
}

/**
 * The page's files, made once, at start. The page itself carries its styles, so the paste box is drawn from the
 * first answer alone. The script is bundled from TypeScript in pieces: a small one that makes the page work, and
 * the Markdown and code-colouring libraries, which the page fetches afterwards.
 */
async function buildSite(): Promise<Site> {
  // Tofu's few lines that set the theme a person chose before the page is first drawn. They are written into the
  // page, and the page's policy names them by their hash.
  const EARLY = await themeEarly();
  const policy =
    `default-src 'self'; script-src 'self' ${EARLY.csp}; ` +
    "img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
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
  const source = await Bun.file(join(WEB, "index.html")).text();
  // The page's words, in each language, before anything else is written into it.
  const html = (lang: Lang): string =>
    fill(source.replace(/\{\{([^}]+)\}\}/g, (_, phrase: string) => escapeHtml(t(lang, phrase))).replace("__LANG__", lang));
  const fill = (page: string): string =>
    page
    .replaceAll("__V__", version)
    .replace("__EARLY__", () => EARLY.code)
    .replace("__FONT__", words ? `<link rel="preload" as="font" type="font/woff2" href="${words}" crossorigin>\n` : "")
    .replace("__CSS__", () => css)
    // Each of tofu's icons is drawn into the page here, so it is there before the script that would draw it.
    .replace(/(<tofu-icon\b[^>]*\bname="([a-z-]+)"[^>]*>)<\/tofu-icon>/g, (_, open: string, name: string) => `${open}${iconSvg(name as Parameters<typeof iconSvg>[0])}</tofu-icon>`);
  const templates = { en: html("en"), es: html("es") };
  assets.set("/index.html", { ...make(templates.en, "text/html; charset=utf-8"), policy });
  const mark = await Bun.file(join(WEB, "icon.svg")).text();
  for (const [path, type] of ICON_FILES) {
    const body = path === "/icon.svg" ? mark : await Bun.file(join(WEB, path)).bytes();
    assets.set(path, make(body, type, type !== "image/png"));
  }
  // What turns the microphone into saywhat's audio. It runs as an AudioWorklet, which loads from a file of its own.
  assets.set("/dictate-worklet.js", make(await Bun.file(WORKLET_FILE).text(), "text/javascript; charset=utf-8"));
  return { assets, templates, policy, mark };
}

/**
 * The page's styles as one sheet: tofu's, which app.css imports, and pasta's own after them. Tofu keeps its
 * fonts out of the sheet and hands them over as files, each named by what is in it; they are served from memory
 * under `/fonts/`.
 */
async function buildStyles(assets: Map<string, Asset>): Promise<string> {
  const { css, fonts } = await bundleCss(join(WEB, "app.css"), { fontsAt: "/fonts/" });
  for (const font of fonts) assets.set(font.path, make(font.bytes, font.type, false));
  // The page is served at `/`, `/all` and `/<link>/`: an address in its styles that leans on the page's own would
  // lead nowhere.
  if (/url\(\s*["']?\.{1,2}\//.test(css)) throw new Error("the page's styles point at a file that is not served");
  return css;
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
  if (a.policy) headers.set("content-security-policy", a.policy);
  if (req.headers.get("if-none-match") === a.etag) return new Response(null, { status: 304, headers });
  if (a.gzip && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
    headers.set("content-encoding", "gzip");
    return new Response(a.gzip, { headers });
  }
  return new Response(a.body, { headers });
}

/** Inline the same mark as the tab so the bar can animate its noodles and tomato. */
function liveMark(mark: string, on: boolean, lang: Lang): string {
  return `<span class="dot${on ? " on" : ""}" id="dot" title="${t(lang, on ? "Connected" : "Connecting")}">${mark}</span>`;
}

/** What Mine and Everyone are called in the top bar; any other pot is called by its title. */
function placeName(space: string, lang: Lang): string {
  return space === "mine" ? t(lang, "Mine") : space === "all" ? t(lang, "Everyone") : space;
}

/** The language a page is drawn in: the one the person chose in Settings, else their browser's. */
function langOf(req: Request): Lang {
  return langFor(req.headers.get("cookie"), req.headers.get("accept-language"));
}

/** Where a pot's page is. */
function placePath(space: string): string {
  return space === "mine" ? "/" : space === "all" ? "/all" : `/pot/${space}`;
}

/** Data for the page, safe to put inside its `<script>`. */
function bootJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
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

function dispositionName(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
