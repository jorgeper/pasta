// How the page moves (tofu's motion setting, at full unless the person chose less) and its settings.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";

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

test("the settings are in the page: a theme choice, and the versions of pasta, tofu and spacemonkey that are installed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pasta-test-"));
  const app = await createApp(dir);
  const html = await (await app.fetch(new Request("http://pasta.test/"))).text();
  expect(html).toMatch(/<button[^>]*id="settings"[^>]*>/);
  for (const choice of ["system", "light", "dark"]) expect(html).toContain(`data-theme-choice="${choice}"`);
  // A library's version is the tag it is pinned to.
  const pkg = (await Bun.file(join(import.meta.dir, "..", "package.json")).json()) as { version: string; dependencies: Record<string, string> };
  const said = (name: string) => new RegExp(`id="v-${name}">([^<]*)<`).exec(html)![1];
  expect(said("pasta")).toBe(pkg.version);
  expect(pkg.dependencies.tofu).toEndWith(`#v${said("tofu")}`);
  // A local checkout or an exact Git commit reports the version from the installed manifest.
  const kit = pkg.dependencies.spacemonkey!;
  if (kit.startsWith("file:") || /#[a-f0-9]{40}$/.test(kit)) expect(said("spacemonkey")).toBe((await Bun.file(join(import.meta.dir, "..", "node_modules", "spacemonkey", "package.json")).json()).version);
  else expect(kit).toEndWith(`#v${said("spacemonkey")}`);
  expect(html).not.toContain("__VERSION_");
  app.close();
  rmSync(dir, { recursive: true, force: true });
});
