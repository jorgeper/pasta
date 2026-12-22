// Pasta as the tests ask it. Who is looking is the kit's to say when Pasta is installed; here each request says
// it in the headers Tailscale Serve would add, and one that names nobody comes from a guest, so that what a
// member and a guest may do can be tried without a tailnet.
import { type AppDef, open, tailscaleIdentity } from "spacemonkey";
import { pastaDef as def } from "../src/app.ts";
import { Pasta, type Settings } from "../src/methods.ts";
import type { Store } from "../src/store.ts";

export function testDef(settings: Settings): AppDef {
  const made = def(settings);
  // An app that says who is looking itself is reached in a way the kit does not know, so here the administrator
  // and the address, which the kit fills in for the installed Pasta, are named.
  const permissions = made.permissions && { ...made.permissions, admin: settings.admin, origin: settings.url && new URL(settings.url).origin };
  return { ...made, permissions, identify: tailscaleIdentity("member", { nobody: "guest" }) };
}

export interface App {
  fetch(req: Request, server?: { timeout(req: Request, seconds: number): void }): Promise<Response>;
  close(): void;
  store: Store;
}

/** Pasta with no ports, keeping things in `dataDir`. */
export async function createApp(dataDir: string, publicUrl?: string, linkBase?: string): Promise<App> {
  const opened = await open(testDef({ dataDir, url: publicUrl, link: linkBase }), dataDir);
  return { fetch: opened.fetch, close: opened.stop, store: new Pasta({ dataDir }).store(opened.core.db) };
}
