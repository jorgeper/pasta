// How the page moves: tofu's motion setting, at full unless the person chose less.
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
