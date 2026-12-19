// Local Windows installation. Keep the existing app, owner CLI and permission checks.
// A Windows account can open the page with a one-use link from its private Pasta home.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { type AppDef, CliError, ensureHome, ensureToken, homeDir, paths, start } from "spacemonkey";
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

// The fragment never reaches the server in an address or a referrer.
function signIn() {
  const nonce = randomBytes(16).toString("base64");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Pasta</title>
<h1>Pasta</h1><p>Run <code>pasta web link</code> in PowerShell and open the link to sign in.</p>
<script nonce="${nonce}">
const key = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(key)) {
  history.replaceState(null,"","/");
  fetch("/_login",{method:"POST",body:key}).then(r => {
    if (r.ok) location.replace("/");
    else document.querySelector("p").prepend("This link has expired or was already used. ");
  });
}
</script></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; script-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'",
      },
    },
  );
}

function protect(def: AppDef, instance: string) {
  const gate = def.gate;
  let session = "",
    expires = 0;
  const cookie = "pasta_" + pagePort + "=";
  const signed = (req: Request) =>
    expires > Date.now() &&
    req.headers
      .get("cookie")
      ?.split(/;\s*/)
      .includes(cookie + session);
  def.identify = (req) => (signed(req) ? { id: login, role: "member" } : null);
  def.gate = async (req, from) => {
    const u = new URL(req.url);
    const origin = req.headers.get("origin");
    if (
      u.origin !== page ||
      req.headers.get("host") !== u.host ||
      req.headers.has("x-forwarded-host") ||
      req.headers.has("forwarded") ||
      req.headers.has("tailscale-user-login") ||
      (origin !== null && origin !== page)
    )
      return new Response(null, { status: 403 });
    const denied = await gate?.(req, from);
    if (denied) return denied;
    if (u.pathname === "/_status" && req.method === "GET")
      return new Response(instance, { headers: { "cache-control": "no-store" } });
    if (u.pathname === "/_login" && req.method === "POST") {
      if (origin !== page || req.headers.get("content-length") !== "64") return new Response(null, { status: 403 });
      const key = await req.text();
      const [id, until, hash] = read(link).split(" ");
      if (id !== instance || !(Number(until) > Date.now()) || digest(key) !== hash) return new Response(null, { status: 401 });
      rmSync(link);
      session = randomBytes(32).toString("hex");
      expires = Date.now() + 43200000;
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "no-store",
          "set-cookie": cookie + session + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200",
        },
      });
    }
    if (req.method === "GET" && u.pathname === "/_signin") return signIn();
    if (signed(req)) return;
    // Space Monkey authenticates connected apps separately.
    if (
      [
        "/.well-known/oauth-authorization-server",
        "/.well-known/oauth-protected-resource/mcp",
        "/token",
        "/revoke",
        "/mcp",
      ].includes(u.pathname)
    )
      return;
    if (req.method === "GET" && u.pathname === "/") return signIn();
    return new Response("Sign in with pasta web link first.", { status: 401 });
  };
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
      for (const file of [running, stopFile, link]) rmSync(file, { force: true });
    } finally {
      service.stop();
    }
  }
}

async function active() {
  const id = read(running);
  if (!id) return "";
  try {
    const res = await fetch(page + "/_status", { signal: AbortSignal.timeout(1000), redirect: "error" });
    return res.ok && (await res.text()) === id ? id : "";
  } catch {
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
        if (!(await active())) throw new CliError("Pasta is unavailable. Check " + log);
        await io.call("me", {});
        io.out("Page " + page + "/ and core on port " + port + " are responding.");
        return 0;
      },
    },
    "web link": {
      about: "Sign this account into Pasta once.",
      async run(_, io) {
        const id = await active();
        if (!id) throw new CliError("Run pasta start first.");
        const key = randomBytes(32).toString("hex");
        writeFileSync(link, [id, Date.now() + 300000, digest(key)].join(" "), { mode: 0o600 });
        io.out("Open this private link within five minutes:\n" + page + "/_signin#" + key);
        return 0;
      },
    },
  };
}
