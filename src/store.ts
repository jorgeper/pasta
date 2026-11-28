// What is kept: one row per pasted thing in SQLite, and one file per upload next to it.
import { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/** `text` is kept in the database; `file` (images included) is kept on disk under its id. */
export type Stored = "text" | "file";

export interface Item {
  id: string;
  created: number;
  /** When it was archived, or null while it is on the scratchpad. */
  archived: number | null;
  stored: Stored;
  mime: string;
  name: string | null;
  size: number;
  /** The text itself, for `text` items. */
  text: string | null;
  /** How the person asked for it to be shown, over what the page would detect. */
  show: string | null;
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function newId(): string {
  let out = "";
  for (const b of randomBytes(12)) out += ALPHABET[b % ALPHABET.length];
  return out;
}

export class Store {
  private db: Database;
  private blobs: string;

  constructor(dir: string) {
    this.blobs = join(dir, "blobs");
    mkdirSync(this.blobs, { recursive: true });
    this.db = new Database(join(dir, "pasta.db"), { create: true });
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(`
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
        show TEXT
      )`);
  }

  close(): void {
    this.db.close();
  }

  blobPath(id: string): string {
    return join(this.blobs, id);
  }

  addText(text: string, name: string | null = null, mime = "text/plain"): Item {
    const id = newId();
    this.db
      .query("INSERT INTO items (id, created, stored, mime, name, size, text) VALUES (?, ?, 'text', ?, ?, ?, ?)")
      .run(id, Date.now(), mime, name, Buffer.byteLength(text), text);
    return this.get(id)!;
  }

  async addFile(bytes: Uint8Array | Blob, mime: string, name: string | null): Promise<Item> {
    const id = newId();
    const size = await Bun.write(this.blobPath(id), bytes);
    this.db
      .query("INSERT INTO items (id, created, stored, mime, name, size) VALUES (?, ?, 'file', ?, ?, ?)")
      .run(id, Date.now(), mime, name, size);
    return this.get(id)!;
  }

  get(id: string): Item | null {
    return this.db.query(`SELECT ${COLUMNS} FROM items WHERE id = ?`).get(id) as Item | null;
  }

  /** The scratchpad, newest first. */
  scratchpad(): Item[] {
    return this.db.query(`SELECT ${COLUMNS} FROM items WHERE archived IS NULL ORDER BY seq DESC`).all() as Item[];
  }

  /** The newest thing on the scratchpad. */
  latest(): Item | null {
    return this.db
      .query(`SELECT ${COLUMNS} FROM items WHERE archived IS NULL ORDER BY seq DESC LIMIT 1`)
      .get() as Item | null;
  }

  /** The archive, last archived first; `q` matches text and file names. */
  archive(q: string, limit = 200): Item[] {
    if (!q) {
      return this.db
        .query(`SELECT ${COLUMNS} FROM items WHERE archived IS NOT NULL ORDER BY archived DESC, seq DESC LIMIT ?`)
        .all(limit) as Item[];
    }
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return this.db
      .query(
        `SELECT ${COLUMNS} FROM items WHERE archived IS NOT NULL
         AND (text LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\')
         ORDER BY archived DESC, seq DESC LIMIT ?2`,
      )
      .all(like, limit) as Item[];
  }

  setArchived(id: string, archived: boolean): boolean {
    const r = this.db.query("UPDATE items SET archived = ? WHERE id = ?").run(archived ? Date.now() : null, id);
    return r.changes > 0;
  }

  archiveAll(): number {
    return this.db.query("UPDATE items SET archived = ? WHERE archived IS NULL").run(Date.now()).changes;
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

const COLUMNS = "id, created, archived, stored, mime, name, size, text, show";
