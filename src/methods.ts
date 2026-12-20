import { forget, protect } from "./access.ts";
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
import type { Saywhat } from "./dictate.ts";
import { pasteTools } from "./paste-tools.ts";
import { COMMON, Item, Pot, potOf, potOwner, SLUG_MAX, Store } from "./store.ts";

/** Text larger than this is kept as a file: it is offered for download instead of being drawn in the page. */
const TEXT_MAX = 512 * 1024;

/** A link's name: lowercase words and digits joined by single dashes. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Names the site already uses at its top level. */
const RESERVED = new Set(["all", "raw", "api", "rpc", "index", "app", "icon", "manifest", "apple-touch-icon", "fonts", "pot"]);
/** The longest name a pot may have. */
const POT_MAX = 40;
/** The longest title a pot may have. */
const TITLE_MAX = 60;
/** What `space` already means, and so no pot may be called. */
const NOT_POTS = new Set(["mine", "all"]);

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
  admin?: string;
  /** Where everything pasted is kept: `pasta.db` and `blobs/`. */
  dataDir: string;
  /** The full HTTPS address the page is served at, when it is known. */
  url?: string;
  /** What a shared link starts with, such as `go/pasta`. */
  link?: string;
  /** The largest single upload, in MB. */
  maxMb?: number;
  /** Where saywhat is, for dictation; without it the page has no microphone. */
  saywhat?: Saywhat | null;
}

/** What the methods and the routes share: the settings, the store, and the rules about whose a thing is. */
export class Pasta {
  readonly link: string | null;
  readonly home: URL | null;
  readonly maxBytes: number;
  private readonly stores = new WeakMap<Database, Store>();
  private readonly claimed = new WeakSet<Database>();

  constructor(readonly settings: Settings) {
    this.link = settings.link?.replace(/\/+$/, "") || null;
    this.home = settings.url ? new URL(settings.url) : null;
    this.maxBytes = (settings.maxMb ?? 100) * 1024 * 1024;
  }

  /** The store, in the database the core opened. */
  store(db: Database): Store {
    // Reopening the same app definition after a restart gives us a new database handle.
    let store = this.stores.get(db);
    if (!store) {
      store = new Store(db, join(this.settings.dataDir, "blobs"));
      this.stores.set(db, store);
    }
    return store;
  }

  /**
   * Who a caller is. Only a person Tailscale names has a login; a device with no user, a request from this
   * machine, an agent and the owner have none, and so see the common scratchpad only.
   */
  who(caller: Caller | null, db: Database): Who {
    const person = caller?.kind === "person" && caller.person.role === "member" ? caller.person : null;
    const login = person?.id || null;
    if (login && !this.claimed.has(db)) {
      // What was pasted before there were private scratchpads goes to the first person who can be named.
      this.store(db).claim(login);
      this.claimed.add(db);
    }
    return { login, name: login ? (person!.name ?? "").trim().slice(0, 100) || login : null };
  }

  /**
   * The owner a caller means by `space`: their own scratchpad (`mine`, or nothing), the common one (`all`), or a
   * pot by its name. Someone with no login has no scratchpad of their own, and is in no pot. A pot the caller is
   * not in is, to them, not there at all; `anyPot` is for the owner, who reaches every pot.
   */
  ownerFor(db: Database, me: Who, space: string | null | undefined, anyPot = false): string {
    if (!space || space === "mine") return me.login ?? COMMON;
    if (space === "all") return COMMON;
    const store = this.store(db);
    const known = anyPot ? store.pot(space) !== null : me.login !== null && store.inPot(space, me.login);
    if (!known) throw new RpcError("not_found", `there is no pot called “${space}”`);
    return potOwner(space);
  }

  /** Whether someone may see what an owner has: the common scratchpad, their own, or a pot they are in. */
  sees(db: Database, me: Who, owner: string): boolean {
    if (owner === COMMON || (me.login !== null && owner === me.login)) return true;
    const pot = potOf(owner);
    return pot !== null && me.login !== null && this.store(db).inPot(pot, me.login);
  }

  /** Who is told that an owner's things changed: everybody for the common scratchpad, else the people it is theirs. */
  audience(db: Database, owner: string): string[] | null {
    if (owner === COMMON) return null;
    const pot = potOf(owner);
    return pot === null ? [owner] : (this.store(db).pot(pot)?.people ?? []);
  }

  /** Tells everyone who can see one of these owners' things to look again. */
  tell(db: Database, emit: (event: object, to?: { person: string }) => void, ...owners: string[]): void {
    const people = new Set<string>();
    if(this.settings.admin) {
      for(const owner of new Set(owners)) {
        const recipients=this.audience(db,owner);
        if(!recipients) emit({type:"change"});
        else for(const person of recipients) emit({type:"change",pot:potOf(owner)},{person});
      }
      return;
    }
    for (const owner of new Set(owners)) {
      const some = this.audience(db, owner);
      if (some === null) return emit({ type: "change" });
      for (const login of some) people.add(login);
    }
    for (const person of people) emit({ type: "change" }, { person });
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

const space = z
  .string()
  .min(1)
  .optional()
  .describe("Which pot: `mine` (your own, when you have one), `all` (Everyone), or the name of a pot you are in.");
const forLogin = z.string().min(1).optional().describe("The owner alone: act on this person's Mine pot, by their Tailscale login.");
const id = z.string().min(1).describe("The item's id.");
const potName = z.string().min(1).describe("The pot's name in addresses, like ana-me, or its title.");
const title = z.string().min(1).describe("What the pot is called on the page, like “Ana & Me”.");
const people = z.array(z.string().min(1)).describe("Tailscale logins, like someone@github.");

/** The table. `pasta` holds what its methods share with the routes. */
export function methods(pasta: Pasta): Table {
  /** Whose scratchpad a call is about. Only the owner may name someone else's, or reach a pot they are not in. */
  const ownerOf = (ctx: Ctx, input: { space?: string; for?: string }): string => {
    const owner = ctx.caller.kind === "owner";
    if (input.for !== undefined) {
      if (!owner) throw new RpcError("forbidden", "only the owner may act for someone else");
      const login = input.for.trim().toLowerCase();
      return input.space === undefined || input.space === "mine" ? login : pasta.ownerFor(ctx.db, { login, name: login }, input.space, true);
    }
    return pasta.ownerFor(ctx.db, pasta.who(ctx.caller, ctx.db), input.space, owner);
  };

  /** The item, when the caller may touch it. Another person's thing, or a pot's they are not in, is not there at all. */
  const found = (ctx: Ctx, itemId: string): Item => {
    const me = pasta.who(ctx.caller, ctx.db);
    const item = pasta.store(ctx.db).get(itemId);
    if (!item || !(ctx.caller.kind === "owner" || pasta.sees(ctx.db, me, item.owner))) throw new RpcError("not_found", "no such pasta");
    return item;
  };

  /** Everyone who can see one of these scratchpads is told to look again. */
  const changed = (ctx: Ctx, ...owners: string[]): void => pasta.tell(ctx.db, (e, to) => ctx.emit(e, to), ...owners);

  /** A pot the owner names, which must be there. */
  const potNamed = (ctx: Ctx, name: string): Pot => {
    const pot = pasta.store(ctx.db).pot(kebab(name));
    if (!pot) throw new RpcError("not_found", `there is no pot called “${name}”`);
    return pot;
  };

  const table:Table = {
    ...pasteTools(pasta),
    versions: method({
      about: "The versions of pasta and of tofu and spacemonkey, which it is built on.",
      who: ["member", "guest", "agent"],
      output: Versions,
      run: () => versions(),
      show: (v: Versions) => `pasta ${v.pasta}\ntofu ${v.tofu}\nspacemonkey ${v.spacemonkey}`,
    }),

    list: method({
      about: "What is in a pot, newest first, or in its pantry (the archive).",
      who: ["member", "guest", "agent"],
      input: z.object({
        space,
        archived: z.boolean().optional().describe("The pantry instead of the pot."),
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
      about: "The newest item in a pot as it was pasted, or the one with an id. A file is described, with where to fetch it.",
      who: ["member", "guest", "agent"],
      input: z.object({ id: id.optional(), space, for: forLogin }),
      output: z.string().describe("The text, or a sentence saying what the file is and where to fetch it."),
      run(ctx, input) {
        const item = input.id === undefined ? pasta.store(ctx.db).latest(ownerOf(ctx, input)) : found(ctx, input.id);
        if (!item) throw new RpcError("not_found", "the pot is empty");
        if (item.stored === "text") return item.text ?? "";
        return `${fileName(item)} (${item.mime}, ${item.size} bytes) is a file: ${pasta.home?.origin ?? ""}/api/items/${item.id}/raw`;
      },
    }),

    add: method({
      about: "Put text in a pot.",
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
        if(ctx.access && potOf(owner) && !asText(new TextEncoder().encode(input.text)) && !ctx.allowed("items.upload",potOf(owner)!)) throw new RpcError("forbidden","File uploads are disabled.");
        const item = await pasta.take(ctx.db, owner, new TextEncoder().encode(input.text), "text/plain", input.name ? cleanName(input.name) : null);
        changed(ctx, owner);
        return item;
      },
      show: line,
    }),

    put: method({
      about: "Put a file that is on this machine in a pot. The core reads it, so give its whole path.",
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
      about: "Shelve an item: out of the pot, into the pantry.",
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
      about: "Take an item out of the pantry, back into the pot.",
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
      about: "Shelve everything in a pot.",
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
      about: "Move an item to another pot: Mine, Everyone, or a pot the person is in.",
      who: ["member", "guest"],
      changes: true,
      input: z.object({ id, to: z.string().min(1).describe("`mine`, `all`, or the name of a pot."), for: forLogin }),
      output: Item,
      run(ctx, input) {
        const item = found(ctx, input.id);
        if (input.to === "mine" && input.for === undefined && !pasta.who(ctx.caller, ctx.db).login) {
          throw new RpcError("invalid", "there is no Mine pot without a Tailscale login");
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
      about: "Give an item in the Everyone pot a link anyone on the tailnet can open: named from its first words, or as asked.",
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
        if (item.owner !== COMMON) throw new RpcError("invalid", "only pasta in the Everyone pot can have a link");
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

    "pot.list": method({
      about: "The pots shared by a few people. A person sees the ones they are in; the owner sees them all.",
      who: ["member"],
      output: z.array(Pot),
      run(ctx) {
        const store = pasta.store(ctx.db);
        if (ctx.caller.kind === "owner") return store.pots();
        const me = pasta.who(ctx.caller, ctx.db);
        return me.login ? store.pots(me.login).filter(p=>!ctx.access||ctx.allowed("items.read",p.name)) : [];
      },
      show: (pots: Pot[]) => (pots.length === 0 ? "No pots yet." : pots.map(potLine).join("\n")),
    }),

    "pot.make": method({
      about: "Make a pot that only the people in it can see. Its name in addresses is made from its title unless given.",
      changes: true,
      input: z.object({
        title,
        people,
        name: z.string().min(1).optional().describe("Its name in addresses (`/pot/<name>`), when not the one made from its title."),
      }),
      output: Pot,
      run(ctx, input) {
        const shown = cleanTitle(input.title);
        const name = kebab(input.name ?? shown).slice(0, POT_MAX).replace(/-+$/, "");
        if (!name || NOT_POTS.has(name)) {
          throw new RpcError("invalid", "a pot's name in addresses needs a letter or a digit, and is not “mine” or “all”: give one with --name");
        }
        const store = pasta.store(ctx.db);
        if (!store.makePot(name, shown, logins(input.people))) throw new RpcError("taken", `there is a pot called “${name}” already: give another with --name`);
        changed(ctx, potOwner(name));
        return store.pot(name)!;
      },
      show: potLine,
    }),

    "pot.rename": method({
      about: "Change what a pot is called on the page. Its name in addresses stays.",
      changes: true,
      input: z.object({ name: potName, title }),
      output: Pot,
      run(ctx, input) {
        const pot = potNamed(ctx, input.name);
        const store = pasta.store(ctx.db);
        store.retitlePot(pot.name, cleanTitle(input.title));
        changed(ctx, potOwner(pot.name));
        return store.pot(pot.name)!;
      },
      show: potLine,
    }),

    "pot.add": method({
      about: "Put people in a pot.",
      changes: true,
      input: z.object({ name: potName, people }),
      output: Pot,
      run(ctx, input) {
        const pot = potNamed(ctx, input.name);
        const store = pasta.store(ctx.db);
        store.addPeople(pot.name, logins(input.people));
        changed(ctx, potOwner(pot.name));
        return store.pot(pot.name)!;
      },
      show: potLine,
    }),

    "pot.remove": method({
      about: "Take people out of a pot. What is in it stays there, for the people still in it.",
      changes: true,
      input: z.object({ name: potName, people }),
      output: Pot,
      run(ctx, input) {
        const pot = potNamed(ctx, input.name);
        const store = pasta.store(ctx.db);
        const gone = logins(input.people);
        store.removePeople(pot.name, gone);
        for(const person of gone) forget(ctx.db,pot.name,person);
        // The people taken out are told too, so that a page showing the pot finds it gone.
        for (const person of gone) ctx.emit({ type: "change" }, { person });
        changed(ctx, potOwner(pot.name));
        return store.pot(pot.name)!;
      },
      show: potLine,
    }),

    "pot.delete": method({
      about: "Delete a pot. One with things in it (in its pantry too) is kept unless `toss` says to toss them with it.",
      changes: true,
      input: z.object({ name: potName, toss: z.boolean().optional().describe("Toss what is in it, for good.") }),
      output: z.object({ deleted: z.string().describe("The pot's name."), tossed: z.number().int().describe("How many things were tossed with it.") }),
      run(ctx, input) {
        const pot = potNamed(ctx, input.name);
        const store = pasta.store(ctx.db);
        const n = store.count(potOwner(pot.name));
        if (n > 0 && !input.toss) {
          throw new RpcError("invalid", `“${pot.name}” has ${n} ${n === 1 ? "thing" : "things"} in it: move ${n === 1 ? "it" : "them"} out first, or say --toss`);
        }
        // Told before it goes, while it is still known who was in it.
        changed(ctx, potOwner(pot.name));
        forget(ctx.db,pot.name);
        store.deletePot(pot.name);
        return { deleted: pot.name, tossed: n };
      },
      show: (r: { deleted: string; tossed: number }) => `Deleted ${r.deleted}${r.tossed ? `, and tossed ${r.tossed}` : ""}.`,
    }),
  };
  return pasta.settings.admin ? protect(pasta,table,ownerOf) : table;
}

/** Logins as they are kept: trimmed, lowercase, each once. */
function logins(given: string[]): string[] {
  const out = [...new Set(given.map((l) => l.trim().toLowerCase()).filter(Boolean))];
  if (out.some((l) => /\s/.test(l))) throw new RpcError("invalid", "a login has no spaces in it");
  return out;
}

/** A pot as one line in a terminal: its name, its title, then who is in it. */
function potLine(pot: Pot): string {
  return `${pot.name}  ${pot.title}  ${pot.people.length ? pot.people.join(", ") : "(nobody yet)"}`;
}

/** A title as it is kept: on one line, with no control characters, and not too long. */
function cleanTitle(given: string): string {
  // eslint-disable-next-line no-control-regex
  const out = given.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).trim();
  if (!out) throw new RpcError("invalid", "a pot needs a title");
  return out;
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
export function asText(bytes: Uint8Array): string | null {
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
