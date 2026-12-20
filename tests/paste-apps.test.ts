import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type Caller, open } from "spacemonkey";
import { enablePersonalPots } from "../src/access.ts";
import { pastaDef } from "../src/app.ts";

test("an OAuth app sees and uses only the approved pot and actions, including Mine", async () => {
  const home = join(import.meta.dir, "..", "data", crypto.randomUUID());
  const url = "https://pasta.test";
  const resource = url + "/mcp";
  const redirect = "https://client.test/callback";
  const def = pastaDef({ dataDir: home, admin: "root", url });
  enablePersonalPots(def.permissions!);
  let app = await open(def, home);
  const root: Caller = { kind: "person", person: { id: "root", role: "member" } };
  const admin = (data: object) => app.core.callNow(root, "admin.change", { request: JSON.stringify(data) });
  const actions = ["items.read", "items.createText"];
  const grant = async (pot: string, scopes: string[]) => {
    const headers = { "tailscale-user-login": "root", host: new URL(url).host, origin: url };
    const verifier = crypto.randomUUID() + crypto.randomUUID();
    const query = new URLSearchParams({
      response_type: "code", client_id: "demo", redirect_uri: redirect, scope: actions.join(" "), resource,
      state: "test", code_challenge: new Bun.CryptoHasher("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    });
    const page = await app.fetch(new Request(`${url}/authorize?${query}`, { headers }));
    const html = await page.text();
    const nonce = /name="nonce" value="([^"]+)"/.exec(html)![1]!;
    const consent = new URLSearchParams({ nonce });
    for (const scope of scopes) consent.append("action", JSON.stringify([pot, scope]));
    const approved = await app.fetch(new Request(url + "/authorize", { method: "POST", headers, body: consent }));
    expect(approved.status).toBe(303);
    const code = new URL(approved.headers.get("location")!).searchParams.get("code")!;
    const token = await app.fetch(new Request(url + "/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: "demo", redirect_uri: redirect, resource }),
    }));
    expect(token.status).toBe(200);
    const result = await token.json() as { resources: string[]; access_token: string };
    expect(result.resources).toEqual([pot]);
    const mcp = async (method: string, params: object = {}) => {
      const response = await app.fetch(new Request(resource, {
        method: "POST", headers: { authorization: `Bearer ${result.access_token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }));
      if (!response.ok) return { status: response.status };
      return await response.json() as any;
    };
    return {
      mcp,
      call: async (name: string, args: object = {}) => (await mcp("tools/call", { name, arguments: args })).result,
      tools: async () => (await mcp("tools/list")).result.tools.map((tool: { name: string }) => tool.name).sort(),
    };
  };
  try {
    admin({ op: "createForMe", name: "Shared", role: "Text author" });
    admin({ op: "client", name: "demo", redirect, resources: ["mine", "all", "shared"], actions });
    const assign = (pot: string, name: string, op = "assign") => admin({ op, resources: [pot], name, subject: "root" });
    for (const pot of ["mine", "all"]) {
      expect(app.core.allowed(root, "items.read", pot)).toBe(false);
      assign(pot, "Text author");
    }
    const mine = await grant("mine", actions);
    const everyone = await grant("all", ["items.read"]);
    const shared = await grant("shared", ["items.createText"]);
    const reader = await grant("shared", ["items.read"]);
    expect(await mine.tools()).toEqual(["paste_browse", "paste_draft", "paste_send", "text_add", "text_list", "text_read"]);
    expect(await everyone.tools()).toEqual(["paste_browse", "text_list", "text_read"]);
    expect(await shared.tools()).toEqual(["paste_draft", "paste_send", "text_add"]);
    expect((await everyone.mcp("resources/read", { uri: "ui://pasta/composer" })).error).toBeDefined();
    for (const uri of ["ui://pasta/composer", "ui://pasta/browse"]) {
      const html = (await mine.mcp("resources/read", { uri })).result.contents[0].text as string;
      expect(html).toContain("ui/initialize");
      expect(html).toContain(".t-btn");
      expect(html).not.toMatch(/\/fonts\/|<script src=|<link rel=|<iframe/);
    }
    const other = await app.core.call({ kind: "person", person: { id: "other", role: "member" } }, "add", { text: "not yours" }) as { id: string };
    const draft = { text: "private draft", name: "notes.md" };
    expect((await mine.call("paste_draft", draft)).structuredContent).toEqual({ ...draft, pot: "mine", pots: [{ id: "mine", title: "Mine" }] });
    expect((await mine.call("paste_browse")).structuredContent.items).toEqual([]);
    const send = { ...draft, pot: "mine", request: crypto.randomUUID() };
    const saved = (await mine.call("paste_send", send)).structuredContent;
    expect(saved.pot).toBe("mine");
    expect((await mine.call("paste_browse")).structuredContent.selected).toMatchObject({ ...draft, id: saved.id });
    expect((await everyone.call("paste_browse")).structuredContent).toMatchObject({ pot: "all", selected: null });
    expect((await mine.call("text_read", { pot: "mine" })).content[0].text).toContain(draft.text);
    expect((await mine.call("text_add", { pot: "mine", text: "second", request: crypto.randomUUID() })).isError).toBe(false);
    expect(await app.core.call(root, "raw", { space: "mine" })).toBe("second");
    for (const [tool, input] of [
      ["paste_browse", { id: other.id }], ["paste_browse", { pot: "all" }], ["paste_draft", { ...draft, pot: "shared" }],
      ["paste_send", { ...send, pot: "all" }], ["text_read", { pot: "mine", id: other.id }], ["text_list", { pot: "all" }],
      ["text_add", { pot: "shared", text: "wrong pot", request: crypto.randomUUID() }],
    ] as const) expect((await mine.call(tool, input)).isError).toBe(true);
    expect((await shared.call("paste_send", { ...send, request: crypto.randomUUID(), pot: "shared" })).isError).toBe(false);
    expect((await reader.call("paste_browse")).structuredContent).toMatchObject({
      pot: "shared", pots: [{ id: "shared", title: "Shared" }], selected: draft,
    });
    const agent: Caller = { kind: "agent", name: "local" };
    expect(app.core.callNow(agent, "paste.browse", {})).toMatchObject({ pot: "all", selected: null });
    expect(() => app.core.callNow(agent, "paste.browse", { pot: "mine" })).toThrow();
    expect(() => app.core.callNow(agent, "paste.send", { ...send, pot: "shared" })).toThrow();
    expect(() => app.core.callNow(agent, "paste.browse", { id: saved.id })).toThrow();
    expect((await everyone.call("paste_browse", { id: saved.id })).isError).toBe(true);
    app.stop();
    app = await open(def, home);
    expect((await mine.call("paste_send", send)).structuredContent).toEqual(saved);
    expect((await mine.call("paste_browse")).structuredContent.items).toHaveLength(2);
    assign("mine", "Text author", "remove");
    expect(await mine.tools()).toEqual([]);
    expect((await mine.mcp("tools/call", { name: "paste_send", arguments: send })).error).toBeDefined();
    expect(await everyone.tools()).toEqual(["paste_browse", "text_list", "text_read"]);
    const grants = (app.core.callNow(root, "admin.inspect", {}) as { grants: { id: string }[] }).grants;
    for (const { id } of grants) admin({ op: "revoke", name: id });
    expect((await shared.mcp("resources/list")).status).toBe(401);
  } finally {
    app.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
