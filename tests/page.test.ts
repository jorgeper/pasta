// How the page moves (tofu's motion setting, at full unless the person chose less) and its settings.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./pasta.ts";

test("the page starts at tofu's full motion, a person's own choice is applied before it is drawn, and pasta's own motion follows it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const app = await createApp(dir);
  const html = await (await app.fetch(new Request("http://pasta.test/"))).text();
  expect(html).toContain('<html lang="en" data-motion="full">');
  const early = /<script>(.*?)<\/script>/s.exec(html)![1]!;
  expect(early).toContain("tofu-motion");
  const css = /<style>(.*?)<\/style>/s.exec(html)![1]!;
  expect(css).toContain("--t-move:");
  // Reduced or off stops the noodles, the hop and the turning light.
  expect(css).toMatch(/\[data-motion="?reduced"?\][^{]*\.wave/);
  const js = await (await app.fetch(new Request("http://pasta.test/app.js"))).text();
  expect(js).toContain("tofu-motion");
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the gear is in the page, and the settings it opens are the kit's: no theme choice or versions of pasta's own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const app = await createApp(dir);
  const html = await (await app.fetch(new Request("http://pasta.test/"))).text();
  expect(html).toMatch(/<button[^>]*id="settings"[^>]*>/);
  for (const gone of ["data-theme-choice", "settings-page", "__VERSION_", "__ADMIN__", "__ICON_LINKS__"]) expect(html).not.toContain(gone);
  // What the kit's settings say is running comes from its own `about`.
  const about = await app.fetch(new Request("http://pasta.test/rpc", { method: "POST", headers: { "content-type": "application/json", "tailscale-user-login": "ana@example.com" }, body: JSON.stringify({ method: "about", params: {} }) }));
  const pkg = (await Bun.file(join(import.meta.dir, "..", "package.json")).json()) as { version: string; dependencies: Record<string, string> };
  const said = ((await about.json()) as { result: { name: string; version: string; kit: string; look: string } }).result;
  expect(said).toMatchObject({ name: "pasta", title: "Pasta", version: pkg.version });
  expect(pkg.dependencies.spacemonkey).toEndWith(`#v${said.kit}`);
  expect(pkg.dependencies.tofu).toEndWith(`#v${said.look}`);
  app.close();
  rmSync(dir, { recursive: true, force: true });
});
