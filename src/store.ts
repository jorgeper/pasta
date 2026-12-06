// What is kept: one row per pasted thing in SQLite, and one file per upload next to it. The database is the
// core's own (spacemonkey opens it); this is what pasta keeps in it.
import type { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";

/** `text` is kept in the database; `file` (images included) is kept on disk under its id. */
export const Stored = z.enum(["text", "file"]).describe("`text` is kept in the database; `file` (images included) on disk.");
export type Stored = z.infer<typeof Stored>;

/** One pasted thing, as the store keeps it and as every method that gives one gives it. */
export const Item = z.object({
  id: z.string(),
  created: z.number().int().describe("When it was pasted, in milliseconds since 1970."),
  archived: z.number().int().nullable().describe("When it was archived, or null while it is on the scratchpad."),
  stored: Stored,
  mime: z.string(),
  name: z.string().nullable().describe("Its file name, or null when it was given none."),
  size: z.number().int().describe("Its size in bytes."),
  text: z.string().nullable().describe("The text itself, for `text` items; null for a file."),
  show: z.string().nullable().describe("How the person asked for it to be shown, over what the page would detect."),
  owner: z
    .string()
    .describe("Whose it is: a person's Tailscale login, \"\" for the scratchpad everybody shares, or `pot:<name>` for a pot shared by a few people."),
  slug: z.string().nullable().describe("Its name in a link, `/<slug>`, or null while it has no link. Anyone with the link can see it."),
});
export type Item = z.infer<typeof Item>;

/** The owner of what everybody on the tailnet shares. */
export const COMMON = "";

/** The owner of what is in a pot: no login has a colon in it, so the two never meet. */
export const potOwner = (name: string): string => `pot:${name}`;
/** The pot an owner is, or null for a person's own scratchpad and the common one. */
export const potOf = (owner: string): string | null => (owner.startsWith("pot:") ? owner.slice(4) : null);

/** A pot shared by the few people in it. Only the owner makes one and says who is in it. */
export const Pot = z.object({
  name: z.string().describe("Its name in addresses (`/pot/<name>`): lowercase words and digits joined by dashes."),
  title: z.string().describe("What it is called on the page, like “Ana & Me”."),
  created: z.number().int().describe("When it was made, in milliseconds since 1970."),
  people: z.array(z.string()).describe("The Tailscale logins of the people in it, in order."),
});
export type Pot = z.infer<typeof Pot>;
/**
 * The owner of what was pasted before there were private scratchpads. It belongs to nobody until the first
 * person the server can name opens the page, and then it is theirs (see `claim`).
 */
const UNCLAIMED = "?";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function newId(): string {
  let out = "";
  for (const b of randomBytes(12)) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * The table, as the store's first migration. It meets whatever is there: nothing, the table as it is now, or
 * one from before there were private scratchpads or links, which is given the columns it lacks.
 */
export function tables(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      created INTEGER NOT NULL,
      archived INTEGER,
      stored TEXT NOT NULL,
      mime TEXT NOT NULL,
      name TEXT,
      size INTEGER NOT NULL,
      text TEXT,
      show TEXT,
      owner TEXT NOT NULL DEFAULT ''
    )`);
  const columns = db.query("PRAGMA table_info(items)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "owner")) {
    db.exec("ALTER TABLE items ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
    db.query("UPDATE items SET owner = ?").run(UNCLAIMED);
  }
  if (!columns.some((c) => c.name === "slug")) db.exec("ALTER TABLE items ADD COLUMN slug TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS items_owner ON items (owner, archived)");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS items_slug ON items (slug)");
}

/** Pots, and who is in each: the store's second migration. */
export function pots(db: Database): void {
  db.exec("CREATE TABLE pots (name TEXT PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL) STRICT");
  db.exec(
    "CREATE TABLE pot_people (pot TEXT NOT NULL REFERENCES pots (name) ON DELETE CASCADE, login TEXT NOT NULL, PRIMARY KEY (pot, login)) STRICT",
  );
  db.exec("CREATE INDEX pot_people_login ON pot_people (login)");
}

/** The items in `db`, which the core opens and closes, and the uploads in the folder `blobs`. */
export class Store {
  constructor(
    private db: Database,
    private blobs: string,
  ) {
    mkdirSync(blobs, { recursive: true });
  }

  /** What was pasted before private scratchpads existed becomes this person's. True if there was any. */
  claim(owner: string): boolean {
    return this.db.query("UPDATE items SET owner = ? WHERE owner = ?").run(owner, UNCLAIMED).changes > 0;
  }

  blobPath(id: string): string {
    return join(this.blobs, id);
  }

  addText(owner: string, text: string, name: string | null = null, mime = "text/plain"): Item {
    const id = newId();
    this.db
      .query("INSERT INTO items (id, created, stored, mime, name, size, text, owner) VALUES (?, ?, 'text', ?, ?, ?, ?, ?)")
      .run(id, Date.now(), mime, name, Buffer.byteLength(text), text, owner);
    return this.get(id)!;
  }

  async addFile(owner: string, bytes: Uint8Array | Blob, mime: string, name: string | null): Promise<Item> {
    const id = newId();
    const size = await Bun.write(this.blobPath(id), bytes);
    this.db
      .query("INSERT INTO items (id, created, stored, mime, name, size, owner) VALUES (?, ?, 'file', ?, ?, ?, ?)")
      .run(id, Date.now(), mime, name, size, owner);
    return this.get(id)!;
  }

  get(id: string): Item | null {
    return this.db.query(`SELECT ${COLUMNS} FROM items WHERE id = ?`).get(id) as Item | null;
  }

  /** One owner's scratchpad, newest first. */
  scratchpad(owner: string): Item[] {
    return this.db.query(`SELECT ${COLUMNS} FROM items WHERE owner = ? AND archived IS NULL ORDER BY seq DESC`).all(owner) as Item[];
  }

  /** The newest thing on one owner's scratchpad. */
  latest(owner: string): Item | null {
    return this.db
      .query(`SELECT ${COLUMNS} FROM items WHERE owner = ? AND archived IS NULL ORDER BY seq DESC LIMIT 1`)
      .get(owner) as Item | null;
  }

  /** One owner's archive, last archived first; `q` matches text and file names. */
  archive(owner: string, q: string, limit = 200): Item[] {
    if (!q) {
      return this.db
        .query(`SELECT ${COLUMNS} FROM items WHERE owner = ? AND archived IS NOT NULL ORDER BY archived DESC, seq DESC LIMIT ?`)
        .all(owner, limit) as Item[];
    }
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return this.db
      .query(
        `SELECT ${COLUMNS} FROM items WHERE owner = ?3 AND archived IS NOT NULL
         AND (text LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\')
         ORDER BY archived DESC, seq DESC LIMIT ?2`,
      )
      .all(like, limit, owner) as Item[];
  }

  /** Moves a thing to another owner's scratchpad or archive. */
  setOwner(id: string, owner: string): boolean {
    return this.db.query("UPDATE items SET owner = ? WHERE id = ?").run(owner, id).changes > 0;
  }

  setArchived(id: string, archived: boolean): boolean {
    const r = this.db.query("UPDATE items SET archived = ? WHERE id = ?").run(archived ? Date.now() : null, id);
    return r.changes > 0;
  }

  archiveAll(owner: string): number {
    return this.db.query("UPDATE items SET archived = ? WHERE owner = ? AND archived IS NULL").run(Date.now(), owner).changes;
  }

  /** The thing a link names, archived or not. */
  bySlug(slug: string): Item | null {
    return this.db.query(`SELECT ${COLUMNS} FROM items WHERE slug = ?`).get(slug) as Item | null;
  }

  /** Gives a thing a link, or takes it away with null. False if another thing already has that name. */
  setSlug(id: string, slug: string | null): boolean {
    const other = slug ? this.bySlug(slug) : null;
    if (other && other.id !== id) return false;
    this.db.query("UPDATE items SET slug = ? WHERE id = ?").run(slug, id);
    return true;
  }

  /** `wanted`, or `wanted-2`, `wanted-3`…: the first that no other thing has. */
  freeSlug(wanted: string, id: string): string {
    for (let n = 1; ; n++) {
      const tail = n === 1 ? "" : `-${n}`;
      const slug = wanted.slice(0, SLUG_MAX - tail.length).replace(/-+$/, "") + tail;
      const other = this.bySlug(slug);
      if (!other || other.id === id) return slug;
    }
  }

  setShow(id: string, show: string | null): boolean {
    return this.db.query("UPDATE items SET show = ? WHERE id = ?").run(show, id).changes > 0;
  }

  /** A pot, with the people in it, or null when there is none of that name. */
  pot(name: string): Pot | null {
    const row = this.db.query("SELECT name, title, created FROM pots WHERE name = ?").get(name) as { name: string; title: string; created: number } | null;
    if (!row) return null;
    const people = (this.db.query("SELECT login FROM pot_people WHERE pot = ? ORDER BY rowid").all(name) as { login: string }[]).map((r) => r.login);
    return { ...row, people };
  }

  /** Every pot, or only the ones a person is in, oldest first. */
  pots(login?: string): Pot[] {
    const names = (
      login === undefined
        ? this.db.query("SELECT name FROM pots ORDER BY created, name").all()
        : this.db.query("SELECT name FROM pots JOIN pot_people ON pot = name WHERE login = ? ORDER BY created, name").all(login)
    ) as { name: string }[];
    return names.map((r) => this.pot(r.name)!);
  }

  /** Whether a person is in a pot. */
  inPot(name: string, login: string): boolean {
    return this.db.query("SELECT 1 FROM pot_people WHERE pot = ? AND login = ?").get(name, login) !== null;
  }

  /** A new pot with these people in it. False if there is one of that name already. */
  makePot(name: string, title: string, people: string[]): boolean {
    if (this.pot(name)) return false;
    this.db.transaction(() => {
      this.db.query("INSERT INTO pots (name, title, created) VALUES (?, ?, ?)").run(name, title, Date.now());
      this.addPeople(name, people);
    })();
    return true;
  }

  retitlePot(name: string, title: string): void {
    this.db.query("UPDATE pots SET title = ? WHERE name = ?").run(title, name);
  }

  addPeople(name: string, people: string[]): void {
    for (const login of people) this.db.query("INSERT OR IGNORE INTO pot_people (pot, login) VALUES (?, ?)").run(name, login);
  }

  removePeople(name: string, people: string[]): void {
    for (const login of people) this.db.query("DELETE FROM pot_people WHERE pot = ? AND login = ?").run(name, login);
  }

  /** How many things are in one owner's scratchpad and archive together. */
  count(owner: string): number {
    return (this.db.query("SELECT count(*) AS n FROM items WHERE owner = ?").get(owner) as { n: number }).n;
  }

  /** The pot and everything in it, gone for good. */
  deletePot(name: string): void {
    const owner = potOwner(name);
    const ids = (this.db.query("SELECT id FROM items WHERE owner = ?").all(owner) as { id: string }[]).map((r) => r.id);
    for (const id of ids) this.remove(id);
    this.db.query("DELETE FROM pots WHERE name = ?").run(name);
  }

  /** Gone for good: the row and, for an upload, its file. */
  remove(id: string): boolean {
    const item = this.get(id);
    if (!item) return false;
    this.db.query("DELETE FROM items WHERE id = ?").run(id);
    if (item.stored === "file") rmSync(this.blobPath(id), { force: true });
    return true;
  }
}

const COLUMNS = "id, created, archived, stored, mime, name, size, text, show, owner, slug";

export const SLUG_MAX = 60;
