// Local Windows installation. Keep the existing app, owner CLI and permission checks.
// A Windows account can open the page with a one-use link from its private Pasta home.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { type AppDef, CliError, ensureHome, ensureToken, homeDir, loadConfig, paths, start } from "spacemonkey";
import { ICON_FILES, ICON_LINKS, pageGate } from "./app.ts";
import { enablePersonalPots } from "./access.ts";

const home = resolve(homeDir("pasta"));
const files = paths(home, "pasta");
const running = join(home, "state", "running");
const stopFile = join(home, "state", "stop");
const link = join(home, "state", "link");
const log = join(home, "logs", "serve.log");
const root = resolve(import.meta.dir, "..");
export const data = join(home, "state", "data");
export const login = userInfo().username.toLowerCase();
const port = Number((process.env.PASTA_CORE_PORT ||= "7377"));
const pagePort = Number((process.env.PASTA_PORT ||= "7378"));
export const page = "http://127.0.0.1:" + pagePort;
const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const adminDigest = (address: string, key: string, owner: string) =>
  digest(address + "#" + key + "\nadmin:" + owner.toLowerCase());

// Both listeners stay on loopback. Serve provides the optional second issuer.
function tailnetHost() {
  const { values, problem } = loadConfig(home);
  if (problem) throw new CliError("Check the syntax of " + files.config + ".");
  const host = (values.web as { tailnet_host?: unknown } | undefined)?.tailnet_host;
  if (host === undefined || host === "") return "";
  if (typeof host !== "string" || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}ts\.net$/.test(host))
    throw new CliError("Set web.tailnet_host to one lower-case machine.tailnet.ts.net name, without a scheme or port.");
  return host;
}

// The fragment never reaches the server in an address or a referrer.
function signIn(remote: boolean) {
  const nonce = randomBytes(16).toString("base64");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Pasta</title>
${ICON_LINKS}
<h1><img src="/icon.svg" alt="" width="28" height="28"> Pasta</h1>
<p>Run <code>pasta web link${remote ? " tailnet" : ""}</code> in PowerShell and open the link to sign in.</p>
<script nonce="${nonce}">
const key = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(key)) {
  history.replaceState(null,"","/");
  fetch("/_login",{method:"POST",body:key}).then(r => {
    if (r.ok) location.replace(r.headers.get("x-pasta-admin") === "1" ? "/admin" : "/");
    else document.querySelector("p").prepend("${remote ? "Check your Tailscale login or request a fresh link." : "This link has expired or was already used."} ");
  });
}
</script></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; script-src 'nonce-" + nonce + "'; connect-src 'self'; img-src 'self'; manifest-src 'self'; frame-ancestors 'none'",
      },
    },
  );
}

const discovery = new Set([
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource/mcp",
]);

function protect(def: AppDef, instance: string) {
  const host = tailnetHost();
  if (host) {
    def.permissions!.resourcePath = "/mcp";
    def.permissions!.rpcProxyOrigin = "https://" + host;
  }
  const localCookie = "pasta_" + pagePort + "=";
  const remoteCookie = "__Host-pasta_" + pagePort + "=";
  const sessions = new Map<string, { owner: string; admin: boolean; expires: number }>();
  const signed = (req: Request) => {
    const owner = req.headers.get("tailscale-user-login") ?? "";
    const prefix = owner ? remoteCookie : localCookie;
    const key = req.headers.get("cookie")?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length);
    const session = key && sessions.get(key);
    return session && session.owner === owner && session.expires > Date.now() ? session : null;
  };
  def.identify = (req) => {
    const session = signed(req);
    return session ? { id: login, role: "member", data: session.admin ? undefined : "scratchpad-only" } : null;
  };
  def.gate = (req) => {
    const u = new URL(req.url);
    const h = req.headers;
    const origin = h.get("origin");
    const remote = h.has("x-forwarded-host");
    const owner = h.get("tailscale-user-login") ?? "";
    const address = remote ? "https://" + host : page;
    const forbidden = () => new Response(null, { status: 403 });
    if (h.has("forwarded") || h.get("host") !== u.host || (origin !== null && origin !== address)) return forbidden();
    if (remote) {
      // Serve preserves Host. Its login binds a session to the same person, never grants one.
      if (!host || u.host !== host || h.get("x-forwarded-host") !== host ||
          h.get("x-forwarded-proto") !== "https" || !owner || owner.includes(",")) return forbidden();
      if (u.pathname === "/_status") return forbidden();
    } else if (u.origin !== page || [...h.keys()].some(k => k.startsWith("tailscale-") || k.startsWith("x-forwarded-"))) {
      return forbidden();
    }
    const denied = pageGate(req, null);
    if (denied) return denied;
    // Machine calls use only the kit's issuer-bound OAuth checks, never a browser sign-in.
    if (h.has("authorization") && u.pathname !== "/mcp") return forbidden();
    if (discovery.has(u.pathname)) return req.method === "GET" && !h.has("upgrade") ? undefined : forbidden();
    if (["/token", "/revoke", "/mcp"].includes(u.pathname)) {
      if (req.method !== "POST" || origin !== null || h.has("upgrade")) return forbidden();
      return;
    }
    if (remote) {
      const write = req.method !== "GET" && req.method !== "HEAD";
      if ((write || h.has("upgrade")) && origin !== address) return forbidden();
      if ((u.pathname.startsWith("/admin") || u.pathname === "/authorize" || u.pathname === "/rpc") && !signed(req)?.admin)
        return new Response("Administrator sign-in required. On the Windows PC, run pasta web link tailnet --admin <your-tailscale-login> and open the private link in this browser.", {
          status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
        });
    }
    if (u.pathname === "/_status" && req.method === "GET")
      return new Response(instance, { headers: { "cache-control": "no-store", "x-pasta-tailnet": host } });
    if (u.pathname === "/_login" && req.method === "POST") {
      if (origin !== address || h.get("content-length") !== "64") return forbidden();
      return sign(req, address, owner);
    }
    if (req.method === "GET" && u.pathname === "/_signin") return signIn(remote);
    if ((req.method === "GET" || req.method === "HEAD") && !h.has("upgrade") && ICON_FILES.has(u.pathname)) return;
    if (signed(req)) return;
    if (req.method === "GET" && u.pathname === "/") return signIn(remote);
    return new Response("Sign in with pasta web link" + (remote ? " tailnet" : "") + " first.", { status: 401 });
  };

  async function sign(req: Request, address: string, owner: string) {
    const key = await req.text();
    const file = owner ? link + "-tailnet" : link;
    const [id, until, hash] = read(file).split(" ");
    const elevated = !!owner && adminDigest(address, key, owner) === hash;
    if (id !== instance || !(Number(until) > Date.now()) || !/^[a-f0-9]{64}$/.test(key) ||
        (!elevated && digest(address + "#" + key) !== hash))
      return new Response(null, { status: 401 });
    rmSync(file);
    // Keep the single local sign-in. Allow a phone and a computer to use separate HTTPS sessions.
    for (const [token, s] of sessions) {
      if (s.expires <= Date.now() || (!owner && !s.owner)) sessions.delete(token);
    }
    const remote = [...sessions].filter(([, s]) => s.owner);
    if (owner && remote.length >= 8) sessions.delete(remote[0][0]);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, { owner, admin: !owner || elevated, expires: Date.now() + 43200000 });
    const cookie = owner ? remoteCookie + token + "; Secure" : localCookie + token;
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "no-store",
        ...(elevated ? { "x-pasta-admin": "1" } : {}),
        "set-cookie": cookie + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200",
      },
    });
  }
}

async function serve(def: AppDef) {
  if (existsSync(join(home, "updating")) && !process.env.PASTA_UPDATING) throw new CliError("An update is in progress.");
  const instance = crypto.randomUUID();
  protect(def, instance);
  const service = await start(def, home, { port, pagePort });
  const closed = Promise.withResolvers<void>();
  const stop = () => closed.resolve();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const timer = setInterval(() => {
    if (read(stopFile) === instance) stop();
  }, 250);
  try {
    writeFileSync(running, instance);
    console.log("Pasta is running at " + page + "/");
    await closed.promise;
  } finally {
    clearInterval(timer);
    try {
      for (const file of [running, stopFile, link, link + "-tailnet"]) rmSync(file, { force: true });
    } finally {
      service.stop();
    }
  }
}

async function active(host?: string) {
  const id = read(running);
  if (!id) return "";
  try {
    const res = await fetch(page + "/_status", { signal: AbortSignal.timeout(1000), redirect: "error" });
    if (!res.ok || (await res.text()) !== id) return "";
    if (host !== undefined && res.headers.get("x-pasta-tailnet") !== host) throw new CliError("Run pasta restart to apply the tailnet address.");
    return id;
  } catch (e) {
    if (e instanceof CliError) throw e;
    return "";
  }
}

function locked() {
  if (!existsSync(files.lock)) return false;
  const pid = Number(read(files.lock).split("\n")[0]);
  if (!(pid > 0)) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function stop() {
  const id = await active();
  if (id) {
    writeFileSync(stopFile, id);
    for (let i = 0; i < 100 && locked(); i++) await Bun.sleep(100);
  }
  if (locked()) throw new CliError("Pasta is still running. Check " + log + " and the configured ports.");
  console.log("Pasta is stopped.");
}

async function launch() {
  if (!existsSync(files.env)) throw new CliError("Run pasta setup first.");
  if (!(await active())) {
    tailnetHost(); // Show configuration errors here before starting a background process.
    if (locked()) throw new CliError("Pasta is busy or not responding. Check " + log);
    const fd = openSync(log, "a");
    try {
      const child = Bun.spawn([process.execPath, "--no-env-file", "--config=NUL", join(root, "src", "main.ts"), "serve"], {
        cwd: root,
        stdin: "ignore",
        stdout: fd,
        stderr: fd,
        windowsHide: true,
        detached: true,
        env: { ...process.env, PASTA_HOME: home, PASTA_DATA: resolve(process.env.PASTA_DATA || data) },
      });
      child.unref();
      for (let i = 0; i < 150 && child.exitCode === null; i++) {
        await Bun.sleep(100);
        if (await active()) break;
      }
    } finally {
      closeSync(fd);
    }
    if (!(await active())) throw new CliError("Pasta did not start. Check " + log);
  }
  console.log("Pasta is running at " + page + "/. Sign in with pasta web link.");
}

export function configure(def: AppDef) {
  if (!/^[-a-z0-9@._+]{1,100}$/.test(login)) throw new CliError("Unsupported Windows account name.");
  if (![port, pagePort].every((n) => Number.isInteger(n) && n > 0 && n <= 65535) || port === pagePort)
    throw new CliError("Choose two different valid ports.");
  def.permissions!.provider = "Windows local account";
  enablePersonalPots(def.permissions!);
  def.commands = {
    setup: {
      about: "Prepare the Windows account's Pasta home.",
      run(_, io) {
        ensureHome(home);
        ensureToken(home, "pasta");
        io.out("Pasta is set up in " + home + ". Run pasta start.");
        return 0;
      },
    },
    serve: {
      about: "Run Pasta in this window.",
      async run(args) {
        if (args.length) throw new CliError("Use pasta serve without arguments on Windows.");
        await serve(def);
        return 0;
      },
    },
    start: {
      about: "Start Pasta in the background.",
      async run() {
        await launch();
        return 0;
      },
    },
    stop: {
      about: "Stop Pasta.",
      async run() {
        await stop();
        return 0;
      },
    },
    restart: {
      about: "Restart Pasta.",
      async run() {
        tailnetHost(); // Don't stop a working installation for a malformed address.
        await stop();
        await launch();
        return 0;
      },
    },
    status: {
      about: "Check the page.",
      async run(_, io) {
        io.out((await active()) ? "Pasta is running at " + page + "/" : "Pasta is stopped or unavailable.");
        return 0;
      },
    },
    doctor: {
      about: "Check the page and the owner's connection.",
      async run(_, io) {
        if (!(await active(tailnetHost()))) throw new CliError("Pasta is unavailable. Check " + log);
        await io.call("me", {});
        io.out("Page " + page + "/ and core on port " + port + " are responding.");
        return 0;
      },
    },
    "web link": {
      about: "Print a private sign-in link. For HTTPS use pasta web link tailnet [--admin <tailscale-login>].",
      async run(args, io) {
        const admin = args.length === 3 && args[1] === "--admin" && /^[a-z0-9@._+-]{1,254}$/i.test(args[2]);
        if (args.length && (args[0] !== "tailnet" || (args.length !== 1 && !admin)))
          throw new CliError("Use pasta web link [tailnet [--admin <tailscale-login>]].");
        const host = args.length ? tailnetHost() : "";
        if (args.length && !host) throw new CliError("Set web.tailnet_host in " + files.config + " and run pasta restart.");
        const address = host ? "https://" + host : page;
        const id = await active(args.length ? host : undefined);
        if (!id) throw new CliError("Run pasta start first.");
        const key = randomBytes(32).toString("hex");
        const hash = admin ? adminDigest(address, key, args[2]) : digest(address + "#" + key);
        writeFileSync(host ? link + "-tailnet" : link, [id, Date.now() + 300000, hash].join(" "), { mode: 0o600 });
        io.out("Open this private link within five minutes:\n" + address + "/_signin#" + key);
        return 0;
      },
    },
  };
}
