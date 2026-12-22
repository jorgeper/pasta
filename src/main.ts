#!/usr/bin/env bun
// Pasta, whichever way it is run: `pasta serve` is the service, `pasta list`, `pasta add` and the rest are its
// command line, and `pasta mcp` its tools for an agent. `pasta help` lists them. spacemonkey makes all of them
// from the one table in methods.ts.
//
// Pasta runs on Windows. Settings come from the environment:
//   PASTA_PORT       the page's port on this computer (default 7378)
//   PASTA_CORE_PORT  the port the command line and agents on this machine use; never published (default 7377)
//   PASTA_DATA       where everything pasted is kept (default ~/.pasta/state/data)
//   PASTA_MAX_MB     the largest single upload, in MB (default 100)
//   PASTA_LINK       what shared links start with, such as `go/pasta` (default: the page's own address)
//   PASTA_HOME       where the owner's token, the lock and the log are (default ~/.pasta)
//   PASTA_SAYWHAT_URL    saywhat's stream, for dictation, like ws://127.0.0.1:8093/v1/realtime (default: no dictation)
//   PASTA_SAYWHAT_TOKEN  the access token pasta opens it with (`saywhat token create pasta`); never sent to the page
// Both ports listen on 127.0.0.1 only. windows.ts has the sign-in and the address on a tailnet.
import { app } from "spacemonkey";
import { pastaDef } from "./app.ts";
import { saywhatFrom } from "./dictate.ts";

if (process.platform !== "win32") {
  console.error("Pasta runs on Windows only.");
  process.exit(1);
}
const windows = await import("./windows.ts");
const def = pastaDef({
  admin: windows.login,
  dataDir: process.env.PASTA_DATA || windows.data,
  maxMb: Number(process.env.PASTA_MAX_MB || 100),
  url: windows.page,
  link: process.env.PASTA_LINK || undefined,
  saywhat: saywhatFrom(process.env),
});
windows.configure(def);
await app(def);
