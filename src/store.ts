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
  owner: z.string().describe("Whose it is: a person's Tailscale login, or \"\" for the scratchpad everybody shares."),
  slug: z.string().nullable().describe("Its name in a link, `/<slug>`, or null while it has no link. Anyone with the link can see it."),
});
export type Item = z.infer<typeof Item>;

/** The owner of what everybody on the tailnet shares. */
export const COMMON = "";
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
