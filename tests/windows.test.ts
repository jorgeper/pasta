import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";

// Run the actual CLI with a private home. The desktop installation can stay running.
test.skipIf(process.platform !== "win32")(
  "Windows starts, accepts one sign-in, and forgets it on restart",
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
      run("restart");
      expect((await me({ cookie })).status).toBe(401);
    } finally {
      run("stop");
      rmSync(home, { recursive: true, force: true });
    }
  },
  30000,
);
