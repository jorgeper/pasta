// Pasta as it is installed: who is looking is the kit's to say, from the network in the home's config.toml, and
// Pasta's own settings are read from that home. Nothing here names a person in a header of the test's own making
// except where a tailnet would.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { open } from "spacemonkey";
import { pastaDef } from "../src/app.ts";
import { settingsIn } from "../src/settings.ts";

// The ports are the kit's to read, from the environment first: a shell that set them for a trial is not this test's.
delete process.env.PASTA_PORT;
delete process.env.PASTA_PAGE_PORT;

const scratch = () => mkdtempSync(join(tmpdir(), "pasta-signin-"));
const rpc = (method: string, headers: Record<string, string> = {}) =>
  new Request("http://127.0.0.1:7378/rpc", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ method, params: {} }) });

test("with the kit's sign-in link, nothing of anyone's is answered until a browser is signed in", async () => {
  const home = scratch();
  const settings = settingsIn(home);
  expect(settings).toMatchObject({ admin: userInfo().username.toLowerCase(), url: "http://127.0.0.1:7378", dataDir: join(home, "state", "data") });
  const app = await open(pastaDef(settings), home);
  const get = (path: string, accept = "*/*") => app.fetch(new Request("http://127.0.0.1:7378" + path, { headers: { accept } }));
  try {
    // The kit shows how to sign in at whatever page a browser asks for, and none of them is Pasta's own.
    for (const path of ["/", "/all", "/pot/trips", "/some-link"]) {
      const page = await get(path, "text/html");
      expect(page.status).toBe(200);
      const body = await page.text();
      expect(body).toContain("pasta web link");
      expect(body).not.toContain("tofu-shell");
    }
    for (const path of ["/api/items", "/api/me", "/raw", "/app.js", "/some-link"]) expect((await get(path)).status).toBe(401);
    expect((await app.fetch(new Request("http://127.0.0.1:7378/api/items", { method: "POST", body: "words" }))).status).toBe(401);
    expect(((await (await app.fetch(rpc("list"))).json()) as { error: { code: string } }).error.code).toBe("signed_out");
    // A tab and a home screen draw the app before anyone is signed in, and that is all anyone is given.
    for (const path of ["/icon.svg", "/favicon.ico", "/apple-touch-icon.png", "/manifest.webmanifest"]) expect((await get(path)).status).toBe(200);
    expect((await app.fetch(new Request("http://127.0.0.1:7378/icon.svg", { method: "POST", body: "x" }))).status).toBe(401);
    // A login in a header means nothing here: that is a tailnet's way in, and this is not on one.
    expect((await app.fetch(new Request("http://127.0.0.1:7378/api/items", { headers: { "tailscale-user-login": "ana@example.com" } }))).status).not.toBe(200);
  } finally {
    app.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("on a tailnet, Tailscale's word names the person and the login in config.toml is the administrator", async () => {
  const home = scratch();
  writeFileSync(join(home, "config.toml"), '[network]\nmode = "tailscale"\nhost = "pasta.example.ts.net"\n\n[admin]\nlogin = "Ana@Example.com"\n');
  const settings = settingsIn(home);
  expect(settings).toMatchObject({ admin: "ana@example.com", url: "https://pasta.example.ts.net" });
  const app = await open(pastaDef(settings), home);
  const me = async (login?: string) => (await (await app.fetch(rpc("me", login ? { "tailscale-user-login": login } : {}))).json()) as { ok: boolean; result?: { id: string; administrator?: boolean } };
  try {
    expect((await me("ana@example.com")).result).toMatchObject({ id: "ana@example.com", administrator: true });
    const ben = (await me("ben@example.com")).result!;
    expect([ben.id, ben.administrator]).toEqual(["ben@example.com", undefined]);
    // Administration says how people are signed in, in the kit's words.
    const seen = (await (await app.fetch(new Request("https://pasta.example.ts.net/rpc", { method: "POST", headers: { "content-type": "application/json", "tailscale-user-login": "ana@example.com", host: "pasta.example.ts.net", origin: "https://pasta.example.ts.net" }, body: JSON.stringify({ method: "admin.inspect", params: {} }) }))).json()) as { result?: { provider: string; origin: string } };
    expect(seen.result).toMatchObject({ provider: "Tailscale", origin: "https://pasta.example.ts.net" });
    // A device Tailscale names nobody for is let in to nothing: there are no guests, and no page to sign in on.
    expect((await me()).ok).toBe(false);
    expect((await app.fetch(new Request("http://127.0.0.1:7378/api/items"))).status).toBe(401);
    expect((await app.fetch(new Request("http://127.0.0.1:7378/all", { headers: { accept: "text/html" } }))).status).toBe(401);
    // Each person has a scratchpad of their own.
    const as = (login: string, init: RequestInit = {}) => app.fetch(new Request("http://127.0.0.1:7378/api/items", { ...init, headers: { "tailscale-user-login": login, "content-type": "text/plain" } }));
    expect((await as("ana@example.com", { method: "POST", body: "ana's" })).status).toBe(201);
    expect(((await (await as("ana@example.com")).json()) as { items: unknown[] }).items.length).toBe(1);
    expect(((await (await as("ben@example.com")).json()) as { items: unknown[] }).items.length).toBe(0);
  } finally {
    app.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("pasta's own settings are in the home, [pasta] in config.toml and the token in .env, and the address is the kit's", () => {
  const home = scratch();
  try {
    writeFileSync(join(home, "config.toml"), '[core]\nport = 4100\n\n[pasta]\nlink = "go/pasta"\nmax_mb = 20\nsaywhat_url = "ws://127.0.0.1:8093/v1/realtime"\n');
    writeFileSync(join(home, ".env"), "PASTA_TOKEN=owner\nPASTA_SAYWHAT_TOKEN=secret\n");
    // The address is the kit's to work out, here from the port its config names.
    expect(settingsIn(home)).toMatchObject({ link: "go/pasta", maxMb: 20, url: "http://127.0.0.1:4101", saywhat: { url: "ws://127.0.0.1:8093/v1/realtime", token: "secret" } });
    // Pasta's own are not taken from the environment.
    Object.assign(process.env, { PASTA_LINK: "go/p", PASTA_MAX_MB: "5" });
    expect(settingsIn(home)).toMatchObject({ link: "go/pasta", maxMb: 20 });
    // A setting that is not what it should be is passed over.
    writeFileSync(join(home, "config.toml"), '[pasta]\nmax_mb = "lots"\n');
    expect(settingsIn(home)).toMatchObject({ url: "http://127.0.0.1:7378", maxMb: 100 });
    // Without a stream to open there is no dictation, whatever token is kept.
    writeFileSync(join(home, "config.toml"), "");
    expect(settingsIn(home).saywhat).toBeNull();
  } finally {
    delete process.env.PASTA_LINK;
    delete process.env.PASTA_MAX_MB;
    rmSync(home, { recursive: true, force: true });
  }
});
