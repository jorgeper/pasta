// Pasta as the tests ask it. Who is looking is the kit's to say when Pasta is installed; here each request says
// it in the headers Tailscale Serve would add, and one that names nobody comes from `ME`, the way every browser
// is the person who installed Pasta when it is reached by the sign-in link. So what one member may do, and what
// another may not, can be tried without a tailnet or a link.
import { type AppDef, open, tailscaleIdentity } from "spacemonkey";
import { pastaDef as def } from "../src/app.ts";
import { Pasta, type Settings } from "../src/methods.ts";
import type { Store } from "../src/store.ts";

/** The person a request is from when it names nobody. */
export const ME = "me@example.com";

export function testDef(settings: Settings): AppDef {
  const made = def(settings);
  // An app that says who is looking itself is reached in a way the kit does not know, so here the administrator
  // and the address, which the kit fills in for the installed Pasta, are named.
  const permissions = made.permissions && { ...made.permissions, admin: settings.admin, origin: settings.url && new URL(settings.url).origin };
  const named = tailscaleIdentity("member");
  return { ...made, permissions, identify: async (req) => (await named(req)) ?? { id: ME, role: "member", name: ME } };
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
