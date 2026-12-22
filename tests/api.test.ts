import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHAPES } from "../src/app.ts";
import { type App, createApp } from "./pasta.ts";

let dir: string;
let app: App;
const at = "http://pasta.test";

async function ask(path: string, init?: RequestInit): Promise<Response> {
  return app.fetch(new Request(at + path, init));
}
async function items(archived = false, q = ""): Promise<any[]> {
  const res = await ask(`/api/items${archived ? `?archived=1&q=${q}` : ""}`);
  return ((await res.json()) as { items: any[] }).items;
}
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pasta-test-"));
  app = await createApp(dir);
});
afterAll(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the page and its files are served", async () => {
  const page = await ask("/");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("<title>Pasta</title>");
  expect(html).not.toContain("__V__");
  const js = await ask("/app.js");
  expect(js.headers.get("content-type")).toContain("javascript");
  expect((await js.text()).length).toBeGreaterThan(1000);
  // The page carries its own styles, and the paste box is in it, focused, before any script runs.
  expect(html).toContain("<style>");
  expect(html).toMatch(/<textarea id="box" rows="3" autofocus/);
  // Unchanged is 304, and it travels compressed.
  const etag = page.headers.get("etag")!;
  expect((await ask("/", { headers: { "if-none-match": etag } })).status).toBe(304);
  const packed = await app.fetch(new Request(at + "/app.js", { headers: { "accept-encoding": "gzip, br" } }));
  expect(packed.headers.get("content-encoding")).toBe("gzip");
  // The Markdown and code libraries are a separate piece of the script, fetched later.
  const piece = /chunk-[a-z0-9]+\.js/.exec(await (await ask("/app.js")).text());
  expect(piece).not.toBeNull();
  expect((await ask(`/${piece![0]}`)).status).toBe(200);
});

test("Pasta shares its live clipboard with the tab and serves square home screen icons", async () => {
  const html = await (await ask("/")).text();
  const icon = await ask("/icon.svg");
  expect(icon.headers.get("content-type")).toBe("image/svg+xml");
  expect(html).toContain((await icon.text()).trim());
  expect(html).toContain('class="wave"');
  expect(html).toContain('class="sauce"');
  expect(html).toContain('rel="icon" href="/icon.svg"');
  expect(html).toContain('rel="icon" href="/favicon.ico"');
  const favicon = await ask("/favicon.ico");
  expect(favicon.headers.get("content-type")).toBe("image/x-icon");
  const ico = await favicon.bytes();
  expect([...ico.slice(0, 8)]).toEqual([0, 0, 1, 0, 2, 0, 16, 16]);
  expect([...ico.slice(22, 24)]).toEqual([32, 32]);
  expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180"');
  expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  const manifest = await (await ask("/manifest.webmanifest")).json() as {
    icons: { src: string; sizes: string; purpose?: string }[];
  };
  expect(manifest.icons.map(i => [i.sizes, i.purpose ?? "any"])).toEqual(expect.arrayContaining([
    ["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"],
  ]));
  const images = [
    { src: "/apple-touch-icon.png", sizes: "180x180" },
    ...manifest.icons,
  ];
  for (const { src, sizes } of images) {
    const png = await ask(src);
    expect(png.headers.get("content-type")).toBe("image/png");
    const data = Buffer.from(await png.arrayBuffer());
    expect(data.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`).toBe(sizes);
  }
});

test("the page carries tofu's styles, its fonts come from here, and only its own script runs", async () => {
  const page = await ask("/");
  const html = await page.text();
  const css = /<style>(.*?)<\/style>/s.exec(html)![1]!;
  // Tofu's tokens and pasta's own are both in the one sheet.
  expect(css).toContain("--t-bg:");
  expect(css).toContain("--noodle:");
  // Every font is a file of this site, named by what is in it and kept for good; none is written into the page.
  const fonts = [...css.matchAll(/url\(([^)]*\.woff2)\)/g)].map((m) => m[1]!);
  expect(fonts.length).toBeGreaterThan(1);
  expect(fonts.every((f) => /^\/fonts\/[a-z0-9-]+\.woff2$/.test(f))).toBe(true);
  expect(css).not.toContain("data:font");
  expect(html).not.toContain("fonts.googleapis.com");
  const font = await app.fetch(new Request(at + fonts[0], { headers: { "accept-encoding": "gzip" } }));
  expect(font.status).toBe(200);
  expect(font.headers.get("content-type")).toBe("font/woff2");
  expect(font.headers.get("cache-control")).toContain("immutable");
  expect(font.headers.get("content-encoding")).toBeNull();
  expect(new TextDecoder().decode((await font.bytes()).slice(0, 4))).toBe("wOF2");
  // The font most words are in is asked for with the page.
  expect(html).toMatch(/<link rel="preload" as="font" type="font\/woff2" href="\/fonts\/nunito-latin-[a-z0-9-]+\.woff2" crossorigin>/);
  // The theme is set before the page is drawn by a few lines in the page, which its policy names by their hash.
  const early = /<script>(.*?)<\/script>/s.exec(html)![1]!;
  expect(early).toContain("tofu-theme");
  const hash = new Bun.CryptoHasher("sha256").update(early).digest("base64");
  expect(page.headers.get("content-security-policy")).toContain(`script-src 'self' 'sha256-${hash}'`);
  // Tofu sets the browser's colour itself.
  expect(html).not.toContain('name="theme-color"');
  // "fonts" is the site's own, not a link's name.
  const made = await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "fonts" });
  const id = ((await made.json()) as any).items[0].id as string;
  const named = await ask(`/api/items/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: "fonts" }) });
  expect(named.status).toBe(400);
  await ask(`/api/items/${id}`, { method: "DELETE" });
});

test("text goes on the scratchpad, comes back raw, and is archived and restored", async () => {
  const made = await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "héllo wörld" });
  expect(made.status).toBe(201);
  const id = ((await made.json()) as any).items[0].id as string;
  expect((await items()).map((i) => i.id)).toContain(id);

  const raw = await ask(`/api/items/${id}/raw`);
  expect(raw.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(await raw.text()).toBe("héllo wörld");
  expect((await ask("/raw").then((r) => r.text()))).toBe("héllo wörld");

  await ask(`/api/items/${id}/archive`, { method: "POST" });
  expect((await items()).map((i) => i.id)).not.toContain(id);
  expect((await items(true)).map((i) => i.id)).toContain(id);
  expect((await items(true, "w%C3%B6rld")).map((i) => i.id)).toContain(id);
  expect(await items(true, "nothing-like-this")).toEqual([]);

  await ask(`/api/items/${id}/restore`, { method: "POST" });
  expect((await items()).map((i) => i.id)).toContain(id);
});

test("an image is kept as a file, served as an image, and deleted with its file", async () => {
  const made = await ask("/api/items?name=dot.png", { method: "POST", headers: { "content-type": "image/png" }, body: PNG });
  const item = ((await made.json()) as any).items[0];
  expect(item).toMatchObject({ stored: "file", mime: "image/png", name: "dot.png", size: PNG.length });
  const raw = await ask(`/api/items/${item.id}/raw`);
  expect(raw.headers.get("content-type")).toBe("image/png");
  expect(raw.headers.get("content-disposition")).toStartWith("inline");
  expect(new Uint8Array(await raw.arrayBuffer())).toEqual(PNG);
  expect((await ask(`/api/items/${item.id}/raw?download`)).headers.get("content-disposition")).toStartWith("attachment");

  expect(existsSync(app.store.blobPath(item.id))).toBe(true);
  expect((await ask(`/api/items/${item.id}`, { method: "DELETE" })).status).toBe(200);
  expect(existsSync(app.store.blobPath(item.id))).toBe(false);
  expect((await ask(`/api/items/${item.id}/raw`)).status).toBe(404);
});

test("a pasted page is never served as a page", async () => {
  const made = await ask("/api/items?name=x.html", { method: "POST", headers: { "content-type": "text/html" }, body: "<script>alert(1)</script>" });
  const item = ((await made.json()) as any).items[0];
  const raw = await ask(`/api/items/${item.id}/raw`);
  expect(raw.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(raw.headers.get("content-security-policy")).toContain("sandbox");
  expect(raw.headers.get("x-content-type-options")).toBe("nosniff");
});

test("a form with a file and words makes one thing of each", async () => {
  const form = new FormData();
  form.append("file", new File([PNG], "a.png", { type: "image/png" }));
  form.append("text", "from a shortcut");
  const made = await ask("/api/items", { method: "POST", body: form });
  const got = ((await made.json()) as any).items;
  expect(got.map((i: any) => i.stored).sort()).toEqual(["file", "text"]);
});

test("the terminal routes: POST / and PUT /name", async () => {
  const post = await ask("/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "piped in" });
  expect(post.status).toBe(201);
  const where = (await post.text()).trim();
  expect(where).toMatch(/^http:\/\/pasta\.test\/api\/items\/[a-z0-9]+\/raw$/);
  expect(await (await ask(new URL(where).pathname)).text()).toBe("piped in");

  const put = await ask("/notes.md", { method: "PUT", body: "# hi" });
  expect(put.status).toBe(201);
  expect((await items())[0]).toMatchObject({ name: "notes.md", text: "# hi" });
});

test("how a thing is shown can be set and cleared", async () => {
  const id = (await items())[0].id as string;
  const patch = (show: unknown) => ask(`/api/items/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ show }) });
  expect(((await (await patch("code")).json()) as any).item.show).toBe("code");
  expect(((await (await patch(null)).json()) as any).item.show).toBeNull();
  expect((await patch("<b>")).status).toBe(400);
});

test("archive all empties the scratchpad", async () => {
  expect((await items()).length).toBeGreaterThan(0);
  await ask("/api/archive-all", { method: "POST" });
  expect(await items()).toEqual([]);
  expect((await ask("/raw")).status).toBe(404);
});

test("another site cannot write, and Funnel is refused", async () => {
  const cross = await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain", "sec-fetch-site": "cross-site" }, body: "x" });
  expect(cross.status).toBe(403);
  const origin = await ask("/api/archive-all", { method: "POST", headers: { origin: "https://evil.example" } });
  expect(origin.status).toBe(403);
  const same = await ask("/api/archive-all", { method: "POST", headers: { origin: "http://pasta.test", host: "pasta.test" } });
  expect(same.status).toBe(200);
  expect((await ask("/", { headers: { "tailscale-funnel-request": "?1" } })).status).toBe(403);
});

test("with its full address known, any other name or plain HTTP is sent on to it", async () => {
  const dir2 = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const named = await createApp(dir2, "https://pasta.example.ts.net");
  const get = (host: string, extra: Record<string, string> = {}) =>
    named.fetch(new Request(`http://${host}/api/items?archived=1`, { headers: { host, ...extra } }));
  const short = await get("pasta");
  expect(short.status).toBe(308);
  expect(short.headers.get("location")).toBe("https://pasta.example.ts.net/api/items?archived=1");
  expect((await get("pasta.example.ts.net", { "x-forwarded-proto": "http" })).status).toBe(308);
  expect((await get("127.0.0.1:7278", { "x-forwarded-host": "pasta" })).status).toBe(308);
  expect((await get("pasta.example.ts.net", { "x-forwarded-proto": "https" })).status).toBe(200);
  expect((await get("127.0.0.1:7278")).status).toBe(200);
  named.close();
  rmSync(dir2, { recursive: true, force: true });
});

test("the page arrives with the scratchpad in it, newest first", async () => {
  await ask("/api/archive-all", { method: "POST" });
  const boot = async () => JSON.parse(/<script type="application\/json" id="boot">(.*?)<\/script>/s.exec(await (await ask("/")).text())![1]!);
  expect(await boot()).toEqual({ items: [], partial: false, space: "all", pots: [], me: null, link: null, lang: "en", dictate: false });

  await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "older" });
  await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "</script><script>alert(1)</script> & newer" });
  const got = await boot();
  expect(got.items.map((i: any) => i.text)).toEqual(["</script><script>alert(1)</script> & newer", "older"]);
  // What was pasted cannot end the block it is carried in.
  const html = await (await ask("/")).text();
  expect(html.match(/<\/script>/g)!.length).toBe(html.match(/<script[ >]/g)!.length);
  expect(html).not.toContain("alert(1)</script>");

  // A newest thing that is a picture is fetched without waiting for the script.
  const made = await ask("/api/items?name=dot.png", { method: "POST", headers: { "content-type": "image/png" }, body: PNG });
  const id = ((await made.json()) as any).items[0].id;
  expect(await (await ask("/")).text()).toContain(`<link rel="preload" as="image" href="/api/items/${id}/raw">`);

  // A very full scratchpad is carried in part, and says so.
  await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "x".repeat(200_000) });
  await ask("/api/items", { method: "POST", headers: { "content-type": "text/plain" }, body: "y".repeat(200_000) });
  const part = await boot();
  expect(part.partial).toBe(true);
  expect(part.items.length).toBe(1);
  expect(part.items[0].text[0]).toBe("y");
  await ask("/api/archive-all", { method: "POST" });
});

test("each person has a scratchpad of their own, and there is one everybody shares", async () => {
  const dir3 = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const two = await createApp(dir3);
  const as = (login: string | null, path: string, init: RequestInit = {}) =>
    two.fetch(new Request(at + path, { ...init, headers: { ...(init.headers as Record<string, string>), ...(login ? { "tailscale-user-login": login, "tailscale-user-name": login.split("@")[0]! } : {}) } }));
  const texts = async (login: string | null, q = "") => ((await (await as(login, `/api/items${q}`)).json()) as any).items.map((i: any) => i.text);
  const add = async (login: string | null, body: string, q = "") =>
    ((await (await as(login, `/api/items${q}`, { method: "POST", headers: { "content-type": "text/plain" }, body })).json()) as any).items[0].id as string;

  const anas = await add("ana@example.com", "ana's secret");
  await add("ben@example.com", "ben's note");
  const shared = await add("ana@example.com", "for everyone", "?space=all");

  // Each sees their own, and nobody the other's.
  expect(await texts("ana@example.com")).toEqual(["ana's secret"]);
  expect(await texts("ben@example.com")).toEqual(["ben's note"]);
  expect(await texts("Ana@Example.com")).toEqual(["ana's secret"]);
  // The common one is the same for all, and it is all a device with no login has.
  expect(await texts("ben@example.com", "?space=all")).toEqual(["for everyone"]);
  expect(await texts(null)).toEqual(["for everyone"]);
  expect(await texts(null, "?space=mine")).toEqual(["for everyone"]);

  // Another person's thing is not there, by any route.
  expect((await as("ben@example.com", `/api/items/${anas}`)).status).toBe(404);
  expect((await as("ben@example.com", `/api/items/${anas}/raw`)).status).toBe(404);
  expect((await as(null, `/api/items/${anas}/raw`)).status).toBe(404);
  expect((await as("ben@example.com", `/api/items/${anas}`, { method: "DELETE" })).status).toBe(404);
  expect((await as("ben@example.com", `/api/items/${anas}/archive`, { method: "POST" })).status).toBe(404);
  expect((await as("ben@example.com", `/api/items/${anas}`, { method: "PATCH", body: JSON.stringify({ space: "mine" }) })).status).toBe(404);
  expect((await as("ana@example.com", `/api/items/${anas}/raw`)).status).toBe(200);
  expect((await as("ben@example.com", `/api/items/${shared}/raw`)).status).toBe(200);

  // The pages and the terminal routes follow the same rule.
  expect(await (await as("ana@example.com", "/")).text()).toContain("ana's secret");
  expect(await (await as("ben@example.com", "/")).text()).not.toContain("ana's secret");
  const everyone = await (await as("ben@example.com", "/all")).text();
  expect(everyone).toContain("for everyone");
  expect(everyone).not.toContain("ben's note");
  expect(everyone).toContain('"space":"all"');
  expect(await (await as(null, "/")).text()).toContain('"me":null');
  expect(await (await as("ben@example.com", "/raw")).text()).toBe("ben's note");
  expect(await (await as("ben@example.com", "/all/raw")).text()).toBe("for everyone");
  await as("ben@example.com", "/all", { method: "POST", body: "piped to all" });
  await as("ben@example.com", "/all/list.txt", { method: "PUT", body: "put to all" });
  await as("ben@example.com", "/mine.txt", { method: "PUT", body: "put to mine" });
  expect(await texts("ana@example.com", "?space=all")).toEqual(["put to all", "piped to all", "for everyone"]);
  expect(await texts("ben@example.com")).toEqual(["put to mine", "ben's note"]);

  // A thing moves from one's own to everybody's and back; archive-all touches one scratchpad only.
  await as("ana@example.com", `/api/items/${anas}`, { method: "PATCH", body: JSON.stringify({ space: "all" }) });
  expect(await texts("ben@example.com", "?space=all")).toContain("ana's secret");
  await as("ben@example.com", `/api/items/${anas}`, { method: "PATCH", body: JSON.stringify({ space: "mine" }) });
  expect(await texts("ben@example.com")).toContain("ana's secret");
  expect(await texts("ana@example.com")).toEqual([]);
  expect((await as(null, `/api/items/${shared}`, { method: "PATCH", body: JSON.stringify({ space: "mine" }) })).status).toBe(400);
  await as("ben@example.com", "/api/archive-all", { method: "POST" });
  expect(await texts("ben@example.com")).toEqual([]);
  expect((await texts("ana@example.com", "?space=all")).length).toBe(3);

  expect(await (await as("ana@example.com", "/api/me")).json()).toEqual({ login: "ana@example.com", name: "ana" });
  expect(await (await as(null, "/api/me")).json()).toEqual({ login: null, name: null });
  two.close();
  rmSync(dir3, { recursive: true, force: true });
});

test("what was pasted before there were private scratchpads goes to the first person named", async () => {
  const dir4 = mkdtempSync(join(tmpdir(), "pasta-test-"));
  // A database from before: no owner column.
  const { Database } = await import("bun:sqlite");
  const old = new Database(join(dir4, "pasta.db"), { create: true });
  old.exec("CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, archived INTEGER, stored TEXT NOT NULL, mime TEXT NOT NULL, name TEXT, size INTEGER NOT NULL, text TEXT, show TEXT)");
  old.exec("INSERT INTO items (id, created, stored, mime, size, text) VALUES ('aaa', 1, 'text', 'text/plain', 3, 'old'), ('bbb', 2, 'text', 'text/plain', 4, 'old2')");
  old.exec("UPDATE items SET archived = 5 WHERE id = 'bbb'");
  old.close();
  const moved = await createApp(dir4);
  const list = async (login: string | null, q = "") =>
    ((await (await moved.fetch(new Request(`${at}/api/items${q}`, { headers: login ? { "tailscale-user-login": login } : {} }))).json()) as any).items.map((i: any) => i.text);
  // Until someone is named it is nobody's, and not in the common one.
  expect(await list(null)).toEqual([]);
  expect(await list("first@example.com")).toEqual(["old"]);
  expect(await list("first@example.com", "?archived=1")).toEqual(["old2"]);
  expect(await list("second@example.com")).toEqual([]);
  expect(await list(null)).toEqual([]);
  moved.close();
  // And it stays theirs after a restart.
  const again = await createApp(dir4);
  expect(((await (await again.fetch(new Request(`${at}/api/items`, { headers: { "tailscale-user-login": "second@example.com" } }))).json()) as any).items).toEqual([]);
  expect(((await (await again.fetch(new Request(`${at}/api/items`, { headers: { "tailscale-user-login": "first@example.com" } }))).json()) as any).items.length).toBe(1);
  again.close();
  rmSync(dir4, { recursive: true, force: true });
});

test("nothing sent is refused", async () => {
  expect((await ask("/api/items", { method: "POST", body: "" })).status).toBe(400);
});

test("a thing on Everyone's scratchpad given a link can be seen by anyone at /<slug>", async () => {
  const dir5 = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const three = await createApp(dir5, undefined, "go/pasta/");
  const as = (login: string | null, path: string, init: RequestInit = {}) =>
    three.fetch(new Request(at + path, { ...init, headers: { ...(init.headers as Record<string, string>), ...(login ? { "tailscale-user-login": login } : {}) } }));
  const add = async (body: string, name = "", space = "all") =>
    ((await (await as("ana@example.com", `/api/items?space=${space}${name ? `&name=${name}` : ""}`, { method: "POST", headers: { "content-type": "text/plain" }, body })).json()) as any).items[0].id as string;
  const link = async (id: string, slug: unknown, login = "ana@example.com") =>
    as(login, `/api/items/${id}`, { method: "PATCH", body: JSON.stringify({ slug }) });

  const notes = await add("# Notes for Tuesday's meeting!\n\n- one\n- two");
  const again = await add("Notes for Tuesday's meeting!");
  const url = await add("https://www.example.com/some/Thing?x=1");
  const file = await add("x", "Report Q3.txt");

  // A name is made from the thing itself, and kept apart from any other's.
  expect(((await (await link(notes, true)).json()) as any).item.slug).toBe("notes-for-tuesday-s-meeting");
  expect(((await (await link(again, true)).json()) as any).item.slug).toBe("notes-for-tuesday-s-meeting-2");
  expect(((await (await link(url, true)).json()) as any).item.slug).toBe("example-com-some-thing");
  expect(((await (await link(file, true)).json()) as any).item.slug).toBe("report-q3");
  // With no words worth a name, a pasta shape and a number.
  for (const [body, name] of [["🍝🍝", ""], ["x", "image.png"], ["y", "Screenshot 2026-11-29 at 10.31.png"]]) {
    const slug = ((await (await link(await add(body!, encodeURIComponent(name!)), true)).json()) as any).item.slug as string;
    expect(slug).toMatch(/^[a-z]+-\d+$/);
    expect(SHAPES).toContain(slug.split("-")[0]!);
  }
  // Asking again keeps the name it has.
  expect(((await (await link(notes, true)).json()) as any).item.slug).toBe("notes-for-tuesday-s-meeting");

  // A chosen name is made kebab-case; one already used, or used by pasta, is refused.
  expect(((await (await link(again, "Standup Notes")).json()) as any).item.slug).toBe("standup-notes");
  expect((await link(file, "standup-notes")).status).toBe(409);
  expect((await link(file, "all")).status).toBe(400);
  expect((await link(file, "!!!")).status).toBe(400);
  // What is on a person's own scratchpad cannot be shared, and another person's is not there at all.
  const secret = await add("ana's secret", "", "mine");
  expect((await link(secret, true)).status).toBe(400);
  expect((await link(secret, "mine-now", "ben@example.com")).status).toBe(404);

  // Anyone, with a login or without, can see it through its link.
  const page = await as("ben@example.com", "/notes-for-tuesday-s-meeting", { headers: { accept: "text/html" } });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('class="app pad shared"');
  expect(html).toContain("Notes for Tuesday");
  expect(html).toContain('"link":"go/pasta"');
  // A terminal gets the thing itself, and so does /raw.
  expect(await (await as(null, "/notes-for-tuesday-s-meeting")).text()).toStartWith("# Notes");
  expect(await (await as(null, "/Standup-Notes/raw")).text()).toBe("Notes for Tuesday's meeting!");
  expect((await as(null, "/report-q3/raw?download")).headers.get("content-disposition")).toContain("attachment");
  expect((await as(null, "/nothing-here")).status).toBe(404);

  // Moved to a person's own scratchpad, a thing loses its link.
  await as("ana@example.com", `/api/items/${file}`, { method: "PATCH", body: JSON.stringify({ space: "mine" }) });
  expect((await as(null, "/report-q3")).status).toBe(404);
  expect(((await (await as("ana@example.com", `/api/items/${file}`)).json()) as any).item.slug).toBeNull();

  // An archived thing keeps its link; taking the link away ends it.
  await as("ana@example.com", `/api/items/${notes}/archive`, { method: "POST" });
  expect((await as(null, "/notes-for-tuesday-s-meeting")).status).toBe(200);
  await link(notes, null);
  expect((await as(null, "/notes-for-tuesday-s-meeting")).status).toBe(404);

  three.close();
  rmSync(dir5, { recursive: true, force: true });
});
