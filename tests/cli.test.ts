// The command line and the tools for agents: the same methods the page's API calls, reached through the core's
// own port with a token. Who may call what is decided in methods.ts, and checked here.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, type Running, start } from "spacemonkey";
import { testDef } from "./pasta.ts";

let dir: string;
let app: Running;
let out: string[];
let err: string[];
const def = () => testDef({ dataDir: join(dir, "data"), link: "go/pasta" });
const io = (input?: string) => ({ out: (s: string) => void out.push(s), err: (s: string) => void err.push(s), ...(input === undefined ? {} : { input: async () => input }) });
/** `pasta <words>`, as the owner on this machine. */
const pasta = (...words: string[]) => run(def(), words, io(), { home: join(dir, "home"), port: app.port });
/** The id a command printed first on its last line. */
const idOf = () => out.at(-1)!.split(" ")[0]!;

/** A request to the page's port, as Tailscale would send it for `login`; with none, it is from the tests' own person. */
const page = (path: string, login: string | null = null, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${app.pagePort}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), ...(login ? { "tailscale-user-login": login } : {}) } });
const texts = async (login: string, q = "") => ((await (await page(`/api/items${q}`, login)).json()) as { items: { text: string }[] }).items.map((i) => i.text);
/** What is on Everyone's scratchpad, as the page shows it to a person. */
const everyone = () => texts("ben@example.com", "?space=all");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pasta-cli-"));
  out = [];
  err = [];
  expect(await run(def(), ["setup"], io(), { home: join(dir, "home") })).toBe(0);
  app = await start(def(), join(dir, "home"), { port: 0, pagePort: 0 });
});
afterAll(() => {
  app.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("add, list and raw: the owner has no login, so they are about Everyone's scratchpad", async () => {
  expect(await pasta("add", "first words")).toBe(0);
  const first = idOf();
  expect(out.at(-1)).toBe(`${first}  first words`);
  // What is piped in is taken as it is.
  expect(await run(def(), ["add", "-", "--name", "notes.md"], io("# piped\nin\n"), { home: join(dir, "home"), port: app.port })).toBe(0);
  expect(await pasta("list")).toBe(0);
  expect(out.at(-1)!.split("\n").map((l) => l.split("  ")[1])).toEqual(["# piped", "first words"]);
  expect(await pasta("raw")).toBe(0);
  expect(out.at(-1)).toBe("# piped\nin\n");
  expect(await pasta("raw", "--id", first)).toBe(0);
  expect(out.at(-1)).toBe("first words");
  // The page shows the same things on Everyone's: it is the one store.
  expect(await everyone()).toEqual(["# piped\nin\n", "first words"]);
  expect(await (await page("/all/raw")).text()).toBe("# piped\nin\n");
});

test("shelving, restoring, linking and tossing are commands too", async () => {
  await pasta("add", "Deploy checklist");
  const id = idOf();
  expect(await pasta("archive", id)).toBe(0);
  expect(await everyone()).not.toContain("Deploy checklist");
  expect(await pasta("list", "--archived", "--q", "checklist")).toBe(0);
  expect(out.at(-1)).toStartWith(id);
  expect(await pasta("restore", id)).toBe(0);
  expect(await pasta("link", id)).toBe(0);
  expect(out.at(-1)).toBe("go/pasta/deploy-checklist");
  expect(await (await page("/deploy-checklist")).text()).toBe("Deploy checklist");
  expect(await pasta("link", id, "--name", "all")).toBe(1);
  expect(err.at(-1)).toContain("taken by pasta itself");
  expect(await pasta("unlink", id)).toBe(0);
  expect((await page("/deploy-checklist")).status).toBe(404);
  expect(await pasta("show", id, "--as", "markdown")).toBe(0);
  expect(await pasta("get", id)).toBe(0);
  expect(JSON.parse(out.at(-1)!)).toMatchObject({ id, show: "markdown", owner: "" });
  expect(await pasta("delete", id)).toBe(0);
  expect(await pasta("get", id)).toBe(1);
  expect(err.at(-1)).toBe("no such pasta");
  expect(await pasta("clear")).toBe(0);
  expect(out.at(-1)).toMatch(/^Shelved \d+\.$/);
  expect(await everyone()).toEqual([]);
});

test("put keeps a file from this machine, by its whole path", async () => {
  const file = join(dir, "pixel.png");
  writeFileSync(file, Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0)));
  expect(await pasta("put", file)).toBe(0);
  const id = idOf();
  expect(out.at(-1)).toContain("pixel.png (image/png, 70 bytes)");
  expect((await page(`/api/items/${id}/raw`)).headers.get("content-type")).toBe("image/png");
  expect(await pasta("raw")).toBe(0);
  expect(out.at(-1)).toContain(`is a file: /api/items/${id}/raw`);
  expect(await pasta("put", "pixel.png")).toBe(1);
  expect(err.at(-1)).toContain("whole path");
  expect(await pasta("put", join(dir, "nothing.png"))).toBe(1);
  await pasta("delete", id);
});

test("the owner alone may act on a person's scratchpad, with --for", async () => {
  expect(await pasta("add", "for ana only", "--for", "Ana@Example.com")).toBe(0);
  const id = idOf();
  expect(await texts("ana@example.com")).toEqual(["for ana only"]);
  expect(await texts("ben@example.com")).toEqual([]);
  expect(await everyone()).toEqual([]);
  expect(await pasta("list", "--for", "ana@example.com")).toBe(0);
  expect(out.at(-1)).toStartWith(id);
  expect(await pasta("move", id, "all")).toBe(0);
  expect(await everyone()).toEqual(["for ana only"]);
  expect(await pasta("move", id, "mine")).toBe(1); // the owner has no scratchpad of their own
  expect(await pasta("move", id, "mine", "--for", "ben@example.com")).toBe(0);
  expect(await texts("ben@example.com")).toEqual(["for ana only"]);
  await pasta("delete", id);
});

test("a pot is made by the owner, and only the people in it see it", async () => {
  const say = (login: string, path: string, body: string) => page(path, login, { method: "POST", headers: { "content-type": "text/plain" }, body });
  expect(await pasta("pot", "make", "Ana & Ben", "ana@example.com", "Ben@Example.com")).toBe(0);
  expect(out.at(-1)).toBe("ana-ben  Ana & Ben  ana@example.com, ben@example.com");
  expect(await pasta("pot", "make", "ana-ben")).toBe(1);
  expect(err.at(-1)).toContain("already");
  expect(await pasta("pot", "make", "all")).toBe(1);
  expect(await pasta("pot", "make", "🍝")).toBe(1);
  expect(err.at(-1)).toContain("--name");
  // A title can be anything; its address can be chosen.
  expect(await pasta("pot", "make", "🍝 night", "--name", "Dinner")).toBe(0);
  expect(out.at(-1)).toBe("dinner  🍝 night  (nobody yet)");
  expect(await pasta("pot", "delete", "dinner")).toBe(0);

  // Ana pastes into it; Ben sees it, Cleo and a device with no login do not, and it is not on anyone's own.
  expect((await say("ana@example.com", "/api/items?space=ana-ben", "for the two of us")).status).toBe(201);
  expect(await texts("ben@example.com", "?space=ana-ben")).toEqual(["for the two of us"]);
  expect((await page("/api/items?space=ana-ben", "cleo@example.com")).status).toBe(404);
  expect((await page("/api/items?space=ana-ben")).status).toBe(404);
  expect(await texts("ana@example.com")).toEqual([]);
  const id = ((await (await page("/api/items?space=ana-ben", "ben@example.com")).json()) as { items: { id: string }[] }).items[0]!.id;
  expect((await page(`/api/items/${id}`, "cleo@example.com")).status).toBe(404);
  expect(await (await page("/pot/ana-ben/raw", "ben@example.com")).text()).toBe("for the two of us");
  expect((await page("/pot/ana-ben", "cleo@example.com")).status).toBe(404);

  // Its page says where it is, and the switch lists the pots the person is in.
  const html = await (await page("/pot/ana-ben", "ana@example.com")).text();
  expect(html).toContain("<title>Pasta · Ana &#38; Ben</title>");
  expect(html).toContain('<div class="t-menu-label">Pots</div><a class="t-menu-item" href="/">Mine</a><a class="t-menu-item" href="/all">Everyone</a>');
  expect(html).toContain('href="/pot/ana-ben" aria-current="page">Ana &#38; Ben</a>');
  const boot = JSON.parse(/<script type="application\/json" id="boot">(.*?)<\/script>/s.exec(html)![1]!);
  expect(boot).toMatchObject({ space: "ana-ben", pots: [{ name: "ana-ben", title: "Ana & Ben" }] });
  expect(await (await page("/", "cleo@example.com")).text()).not.toContain("popovertarget=\"places\"");

  // Things move in and out, and cannot be linked while in it.
  expect((await page(`/api/items/${id}`, "ben@example.com", { method: "PATCH", body: JSON.stringify({ slug: true }) })).status).toBe(400);
  expect((await page(`/api/items/${id}`, "ben@example.com", { method: "PATCH", body: JSON.stringify({ space: "mine" }) })).status).toBe(200);
  expect(await texts("ben@example.com")).toEqual(["for the two of us"]);
  expect((await page(`/api/items/${id}`, "ben@example.com", { method: "PATCH", body: JSON.stringify({ space: "ana-ben" }) })).status).toBe(200);
  expect((await page(`/api/items/${id}`, "cleo@example.com", { method: "PATCH", body: JSON.stringify({ space: "ana-ben" }) })).status).toBe(404);

  // Only the owner makes pots and says who is in them: a person in one cannot.
  const rpc = (method: string, params: object, login: string) =>
    fetch(`http://127.0.0.1:${app.pagePort}/rpc`, { method: "POST", headers: { "content-type": "application/json", "tailscale-user-login": login }, body: JSON.stringify({ method, params }) });
  expect(await (await rpc("pot.add", { name: "ana-ben", people: ["cleo@example.com"] }, "ana@example.com")).json()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await (await rpc("pot.list", {}, "ben@example.com")).json()).toMatchObject({ ok: true, result: [{ name: "ana-ben" }] });
  expect(await (await rpc("pot.list", {}, "cleo@example.com")).json()).toEqual({ ok: true, result: [] });

  // The owner reaches every pot from the command line.
  expect(await pasta("add", "from the owner", "--space", "ana-ben")).toBe(0);
  expect(await pasta("list", "--space", "ana-ben")).toBe(0);
  expect(out.at(-1)!.split("\n").length).toBe(2);
  expect(await pasta("list", "--space", "nope")).toBe(1);

  // Taken out, Ben no longer sees it; put back, he does.
  expect(await pasta("pot", "remove", "ana-ben", "ben@example.com")).toBe(0);
  expect(out.at(-1)).toBe("ana-ben  Ana & Ben  ana@example.com");
  expect((await page("/api/items?space=ana-ben", "ben@example.com")).status).toBe(404);
  expect((await page(`/api/items/${id}`, "ben@example.com")).status).toBe(404);
  expect(await pasta("pot", "add", "ana-ben", "ben@example.com", "cleo@example.com")).toBe(0);
  expect(await texts("cleo@example.com", "?space=ana-ben")).toEqual(["from the owner", "for the two of us"]);
  // Renamed, it keeps its address; a pot can be named by its title too.
  expect(await pasta("pot", "rename", "Ana & Ben", "Ana, Ben & Cleo")).toBe(0);
  expect(await pasta("pot", "list")).toBe(0);
  expect(out.at(-1)).toBe("ana-ben  Ana, Ben & Cleo  ana@example.com, ben@example.com, cleo@example.com");

  // A pot with things in it is only deleted with them.
  expect(await pasta("pot", "delete", "ana-ben")).toBe(1);
  expect(err.at(-1)).toContain("has 2 things in it");
  expect(await pasta("pot", "delete", "ana-ben", "--toss")).toBe(0);
  expect(out.at(-1)).toBe("Deleted ana-ben, and tossed 2.");
  expect((await page(`/api/items/${id}`, "ana@example.com")).status).toBe(404);
  expect(await pasta("pot", "list")).toBe(0);
  expect(out.at(-1)).toBe("No pots yet.");
});

test("an agent's tools and interactive views reach Everyone's scratchpad and nobody's own", async () => {
  expect(await pasta("token", "create", "helper")).toBe(0);
  const token = out.at(-1)!;
  let n = 0;
  const mcp = async (method: string, params: object = {}) =>
    (await (
      await fetch(`http://127.0.0.1:${app.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
      })
    ).json()) as any;
  const tool = async (name: string, args: object = {}) => {
    const { result, error } = await mcp("tools/call", { name, arguments: args });
    return error ? { refused: error.message as string } : { text: result.content[0].text as string, isError: result.isError as boolean };
  };

  const tools = (await mcp("tools/list")).result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
  expect(tools.map((t) => t.name).sort()).toEqual(["about", "add", "get", "list", "me", "paste_browse", "paste_draft", "paste_send", "raw", "status"]);
  expect(Object.fromEntries(tools.map((t) => [t.name, t.annotations.readOnlyHint]))).toMatchObject({
    add: false, list: true, get: true, raw: true, paste_browse: true, paste_draft: true, paste_send: false,
  });

  // What an agent adds is on Everyone's scratchpad, and every open page is told.
  const stream = await page("/api/events");
  const reader = stream.body!.getReader();
  const heard = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await heard()).toContain("retry:");
  const made = JSON.parse((await tool("add", { text: "from the agent", space: "mine" })).text!);
  expect(made).toMatchObject({ text: "from the agent", owner: "" });
  expect(await heard()).toContain("event: change\n");
  await reader.cancel();
  expect(await everyone()).toEqual(["from the agent"]);
  expect((await tool("raw")).text).toBe("from the agent");
  expect(JSON.parse((await tool("list")).text!).map((i: { text: string }) => i.text)).toEqual(["from the agent"]);

  // A person's own scratchpad is not there for an agent: not listed, not fetched by id, not reached with `for`.
  await page("/api/items", "ana@example.com", { method: "POST", headers: { "content-type": "text/plain" }, body: "ana's secret" });
  const secret = ((await (await page("/api/items", "ana@example.com")).json()) as { items: { id: string }[] }).items[0]!.id;
  expect(JSON.parse((await tool("list", { space: "mine" })).text!).map((i: { text: string }) => i.text)).toEqual(["from the agent"]);
  expect(await tool("get", { id: secret })).toEqual({ text: "no such pasta", isError: true });
  expect(await tool("raw", { id: secret })).toEqual({ text: "no such pasta", isError: true });
  expect(await tool("list", { for: "ana@example.com" })).toEqual({ text: "only the owner may act for someone else", isError: true });
  // Nor is a pot.
  await pasta("pot", "make", "agents-out", "ana@example.com");
  expect(await tool("list", { space: "agents-out" })).toEqual({ text: "there is no pot called “agents-out”", isError: true });
  expect(await tool("add", { text: "sneaking in", space: "agents-out" })).toEqual({ text: "there is no pot called “agents-out”", isError: true });
  await pasta("pot", "delete", "agents-out");

  // Nothing that removes, hides or shares is a tool, and the core refuses the call itself too.
  for (const name of ["delete", "archive", "restore", "clear", "show", "move", "link", "unlink", "put", "token_create"]) {
    expect(await tool(name, { id: made.id })).toEqual({ refused: "There is no such tool." });
  }
  const rpc = async (method: string, params: object) =>
    (await (await fetch(`http://127.0.0.1:${app.port}/rpc`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }) })).json()) as any;
  expect(await rpc("delete", { id: made.id })).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await rpc("put", { path: "/etc/hostname" })).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await everyone()).toEqual(["from the agent"]);

  const browse = async (args: object = {}) => (await mcp("tools/call", { name: "paste_browse", arguments: args })).result;
  expect((await browse()).structuredContent).toMatchObject({
    pot: "all", pots: [{ id: "all", title: "Everyone" }], selected: { id: made.id, text: "from the agent" },
  });
  expect((await browse({ id: secret })).isError).toBe(true);
  const draft = { pot: "all", text: "# Draft", name: "notes.md" };
  const send = { ...draft, request: crypto.randomUUID() };
  for (const pot of ["mine", "agents-out"]) {
    expect((await browse({ pot })).isError).toBe(true);
    expect((await tool("paste_draft", { ...draft, pot })).isError).toBe(true);
    expect((await tool("paste_send", { ...send, pot })).isError).toBe(true);
  }
  expect((await tool("paste_draft", draft)).isError).toBe(false);
  expect(await everyone()).toEqual(["from the agent"]);
  const sent = await tool("paste_send", send);
  expect(sent.isError).toBe(false);
  expect(await tool("paste_send", send)).toEqual(sent);
  expect((await tool("paste_send", { ...send, text: "changed" })).isError).toBe(true);
  expect(await everyone()).toEqual(["# Draft", "from the agent"]);
  expect((await browse({ limit: 1 })).structuredContent.items).toHaveLength(1);
  expect((await browse({ q: "NOTES" })).structuredContent.selected).toMatchObject({ text: draft.text, name: draft.name });
  expect((await browse({ q: "agent" })).structuredContent.selected.id).toBe(made.id);
  expect((await browse({ q: "%" })).structuredContent.selected).toBeNull();

  // Revoked, the token is nothing.
  await pasta("token", "revoke", "helper");
  expect((await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" })).status).toBe(401);
});

test("about says what is running: pasta, and the Space Monkey and Tofu it is built on", async () => {
  expect(await pasta("about", "--json")).toBe(0);
  expect(JSON.parse(out.at(-1)!)).toMatchObject({ name: "pasta", title: "Pasta", version: expect.stringMatching(/^\d+\.\d+\.\d+/), kit: expect.stringMatching(/^\d+\.\d+\.\d+/) });
});

test("the page's port never takes a token, lets a member call only what a member may, and refuses Funnel there too", async () => {
  const rpc = (method: string, params: object, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${app.pagePort}/rpc`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ method, params }) });
  expect(await (await rpc("me", {}, { "tailscale-user-login": "ben@example.com" })).json()).toEqual({ ok: true, result: { kind: "person", id: "ben@example.com", role: "member" } });
  expect(await (await rpc("list", {})).json()).toMatchObject({ ok: true });
  expect(await (await rpc("put", { path: "/etc/hostname" })).json()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await (await rpc("token.create", { name: "sneak" })).json()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await (await rpc("list", { for: "ana@example.com" }, { "tailscale-user-login": "ben@example.com" })).json()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect((await rpc("list", {}, { "tailscale-funnel-request": "?1" })).status).toBe(403);
  expect((await rpc("list", {}, { origin: "https://evil.example" })).status).toBe(403);
  // The core's port is not for anything that came through Tailscale.
  expect((await fetch(`http://127.0.0.1:${app.port}/rpc`, { method: "POST", headers: { "tailscale-user-login": "ana@example.com" }, body: "{}" })).status).toBe(403);
});

test("a name Tailscale sends encoded is read as it was written", async () => {
  const res = await fetch(`http://127.0.0.1:${app.pagePort}/api/me`, { headers: { "tailscale-user-login": "Renee@Example.com", "tailscale-user-name": "=?utf-8?q?Ren=C3=A9e_Dupont?=" } });
  expect(await res.json()).toEqual({ login: "renee@example.com", name: "Renée Dupont" });
});
