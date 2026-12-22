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
// The same four can be given in the environment (PASTA_LINK, PASTA_MAX_MB, PASTA_SAYWHAT_URL,
// PASTA_SAYWHAT_TOKEN), which comes first. Everything else here is read from what the kit's own commands write:
// the ports, `[network]` and `[admin]`.
import { userInfo } from "node:os";
import { join } from "node:path";
import { homeDir, loadConfig, readEnv } from "spacemonkey";
import { saywhatFrom } from "./dictate.ts";
import type { Settings } from "./methods.ts";

/** The core's port when nothing names another; the page's is the one after it. */
export const PORT = 7377;

export function settingsIn(home: string = homeDir("pasta"), env: Record<string, string | undefined> = process.env): Settings {
  const config = loadConfig(home).values;
  const section = (name: string): Record<string, unknown> => {
    const said = config[name];
    return typeof said === "object" && said !== null ? (said as Record<string, unknown>) : {};
  };
  const words = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
  const own = section("pasta");
  const network = section("network");
  const tailnet = network.mode === "tailscale";
  const host = tailnet || network.mode === "dev-tunnel" ? words(network.host) : undefined;
  const pagePort = Number(env.PASTA_PAGE_PORT || section("page").port || Number(env.PASTA_PORT || section("core").port || PORT) + 1);
  return {
    // The administrator, as the kit names them: the login the network command wrote, and where the kit's link
    // signs people in, the one account that can ask for a link.
    admin: words(section("admin").login)?.toLowerCase() ?? (tailnet ? undefined : userInfo().username.toLowerCase()),
    personal: true,
    provider: tailnet ? "Tailscale" : "Sign-in link",
    dataDir: join(home, "state", "data"),
    // The page's address: what connected apps are approved at, and what a link to a file starts with.
    url: host ? `https://${host}` : `http://127.0.0.1:${pagePort}`,
    link: env.PASTA_LINK || words(own.link),
    maxMb: Number(env.PASTA_MAX_MB || own.max_mb || 100),
    saywhat: saywhatFrom({
      PASTA_SAYWHAT_URL: env.PASTA_SAYWHAT_URL || words(own.saywhat_url),
      PASTA_SAYWHAT_TOKEN: env.PASTA_SAYWHAT_TOKEN || readEnv(home).PASTA_SAYWHAT_TOKEN,
    }),
  };
}
