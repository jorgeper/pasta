// Pasta's settings, read from its home (`~/.pasta`) as the kit lays it out. What is Pasta's own is in the
// `[pasta]` section of config.toml, and the one secret, saywhat's access token, in `.env`:
//
//   [pasta]
//   link = "go/pasta"         what shared links start with (default: the page's own address)
//   max_mb = 100              the largest single upload, in MB
//   saywhat_url = "ws://…"    saywhat's stream, for dictation (default: no dictation)
//
//   PASTA_SAYWHAT_TOKEN=…     in `.env`: the access token pasta opens that stream with; never sent to the page
//
// Where Pasta is reached and who administers it are the kit's to say, from what its own commands wrote.
import { join } from "node:path";
import { homeDir, installation, loadConfig, readEnv } from "spacemonkey";
import { saywhatFrom } from "./dictate.ts";
import type { Settings } from "./methods.ts";

/** The core's port when nothing names another; the page's is the one after it. */
export const PORT = 7377;

/** Text with something in it, trimmed. */
const filled = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** The settings, from `home`. */
export function settingsIn(home: string = homeDir("pasta")): Settings {
  const said = loadConfig(home).values.pasta;
  const own: Record<string, unknown> = typeof said === "object" && said !== null ? (said as Record<string, unknown>) : {};
  // Asked with what Pasta's definition has that bears on it: the definition itself is built from these settings.
  const at = installation({ name: "pasta", port: PORT }, home);
  return {
    admin: at.administrator ?? undefined,
    personal: true,
    dataDir: join(home, "state", "data"),
    // The page's address: what connected apps are approved at, and what a link to a file starts with.
    url: at.address ?? undefined,
    link: filled(own.link),
    maxMb: typeof own.max_mb === "number" && own.max_mb > 0 ? own.max_mb : 100,
    saywhat: saywhatFrom({ PASTA_SAYWHAT_URL: filled(own.saywhat_url), PASTA_SAYWHAT_TOKEN: readEnv(home).PASTA_SAYWHAT_TOKEN }),
  };
}
