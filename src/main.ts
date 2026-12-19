#!/usr/bin/env bun
// Pasta, whichever way it is run: `pasta serve` is the service, `pasta list`, `pasta add` and the rest are its
// command line, and `pasta mcp` its tools for an agent. `pasta help` lists them. spacemonkey makes all of them
// from the one table in methods.ts.
//
// Settings come from the environment:
//   PASTA_PORT       the page's port on localhost, the one that is published (default 7278)
//   PASTA_CORE_PORT  the port the command line and agents on this machine use; never published (default 7277)
//   PASTA_DATA       where everything pasted is kept (default ~/.local/share/pasta)
//   PASTA_MAX_MB     the largest single upload, in MB (default 100)
//   PASTA_URL        the full HTTPS address it is served at; with it, `http://pasta/` is sent on to that address
//   PASTA_LINK       what shared links start with, such as `go/pasta` (default: the page's own address)
//   PASTA_HOME       where the owner's token, the lock and the log are (default ~/.pasta)
//   PASTA_SAYWHAT_URL    saywhat's stream, for dictation, like ws://127.0.0.1:8093/v1/realtime (default: no dictation)
//   PASTA_SAYWHAT_TOKEN  the access token pasta opens it with (`saywhat token create pasta`); never sent to the page
// Both ports listen on 127.0.0.1 only; publish the page's with `tailscale serve`.
import { homedir } from "node:os";
import { join } from "node:path";
import { app } from "spacemonkey";
import { pastaDef } from "./app.ts";
import { saywhatFrom } from "./dictate.ts";

const windows = process.platform === "win32" ? await import("./windows.ts") : undefined;
const def = pastaDef({
  admin: windows?.login || process.env.PASTA_ADMIN || undefined,
  dataDir: process.env.PASTA_DATA || windows?.data || join(homedir(), ".local", "share", "pasta"),
  maxMb: Number(process.env.PASTA_MAX_MB || 100),
  url: windows?.page || process.env.PASTA_URL || undefined,
  link: process.env.PASTA_LINK || undefined,
  saywhat: saywhatFrom(process.env),
});
windows?.configure(def);
await app(def);
