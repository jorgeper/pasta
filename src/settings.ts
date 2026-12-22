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
// Everything else here is what the kit's own commands write, read by the kit's own rules: the ports, `[network]`
// and `[admin]`. The kit does not hand an app its address or its administrator (jorgeper/spacemonkey#9), so its
// rules are repeated below, and have to be kept in step with `home.ts`, `core.ts` and `signin.ts` there.
import { userInfo } from "node:os";
import { join } from "node:path";
import { homeDir, loadConfig, readEnv } from "spacemonkey";
import { saywhatFrom } from "./dictate.ts";
import type { Settings } from "./methods.ts";

/** The core's port when nothing names another; the page's is the one after it. */
export const PORT = 7377;

/** The name an app has on a tailnet or a tunnel, as the kit takes one: no scheme, no port. */
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

const isPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 65535;
/** The first of these that is a port; one given as text is read as a number, and one that is no port is passed over. */
const firstPort = (...from: unknown[]): number | undefined => from.map((v) => (typeof v === "string" && v !== "" ? Number(v) : v)).find(isPort);
/** Text with something in it, trimmed. */
const filled = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** The settings, from `home`. Only the ports are also read from `env`, where the kit reads them first. */
export function settingsIn(home: string = homeDir("pasta"), env: Record<string, string | undefined> = process.env): Settings {
  const config = loadConfig(home).values;
  const section = (name: string): Record<string, unknown> => {
    const said = config[name];
    return typeof said === "object" && said !== null ? (said as Record<string, unknown>) : {};
  };
  const own = section("pasta");
  const network = section("network");
  const tailnet = network.mode === "tailscale";
  const host = (tailnet || network.mode === "dev-tunnel") && typeof network.host === "string" && HOST.test(network.host) ? network.host : null;
  const core = firstPort(env.PASTA_PORT, section("core").port) ?? PORT;
  const page = firstPort(env.PASTA_PAGE_PORT, section("page").port) ?? (core === 0 ? 0 : core + 1);
  return {
    // The administrator: the login the network command wrote, and where the kit's link signs people in, the one
    // account that can ask for a link.
    admin: filled(section("admin").login)?.toLowerCase() ?? (tailnet ? undefined : userInfo().username.toLowerCase()),
    personal: true,
    provider: tailnet ? "Tailscale" : undefined,
    dataDir: join(home, "state", "data"),
    // The page's address: what connected apps are approved at, and what a link to a file starts with.
    url: host ? `https://${host}` : `http://127.0.0.1:${page}`,
    link: filled(own.link),
    maxMb: typeof own.max_mb === "number" && own.max_mb > 0 ? own.max_mb : 100,
    saywhat: saywhatFrom({ PASTA_SAYWHAT_URL: filled(own.saywhat_url), PASTA_SAYWHAT_TOKEN: readEnv(home).PASTA_SAYWHAT_TOKEN }),
  };
}
