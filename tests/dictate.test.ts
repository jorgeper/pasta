// Dictation: the microphone beside the paste box, and the socket at `/api/dictate` that passes the page's audio to
// saywhat and saywhat's words back. Here saywhat is a fake one, on a port of its own: no GPU, no model.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open, run, type Running, start } from "spacemonkey";
import { pastaDef } from "../src/app.ts";
import { type Saywhat, saywhatFrom } from "../src/dictate.ts";

const TOKEN = "sw_secret_for_pasta_0123456789";

/** What the fake saywhat was sent and told, in order, by every stream opened to it. */
let heard: string[];
/** How the fake answers a new stream: "ok", or a refusal before the upgrade. */
let mode: "ok" | "refuse";

type Fake = { authorized: boolean };
const fake = Bun.serve<Fake, never>({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req, srv) {
    if (mode === "refuse") return new Response("no", { status: 401 });
    const authorized = req.headers.get("authorization") === `Bearer ${TOKEN}`;
    return srv.upgrade(req, { data: { authorized } }) ? undefined : new Response("not a socket", { status: 400 });
  },
  websocket: {
    open(ws) {
      heard.push(`open ${ws.data.authorized ? "with the token" : "without it"}`);
      ws.send(JSON.stringify({ type: "session.created", session: { id: "s1" } }));
    },
    message(ws, m) {
      if (typeof m === "string") {
        const e = JSON.parse(m) as { type: string };
        heard.push(e.type);
        if (e.type === "session.close") {
          ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: "item_1", transcript: "hola pasta", language: "es-ES" }));
          ws.close(1000, "done");
        }
        return;
      }
      heard.push(`audio ${m.byteLength}`);
      ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.delta", item_id: "item_1", text: `heard ${m.byteLength}`, delta: null }));
    },
    close() {
      heard.push("closed");
    },
  },
});
const fakeUrl = `ws://127.0.0.1:${fake.port}/v1/realtime`;

let dir: string;
let app: Running;
/** Where saywhat is, as the running pasta was told; a test may point it elsewhere. */
const saywhat: Saywhat = { url: fakeUrl, token: TOKEN };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pasta-dictate-"));
  const def = pastaDef({ dataDir: join(dir, "data"), saywhat });
  const io = { out: () => {}, err: () => {} };
  expect(await run(def, ["setup"], io, { home: join(dir, "home") })).toBe(0);
  app = await start(def, join(dir, "home"), { port: 0, pagePort: 0, log: () => {} });
});
afterAll(() => {
  app.stop();
  fake.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  saywhat.url = fakeUrl;
  mode = "ok";
});
heard = [];
mode = "ok";

/** A socket to `/api/dictate`, as the page opens it, with what came back and how it closed. */
async function dictate(headers: Record<string, string> = {}) {
  heard = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.pagePort}/api/dictate`, { headers, protocols: ["saywhat"] } as unknown as string[]);
  ws.binaryType = "arraybuffer";
  const got: { type: string; [k: string]: unknown }[] = [];
  const closed = Promise.withResolvers<number>();
  ws.onmessage = (m) => got.push(JSON.parse(m.data as string));
  ws.onclose = (e) => closed.resolve(e.code);
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)));
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10);
    expect(check()).toBe(true);
  };
  return { ws, got, closed: closed.promise, until };
}

test("the relay opens saywhat's stream with pasta's token, and passes audio one way and words the other, unchanged", async () => {
  const s = await dictate({ "tailscale-user-login": "ana@example.com" });
  expect(s.ws.protocol).toBe("saywhat");
  // Audio said before saywhat's stream is ready is kept, and sent when it is.
  s.ws.send(JSON.stringify({ type: "session.update", session: { language: "auto" } }));
  s.ws.send(new Uint8Array(3200));
  await s.until(() => s.got.some((e) => e.type.endsWith(".delta")));
  s.ws.send(new Uint8Array(1600));
  await s.until(() => s.got.filter((e) => e.type.endsWith(".delta")).length === 2);
  s.ws.send(JSON.stringify({ type: "session.close" }));
  // saywhat's last words come, then it closes, and so does the page's socket.
  expect(await s.closed).toBe(1000);
  expect(s.got.map((e) => e.type)).toEqual([
    "session.created",
    "conversation.item.input_audio_transcription.delta",
    "conversation.item.input_audio_transcription.delta",
    "conversation.item.input_audio_transcription.completed",
  ]);
  expect(s.got.map((e) => e.text ?? e.transcript).filter(Boolean)).toEqual(["heard 3200", "heard 1600", "hola pasta"]);
  await Bun.sleep(20);
  expect(heard).toEqual(["open with the token", "session.update", "audio 3200", "audio 1600", "session.close", "closed"]);
});

test("a person with no login may dictate too, as they may paste; closing the page's socket closes saywhat's", async () => {
  const s = await dictate();
  await s.until(() => s.got.length === 1);
  s.ws.close(1000);
  await s.closed;
  for (let i = 0; i < 100 && !heard.includes("closed"); i++) await Bun.sleep(10);
  expect(heard).toEqual(["open with the token", "closed"]);
});

test("saywhat not answering, or refusing pasta: the page is told in words, and its socket closes", async () => {
  saywhat.url = "ws://127.0.0.1:9/v1/realtime";
  const gone = await dictate();
  expect(await gone.closed).toBe(1011);
  expect(gone.got).toEqual([{ type: "error", error: { code: "unreachable", message: "saywhat could not be reached, or did not let pasta in." } }]);

  saywhat.url = fakeUrl;
  mode = "refuse";
  const refused = await dictate();
  expect(await refused.closed).toBe(1011);
  expect(refused.got[0]!.error).toMatchObject({ code: "unreachable" });
});

test("another site's page cannot open it, and a Funnel request is refused", async () => {
  const at = `http://127.0.0.1:${app.pagePort}/api/dictate`;
  const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
  expect((await fetch(at, { headers: { ...upgrade, origin: "https://evil.example", "sec-fetch-site": "cross-site" } })).status).toBe(403);
  expect((await fetch(at, { headers: { ...upgrade, "tailscale-funnel-request": "?1" } })).status).toBe(403);
});

test("the microphone follows the setting: with saywhat set up it is beside the box, and the token is nowhere the browser sees", async () => {
  const at = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${app.pagePort}${path}`, init);
  const html = await (await at("/")).text();
  expect(html).toMatch(/<tofu-dictate for="box"[^>]*\beffect="blob"/);
  expect(JSON.parse(/<script type="application\/json" id="boot">(.*?)<\/script>/s.exec(html)![1]!).dictate).toBe(true);
  const worklet = await at("/dictate-worklet.js");
  expect(worklet.headers.get("content-type")).toStartWith("text/javascript");
  expect(await worklet.text()).toContain("registerProcessor");
  // Not the token, and not where saywhat is.
  const js = await (await at("/app.js")).text();
  for (const seen of [html, js, await (await at("/api/me")).text()]) {
    expect(seen).not.toContain(TOKEN);
    expect(seen).not.toContain(`:${fake.port}`);
  }
});

test("without saywhat there is no microphone and nothing at /api/dictate; a shared thing's page never has one", async () => {
  const bare = mkdtempSync(join(tmpdir(), "pasta-dictate-"));
  const off = await open(pastaDef({ dataDir: bare }), bare);
  const html = await (await off.fetch(new Request("http://pasta.test/"))).text();
  expect(html).not.toContain("tofu-dictate");
  expect(html).not.toContain("__MIC__");
  expect(JSON.parse(/<script type="application\/json" id="boot">(.*?)<\/script>/s.exec(html)![1]!).dictate).toBe(false);
  expect((await off.fetch(new Request("http://pasta.test/api/dictate"))).status).toBe(404);
  off.stop();
  rmSync(bare, { recursive: true, force: true });

  const on = mkdtempSync(join(tmpdir(), "pasta-dictate-"));
  const withMic = await open(pastaDef({ dataDir: on, saywhat }), on);
  const add = await withMic.fetch(new Request("http://pasta.test/all", { method: "POST", body: "shared words" }));
  const id = /\/api\/items\/([a-z0-9]+)\/raw/.exec(await add.text())![1]!;
  const linked = (await (await withMic.fetch(new Request(`http://pasta.test/api/items/${id}`, { method: "PATCH", body: JSON.stringify({ slug: "spoken" }) }))).json()) as { item: { slug: string } };
  const shared = await (await withMic.fetch(new Request(`http://pasta.test/${linked.item.slug}`, { headers: { accept: "text/html" } }))).text();
  expect(shared).toContain("shared words");
  expect(shared).not.toContain("tofu-dictate");
  expect(shared).not.toContain("__MIC__");
  withMic.stop();
  rmSync(on, { recursive: true, force: true });
});

test("the settings: no address is no dictation, and a wrong one, or one with no token, is said at once", () => {
  expect(saywhatFrom({})).toBeNull();
  expect(saywhatFrom({ PASTA_SAYWHAT_TOKEN: "t" })).toBeNull();
  expect(saywhatFrom({ PASTA_SAYWHAT_URL: "ws://127.0.0.1:8093/v1/realtime", PASTA_SAYWHAT_TOKEN: " t " })).toEqual({ url: "ws://127.0.0.1:8093/v1/realtime", token: "t" });
  expect(() => saywhatFrom({ PASTA_SAYWHAT_URL: "https://box.ts.net:8443/v1/realtime", PASTA_SAYWHAT_TOKEN: "t" })).toThrow(/ws:\/\/ or wss:\/\//);
  expect(() => saywhatFrom({ PASTA_SAYWHAT_URL: "ws://127.0.0.1:8093/v1/realtime" })).toThrow(/PASTA_SAYWHAT_TOKEN/);
  expect(() => saywhatFrom({ PASTA_SAYWHAT_URL: "not an address", PASTA_SAYWHAT_TOKEN: "t" })).toThrow(/not an address/);
});
