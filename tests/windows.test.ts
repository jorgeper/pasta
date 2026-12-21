import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";

// Run the actual CLI with a private home. The desktop installation can stay running.
test.skipIf(process.platform !== "win32")(
  "Windows isolates browser links, administrator consent and the local and HTTPS MCP issuers",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "pasta-windows-test-"));
    const reserve = () => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const a = reserve(),
      b = reserve();
    const env = { ...process.env, PASTA_HOME: home, PASTA_DATA: "", PASTA_PORT: String(a.port), PASTA_CORE_PORT: String(b.port) };
    const page = "http://127.0.0.1:" + a.port;
    a.stop(true);
    b.stop(true);

    function run(...args: string[]) {
      const p = Bun.spawnSync([process.execPath, "--no-env-file", "--config=NUL", "src/main.ts", ...args], {
        cwd: resolve(import.meta.dir, ".."),
        env,
      });
      if (!p.success) throw Error(p.stderr.toString());
      return p.stdout.toString().trim();
    }
    try {
      run("setup");
      run("start");
      run("doctor");
      const host = "pasta.example.ts.net";
      const origin = "https://" + host;
      const headers = {
        host, "x-forwarded-host": host, "x-forwarded-proto": "https", "tailscale-user-login": "person",
      };
      const visit = (path: string, extra: Record<string, string> = {}) =>
        fetch(page + path, { headers: { ...headers, ...extra }, redirect: "manual" });
      expect((await visit("/")).status).toBe(403);
      expect(() => run("web", "link", "tailnet")).toThrow("tailnet_host");
      const config = join(home, "config.toml");
      const configure = (name: string) => writeFileSync(config, '[web]\ntailnet_host = "' + name + '"\n');
      for (const bad of ["*.example.ts.net", "pasta.example.org", origin, host + ":443", host + "/foo"]) {
        configure(bad);
        expect(() => run("web", "link", "tailnet")).toThrow("tailnet_host");
      }
      expect(() => run("restart")).toThrow("tailnet_host");
      expect(() => run("doctor")).toThrow("tailnet_host");
      configure("");
      run("doctor");
      configure(host);
      expect(() => run("web", "link", "tailnet")).toThrow("restart");
      run("restart");
      expect(await (await visit("/")).text()).toContain("pasta web link tailnet");
      // A browser may fetch the install icons without its session cookie.
      expect(await (await visit("/_signin")).text()).toContain('rel="icon" href="/icon.svg"');
      for (const path of ["/icon.svg", "/apple-touch-icon.png", "/favicon.ico", "/manifest.webmanifest",
        "/icon-192.png", "/icon-512.png", "/icon-maskable.png"]) {
        expect((await visit(path)).status).toBe(200);
        expect((await fetch(page + path, { method: "HEAD" })).status).toBe(200);
      }
      expect((await visit("/icon.svg", { host: "other.example.ts.net" })).status).toBe(403);
      expect((await visit("/app.js")).status).toBe(401);
      expect((await visit("/raw")).status).toBe(401);
      const rejected: Record<string, string>[] = [
        { host: "other.example.ts.net" }, { "x-forwarded-host": "other.example.ts.net" },
        { "x-forwarded-proto": "http" }, { "tailscale-user-login": "" },
        { "tailscale-funnel-request": "?1" }, { forwarded: "host=other.example.ts.net" },
        { origin: "https://other.example.ts.net" },
      ];
      for (const bad of rejected) expect((await visit("/", bad)).status).toBe(403);
      const me = (headers: Record<string, string> = {}) => fetch(page + "/api/me", { headers });
      expect((await me()).status).toBe(401);
      expect((await me({ "tailscale-user-login": "visitor" })).status).toBe(403);
      const key = run("web", "link").split("#").at(-1)!;
      const sign = (origin: string) => fetch(page + "/_login", { method: "POST", headers: { origin }, body: key });
      expect((await sign("https://example.org")).status).toBe(403);
      const answer = await sign(page);
      expect(answer.status).toBe(204);
      const cookie = answer.headers.get("set-cookie")!.split(";")[0]!;
      expect((await sign(page)).status).toBe(401);
      const who = (await (await me({ cookie })).json()) as { login: string };
      expect(who.login).toBe(userInfo().username.toLowerCase());
      const query = new URLSearchParams({
        response_type: "code", client_id: "example", redirect_uri: "https://example.org/",
        scope: "items.read", resource: page + "/mcp", state: "private-value",
        code_challenge: "x".repeat(43), code_challenge_method: "S256",
      });
      const denied = await fetch(page + "/authorize?" + query, { headers: { cookie, accept: "text/html" } });
      expect(denied.status).toBe(400);
      const feedback = await denied.text();
      expect(feedback).toContain("isn't registered");
      expect(feedback).toContain('href="./admin#connected-apps"');
      expect(feedback).not.toContain("private-value");
      expect(feedback).not.toContain("example.org");
      const signRemote = (secret: string, from = origin) => fetch(page + "/_login", {
        method: "POST", headers: { ...headers, origin: from }, body: secret,
      });
      const remoteKey = (...args: string[]) => {
        const url = new URL(run("web", "link", "tailnet", ...args).split("\n").at(-1)!);
        expect(url.origin + url.pathname).toBe(origin + "/_signin");
        return url.hash.slice(1);
      };
      const secret = remoteKey();
      expect((await signRemote(secret, page)).status).toBe(403);
      expect((await signRemote(run("web", "link").split("#").at(-1)!)).status).toBe(401);
      expect((await fetch(page + "/_login", { method: "POST", headers: { origin: page }, body: secret })).status).toBe(401);
      const session = await signRemote(secret);
      expect(session.status).toBe(204);
      const set = session.headers.get("set-cookie")!;
      expect(set).toStartWith("__Host-");
      expect(set).toContain("; Secure; HttpOnly");
      const phone = { cookie: set.split(";")[0] };
      expect((await signRemote(secret)).status).toBe(401);
      expect((await signRemote(remoteKey())).status).toBe(204);
      expect((await visit("/api/me", { cookie })).status).toBe(401);
      expect((await me(phone)).status).toBe(401);
      expect((await visit("/api/me", { ...phone, "tailscale-user-login": "other" })).status).toBe(401);
      expect(await (await visit("/api/me", phone)).json()).toEqual(who);
      expect((await me({ cookie })).status).toBe(200);
      expect(await (await visit("/", phone)).text()).not.toContain('href="/admin"');
      expect(await (await fetch(page + "/", { headers: { cookie } })).text()).toContain('href="/admin"');
      for (const path of ["/_status", "/rpc", "/admin", "/authorize", "/mcp", "/token", "/revoke"]) {
        expect((await visit(path, phone)).status).toBe(403);
      }
      expect((await fetch(page + "/rpc", { method: "POST", headers: { ...headers, ...phone, origin } })).status).toBe(403);
      const issuer = await (await fetch(page + "/.well-known/oauth-authorization-server")).json();
      expect(issuer.issuer).toBe(page);
      expect(await (await visit("/.well-known/oauth-authorization-server")).json()).toMatchObject({
        issuer: origin, token_endpoint: origin + "/token", authorization_endpoint: origin + "/authorize",
      });
      const resource = origin + "/mcp";
      expect(await (await visit("/.well-known/oauth-protected-resource/mcp")).json()).toMatchObject({
        resource, authorization_servers: [origin],
      });
      const add = (extra: Record<string, string>) => fetch(page + "/api/items", {
        method: "POST", headers: { ...headers, ...phone, ...extra }, body: "From a phone",
      });
      expect((await add({})).status).toBe(403);
      expect((await add({ origin, "sec-fetch-site": "cross-site" })).status).toBe(403);
      expect((await add({ origin })).status).toBe(201);
      expect(await (await fetch(page + "/raw", { headers: { cookie } })).text()).toBe("From a phone");

      expect(() => remoteKey("--admin")).toThrow("Use pasta web link");
      const invitation = remoteKey("--admin", "Person");
      expect((await fetch(page + "/_login", {
        method: "POST", headers: { ...headers, origin, "tailscale-user-login": "other" }, body: invitation,
      })).status).toBe(401);
      const elevated = await signRemote(invitation);
      expect(elevated.headers.get("x-pasta-admin")).toBe("1");
      const admin = { cookie: elevated.headers.get("set-cookie")!.split(";")[0] };
      expect((await visit("/admin", admin)).status).toBe(200);
      expect((await visit("/admin", phone)).status).toBe(403);
      expect((await visit("/admin", { ...admin, "tailscale-user-login": "other" })).status).toBe(403);
      const change = async (request: object) => {
        const response = await fetch(page + "/rpc", {
          method: "POST", headers: { ...headers, ...admin, origin, "content-type": "application/json" },
          body: JSON.stringify({ method: "admin.change", params: { request: JSON.stringify(request) } }),
        });
        expect(await response.json()).toMatchObject({ ok: true });
      };
      await change({ op: "assign", name: "Viewer", resources: ["mine"], subject: who.login });
      const redirect = "https://example.org/";
      await change({ op: "client", name: "example", redirect, resources: ["mine"], actions: ["items.read"] });
      const verifier = crypto.randomUUID() + crypto.randomUUID();
      query.set("resource", resource);
      query.set("code_challenge", new Bun.CryptoHasher("sha256").update(verifier).digest("base64url"));
      const consent = await visit("/authorize?" + query, admin);
      expect(consent.status).toBe(200);
      const nonce = /name="nonce" value="([^"]+)"/.exec(await consent.text())![1];
      const approved = await fetch(page + "/authorize", {
        method: "POST", headers: { ...headers, ...admin, origin }, redirect: "manual",
        body: new URLSearchParams({ nonce, action: JSON.stringify(["mine", "items.read"]) }),
      });
      expect(approved.status).toBe(303);
      const back = new URL(approved.headers.get("location")!);
      expect(back.searchParams.get("iss")).toBe(origin);
      const exchange = (params: Record<string, string>) => fetch(page + "/token", {
        method: "POST", headers, body: new URLSearchParams({ client_id: "example", resource, ...params }),
      });
      const token = await (await exchange({
        grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, redirect_uri: redirect,
      })).json();
      expect(token.iss).toBe(origin);
      const browse = (access: string, via: Record<string, string>) => fetch(page + "/mcp", {
        method: "POST", headers: { ...via, authorization: `Bearer ${access}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "paste_browse", arguments: {} } }),
      });
      expect((await browse(token.access_token, {})).status).toBe(401);
      expect(await (await browse(token.access_token, headers)).json()).toMatchObject({
        result: { structuredContent: { pot: "mine", selected: { text: "From a phone" } } },
      });
      run("restart");
      const renewed = await (await exchange({ grant_type: "refresh_token", refresh_token: token.refresh_token })).json();
      expect(renewed.iss).toBe(origin);
      expect((await browse(renewed.access_token, headers)).status).toBe(200);
      expect((await fetch(page + "/revoke", {
        method: "POST", headers, body: new URLSearchParams({ client_id: "example", token: renewed.refresh_token }),
      })).status).toBe(200);
      expect((await browse(renewed.access_token, headers)).status).toBe(401);
      const resumed = await visit("/api/me", phone);
      expect(resumed.status).toBe(200);
      expect(resumed.headers.get("set-cookie")?.includes("Max-Age=7776000")).toBe(true);
      expect((await me({ cookie })).status).toBe(200);
      expect((await visit("/admin", admin)).status).toBe(200);
      expect((await visit("/admin", phone)).status).toBe(403);
      expect((await visit("/api/me", { ...phone, "tailscale-user-login": "other" })).status).toBe(401);
      const devices = run("web", "sessions");
      const id = devices.split("\n").find(row => row.includes("  person  administrator  "))!.split(" ")[0]!;
      expect(devices.includes(admin.cookie!.split("=")[1]!)).toBe(false);
      run("web", "revoke", id);
      expect((await visit("/admin", admin)).status).toBe(403);
      expect((await visit("/api/me", phone)).status).toBe(200);
      run("web", "revoke", "--all");
      expect((await visit("/api/me", phone)).status).toBe(401);
      expect((await me({ cookie })).status).toBe(401);
      configure("");
      run("restart");
      expect((await visit("/")).status).toBe(403);
    } finally {
      run("stop");
      rmSync(home, { recursive: true, force: true });
    }
  },
  30000,
);
