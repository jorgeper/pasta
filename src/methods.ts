// What pasta can do, said once. Each method here is a call from the page's API, a command (`pasta list`) and,
// where agents may call it, an MCP tool. Who may call each is decided here and nowhere else:
//   member  a person Tailscale names: their own scratchpad, and Everyone's
//   guest   whoever reaches the page with no login (a tagged device, a program on this machine): Everyone's only
//   agent   whoever holds an access token: Everyone's only, and only to add and to read
//   owner   the command line on this machine: everything, and `--for <login>` to act on a person's scratchpad
import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { type Caller, type Ctx, method, RpcError, type Table } from "spacemonkey";
import { z } from "zod";
import { COMMON, Item, SLUG_MAX, Store } from "./store.ts";

/** Text larger than this is kept as a file: it is offered for download instead of being drawn in the page. */
const TEXT_MAX = 512 * 1024;

/** A link's name: lowercase words and digits joined by single dashes. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Names the site already uses at its top level. */
const RESERVED = new Set(["all", "raw", "api", "rpc", "index", "app", "icon", "manifest", "apple-touch-icon", "fonts"]);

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

/** The versions of pasta and of the two libraries it stands on. */
const Versions = z.object({ pasta: z.string(), tofu: z.string(), spacemonkey: z.string() });
export type Versions = z.infer<typeof Versions>;

/** The package.json nearest above `file`: the package that file belongs to. */
function manifestAbove(file: string): { version?: string; dependencies?: Record<string, string> } {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, "utf8")) as { version?: string; dependencies?: Record<string, string> };
  }
  return {};
}

let known: Versions | null = null;
/**
 * Pasta's version is its own package.json's. A library's is the tag pasta pins it to (`…/tofu#v0.4.0`), which
 * is what a release is called; a library taken from a folder, while it is being changed, has no tag, and gives
 * the version its own package.json says.
 */
export function versions(): Versions {
  if (known) return known;
  const own = manifestAbove(import.meta.path);
  const of = (name: string, entry: string): string =>
    /#v(\d+\.\d+\.\d+\S*)$/.exec(own.dependencies?.[name] ?? "")?.[1] ?? manifestAbove(Bun.resolveSync(entry, import.meta.dir)).version ?? "unknown";
  return (known = { pasta: own.version ?? "unknown", tofu: of("tofu", "tofu/server"), spacemonkey: of("spacemonkey", "spacemonkey") });
}

/** Who is asking, as pasta sees them: a login for a person Tailscale names, none for anyone else. */
export interface Who {
  login: string | null;
  name: string | null;
}

export interface Settings {
  /** Where everything pasted is kept: `pasta.db` and `blobs/`. */
  dataDir: string;
  /** The full HTTPS address the page is served at, when it is known. */
  url?: string;
  /** What a shared link starts with, such as `go/pasta`. */
  link?: string;
  /** The largest single upload, in MB. */
  maxMb?: number;
}

/** What the methods and the routes share: the settings, the store, and the rules about whose a thing is. */
export class Pasta {
  readonly link: string | null;
  readonly home: URL | null;
  readonly maxBytes: number;
  private kept: Store | null = null;
  private unclaimed = true;

  constructor(readonly settings: Settings) {
    this.link = settings.link?.replace(/\/+$/, "") || null;
    this.home = settings.url ? new URL(settings.url) : null;
    this.maxBytes = (settings.maxMb ?? 100) * 1024 * 1024;
  }

  /** The store, in the database the core opened. */
  store(db: Database): Store {
    return (this.kept ??= new Store(db, join(this.settings.dataDir, "blobs")));
  }

  /**
   * Who a caller is. Only a person Tailscale names has a login; a device with no user, a request from this
   * machine, an agent and the owner have none, and so see the common scratchpad only.
   */
  who(caller: Caller | null, db: Database): Who {
    const person = caller?.kind === "person" && caller.person.role === "member" ? caller.person : null;
    const login = person?.id || null;
    if (login && this.unclaimed) {
      // What was pasted before there were private scratchpads goes to the first person who can be named.
      this.store(db).claim(login);
      this.unclaimed = false;
    }
    return { login, name: login ? (person!.name ?? "").trim().slice(0, 100) || login : null };
  }

  /** The owner a caller means: their own scratchpad unless they ask for the common one or have no login. */
  ownerFor(me: Who, space: string | null | undefined): string {
    return space === "all" || !me.login ? COMMON : me.login;
  }

  /** Takes whatever was sent and keeps it: text as text, anything else as a file. */
  async take(db: Database, owner: string, bytes: Uint8Array, mime: string, name: string | null): Promise<Item> {
    const type = (mime.split(";")[0] ?? "").trim().toLowerCase() || "application/octet-stream";
    const text = type.startsWith("image/") ? null : asText(bytes);
    const store = this.store(db);
    if (text !== null) return store.addText(owner, text, name, type.startsWith("text/") || type === "application/json" ? type : "text/plain");
    return store.addFile(owner, bytes, type, name);
  }

  /** The name a thing's link is given when none is asked for: from its file name or its first words. */
  suggestSlug(db: Database, item: Item): string {
    const store = this.store(db);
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
}

const space = z.enum(["mine", "all"]).optional().describe("Whose scratchpad: `mine` (your own, when you have one) or `all` (Everyone's).");
const forLogin = z.string().min(1).optional().describe("The owner alone: act on this person's scratchpad, by their Tailscale login.");
const id = z.string().min(1).describe("The item's id.");

/** The table. `pasta` holds what its methods share with the routes. */
export function methods(pasta: Pasta): Table {
  /** Whose scratchpad a call is about. Only the owner may name someone else's. */
  const ownerOf = (ctx: Ctx, input: { space?: string; for?: string }): string => {
    if (input.for !== undefined) {
      if (ctx.caller.kind !== "owner") throw new RpcError("forbidden", "only the owner may act for someone else");
      return input.space === "all" ? COMMON : input.for.trim().toLowerCase();
    }
    return pasta.ownerFor(pasta.who(ctx.caller, ctx.db), input.space);
  };

  /** The item, when the caller may touch it. Another person's thing is, to this one, not there at all. */
  const found = (ctx: Ctx, itemId: string): Item => {
    const me = pasta.who(ctx.caller, ctx.db);
    const item = pasta.store(ctx.db).get(itemId);
    if (!item || !(ctx.caller.kind === "owner" || item.owner === COMMON || item.owner === me.login)) throw new RpcError("not_found", "no such pasta");
    return item;
  };

  /** Everyone who can see one of these scratchpads is told to look again. */
  const changed = (ctx: Ctx, ...owners: string[]): void => {
    for (const owner of new Set(owners)) ctx.emit({ type: "change" }, owner === COMMON ? undefined : { person: owner });
  };

  return {
    versions: method({
      about: "The versions of pasta and of tofu and spacemonkey, which it is built on.",
      who: ["member", "guest", "agent"],
      output: Versions,
      run: () => versions(),
      show: (v: Versions) => `pasta ${v.pasta}\ntofu ${v.tofu}\nspacemonkey ${v.spacemonkey}`,
    }),

    list: method({
      about: "What is on a scratchpad, newest first, or in its pantry (the archive).",
      who: ["member", "guest", "agent"],
      input: z.object({
        space,
        archived: z.boolean().optional().describe("The pantry instead of the scratchpad."),
        q: z.string().optional().describe("Words to look for in the pantry: in text and file names."),
        for: forLogin,
      }),
      output: z.array(Item),
      run(ctx, input) {
        const owner = ownerOf(ctx, input);
        const store = pasta.store(ctx.db);
        return input.archived ? store.archive(owner, input.q?.trim() ?? "") : store.scratchpad(owner);
      },
      show: (items: Item[]) => (items.length === 0 ? "Nothing here." : items.map(line).join("\n")),
    }),

    get: method({
      about: "One item, with its text.",
      who: ["member", "guest", "agent"],
      input: z.object({ id }),
      output: Item,
      run: (ctx, input) => found(ctx, input.id),
    }),

    raw: method({
      about: "The newest item on a scratchpad as it was pasted, or the one with an id. A file is described, with where to fetch it.",
      who: ["member", "guest", "agent"],
      input: z.object({ id: id.optional(), space, for: forLogin }),
      output: z.string().describe("The text, or a sentence saying what the file is and where to fetch it."),
      run(ctx, input) {
        const item = input.id === undefined ? pasta.store(ctx.db).latest(ownerOf(ctx, input)) : found(ctx, input.id);
        if (!item) throw new RpcError("not_found", "the scratchpad is empty");
        if (item.stored === "text") return item.text ?? "";
        return `${fileName(item)} (${item.mime}, ${item.size} bytes) is a file: ${pasta.home?.origin ?? ""}/api/items/${item.id}/raw`;
      },
    }),

    add: method({
      about: "Put text on a scratchpad.",
      who: ["member", "guest", "agent"],
      changes: true,
      input: z.object({
        text: z.string().describe("The text. On the command line, `-` reads it from standard input."),
        name: z.string().optional().describe("A file name for it, like notes.md."),
        space,
        for: forLogin,
      }),
      output: Item,
      async run(ctx, input) {
        if (input.text.length === 0) throw new RpcError("invalid", "nothing was sent");
        const owner = ownerOf(ctx, input);
        const item = await pasta.take(ctx.db, owner, new TextEncoder().encode(input.text), "text/plain", input.name ? cleanName(input.name) : null);
        changed(ctx, owner);
        return item;
      },
      show: line,
    }),

    put: method({
      about: "Put a file that is on this machine on a scratchpad. The core reads it, so give its whole path.",
      changes: true,
      input: z.object({
        path: z.string().min(1).describe("The file's whole path, like /home/you/photo.jpg."),
        name: z.string().optional().describe("The name to keep it under, when not the file's own."),
        space,
        for: forLogin,
      }),
      output: Item,
      async run(ctx, input) {
        if (!isAbsolute(input.path)) throw new RpcError("invalid", "give the file's whole path: the core does not know which folder you are in");
        const file = Bun.file(input.path);
        if (!(await file.exists())) throw new RpcError("not_found", "there is no such file");
        if (file.size === 0) throw new RpcError("invalid", "nothing was sent");
        if (file.size > pasta.maxBytes) throw new RpcError("invalid", "that is too large");
        const owner = ownerOf(ctx, input);
        const item = await pasta.take(ctx.db, owner, await file.bytes(), file.type, cleanName(input.name ?? basename(input.path)));
        changed(ctx, owner);
        return item;
      },
      show: line,
    }),

    archive: method({
      about: "Shelve an item: off the scratchpad, into the pantry.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        pasta.store(ctx.db).setArchived(item.id, true);
        changed(ctx, item.owner);
        return pasta.store(ctx.db).get(item.id)!;
      },
      show: line,
    }),

    restore: method({
      about: "Take an item out of the pantry, back onto the scratchpad.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        pasta.store(ctx.db).setArchived(item.id, false);
        changed(ctx, item.owner);
        return pasta.store(ctx.db).get(item.id)!;
      },
      show: line,
    }),

    clear: method({
      about: "Shelve everything on a scratchpad.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ space, for: forLogin }),
      output: z.object({ archived: z.number().int().describe("How many were shelved.") }),
      run(ctx, input) {
        const owner = ownerOf(ctx, input);
        const n = pasta.store(ctx.db).archiveAll(owner);
        if (n) changed(ctx, owner);
        return { archived: n };
      },
      show: (r: { archived: number }) => `Shelved ${r.archived}.`,
    }),

    delete: method({
      about: "Toss an item: gone for good, with its file.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id }),
      output: z.object({ deleted: z.string().describe("The id of the item tossed.") }),
      run(ctx, input) {
        const item = found(ctx, input.id);
        pasta.store(ctx.db).remove(item.id);
        changed(ctx, item.owner);
        return { deleted: item.id };
      },
      show: (r: { deleted: string }) => `Tossed ${r.deleted}.`,
    }),

    show: method({
      about: "Say what an item is (code, markdown, link, text…), over what the page would guess. With no `as`, back to the guess.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id, as: z.string().nullable().optional().describe("What it is, as one lowercase word.") }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        const show = input.as ?? null;
        if (show !== null && !/^[a-z]{1,16}$/.test(show)) throw new RpcError("invalid", "bad `show`");
        pasta.store(ctx.db).setShow(item.id, show);
        changed(ctx, item.owner);
        return pasta.store(ctx.db).get(item.id)!;
      },
      show: line,
    }),

    move: method({
      about: "Move an item between a person's own scratchpad and Everyone's.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id, to: z.enum(["mine", "all"]).describe("`mine` or `all`."), for: forLogin }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        if (input.to === "mine" && input.for === undefined && !pasta.who(ctx.caller, ctx.db).login) {
          throw new RpcError("invalid", "there is no scratchpad of your own without a Tailscale login");
        }
        const to = ownerOf(ctx, { space: input.to, for: input.for });
        const store = pasta.store(ctx.db);
        store.setOwner(item.id, to);
        // Taken to a person's own scratchpad, a thing's link ends.
        if (to !== COMMON) store.setSlug(item.id, null);
        changed(ctx, item.owner, to);
        return store.get(item.id)!;
      },
      show: line,
    }),

    link: method({
      about: "Give an item on Everyone's scratchpad a link anyone on the tailnet can open: named from its first words, or as asked.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id, name: z.string().optional().describe("The link's name: words and digits joined by dashes.") }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        let slug: string;
        if (input.name === undefined) slug = item.slug ?? pasta.suggestSlug(ctx.db, item);
        else {
          slug = kebab(input.name);
          if (!slug || slug.length > SLUG_MAX || !SLUG.test(slug)) throw new RpcError("invalid", `a link name is words and digits joined by dashes, at most ${SLUG_MAX} long`);
          if (RESERVED.has(slug)) throw new RpcError("invalid", `“${slug}” is taken by pasta itself`);
        }
        // Only what is on everybody's scratchpad can be shared: a person's own stays theirs.
        if (item.owner !== COMMON) throw new RpcError("invalid", "only pasta on Everyone's scratchpad can have a link");
        if (!pasta.store(ctx.db).setSlug(item.id, slug)) throw new RpcError("taken", `“${slug}” is already the link of another pasta`);
        changed(ctx, item.owner);
        return pasta.store(ctx.db).get(item.id)!;
      },
      show: (item: Item) => `${pasta.link ?? pasta.home?.origin ?? ""}/${item.slug}`,
    }),

    unlink: method({
      about: "Take an item's link away.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        pasta.store(ctx.db).setSlug(item.id, null);
        changed(ctx, item.owner);
        return pasta.store(ctx.db).get(item.id)!;
      },
      show: line,
    }),
  };
}

/** An item as one line in a terminal: its id, then its first words or its file. */
function line(item: Item): string {
  const what =
    item.stored === "text"
      ? (item.text ?? "").trim().split(/\r?\n/)[0]!.slice(0, 72) || "(blank)"
      : `${fileName(item)} (${item.mime}, ${item.size} bytes)`;
  return `${item.id}  ${what}${item.slug ? `  /${item.slug}` : ""}`;
}

/** Any words as a link's name: `Notes for Tuesday!` becomes `notes-for-tuesday`. */
export function kebab(words: string): string {
  return words
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 200) || "file";
}

export function fileName(item: Item): string {
  if (item.name) return item.name;
  return `pasta-${item.id.slice(0, 6)}.${EXT[item.mime] ?? (item.stored === "text" ? "txt" : "bin")}`;
}
