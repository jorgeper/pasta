import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type App, createApp } from "../src/app.ts";
import { errorIn, hasSpanish, langFor, t } from "../src/i18n.ts";

const src = join(import.meta.dir, "..", "src");

/** Every English phrase the page says: in its script, in its HTML, and in what the server writes into it. */
function phrases(): string[] {
  const found = new Set<string>();
  const literals = (code: string) => {
    for (const m of code.matchAll(/"((?:[^"\\]|\\.)*)"/g)) found.add(m[1]!);
  };
  const script = readFileSync(join(src, "web", "app.ts"), "utf8");
  for (const m of script.matchAll(/\btr\(([^()]*)/g)) literals(m[1]!);
  const server = readFileSync(join(src, "app.ts"), "utf8");
  for (const m of server.matchAll(/\bt\(lang, ([^()]*)/g)) literals(m[1]!);
  const html = readFileSync(join(src, "web", "index.html"), "utf8");
  for (const m of html.matchAll(/\{\{([^}]+)\}\}/g)) found.add(m[1]!);
  return [...found];
}

test("everything the page says has its Spanish", () => {
  const all = phrases();
  expect(all.length).toBeGreaterThan(80);
  expect(all.filter((p) => !hasSpanish(p))).toEqual([]);
});

test("a phrase is said in the language asked for, with its words put in", () => {
  expect(t("en", "Moved to {0}", "Everyone")).toBe("Moved to Everyone");
  expect(t("es", "Moved to {0}", t("es", "Everyone"))).toBe("Movido a Todos");
  expect(t("es", "Pot")).toBe("Cacerola");
  expect(t("es", "{0}m ago", 5)).toBe("hace 5 min");
});

test("what the server says went wrong is said in Spanish too", () => {
  expect(errorIn("es", "no such pasta")).toBe("esa pasta no existe");
  expect(errorIn("es", "there is no pot called “karen-me”")).toBe("no hay ninguna cacerola llamada “karen-me”");
  expect(errorIn("es", "something new")).toBe("something new");
  expect(errorIn("en", "no such pasta")).toBe("no such pasta");
});

test("the language: the person's choice, else the browser's first that pasta has, else English", () => {
  expect(langFor(null, null)).toBe("en");
  expect(langFor(null, "es-ES,es;q=0.9,en;q=0.8")).toBe("es");
  expect(langFor(null, "fr-FR, es;q=0.8, en;q=0.5")).toBe("es");
  expect(langFor(null, "en;q=0.4, es;q=0.9")).toBe("es");
  expect(langFor(null, "de, fr")).toBe("en");
  expect(langFor("theme=dark; pasta-lang=en", "es")).toBe("en");
  expect(langFor("pasta-lang=es", "en-US")).toBe("es");
  expect(langFor("pasta-lang=fr", "es")).toBe("es");
});

let dir: string;
let app: App;
const page = async (headers: Record<string, string>) => (await app.fetch(new Request("http://pasta.test/", { headers }))).text();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pasta-i18n-"));
  app = await createApp(dir);
});
afterAll(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the page arrives in the person's language", async () => {
  const es = await page({ "accept-language": "es-ES,es;q=0.9", "tailscale-user-login": "karen@example.com" });
  expect(es).toContain('<html lang="es"');
  expect(es).toContain('placeholder="Echa pasta en la cacerola…"');
  expect(es).toContain(">Cacerola</button>");
  expect(es).toContain('<span class="t-brand-name">Mía</span>');
  expect(es).toContain('"lang":"es"');
  expect(es).not.toContain("{{");

  const en = await page({ "accept-language": "es-ES", cookie: "pasta-lang=en" });
  expect(en).toContain('<html lang="en"');
  expect(en).toContain('placeholder="Throw some pasta in the pot…"');
  expect(en).not.toContain("{{");
  // The Language buttons are in Settings, each language named in itself.
  expect(en).toContain('data-lang-choice="es" aria-pressed="false" lang="es">Español</button>');
});
