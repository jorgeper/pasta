// Starts pasta. Settings come from the environment:
//   PASTA_PORT    the port on localhost (default 7278)
//   PASTA_DATA    where everything pasted is kept (default ~/.local/share/pasta)
//   PASTA_MAX_MB  the largest single upload, in MB (default 100)
//   PASTA_URL     the full HTTPS address it is served at; with it, `http://pasta/` is sent on to that address
//   PASTA_LINK    what shared links start with, such as `go/pasta` (default: the page's own address)
//   PASTA_HOST    the address to listen on (default 127.0.0.1; leave it there and publish with `tailscale serve`)
import { homedir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.ts";

const port = Number(process.env.PASTA_PORT ?? 7278);
const hostname = process.env.PASTA_HOST ?? "127.0.0.1";
const dataDir = process.env.PASTA_DATA ?? join(homedir(), ".local", "share", "pasta");
const maxMb = Number(process.env.PASTA_MAX_MB ?? 100);

const app = await createApp(dataDir, process.env.PASTA_URL || undefined, process.env.PASTA_LINK || undefined);
const server = Bun.serve({
  port,
  hostname,
  maxRequestBodySize: maxMb * 1024 * 1024,
  fetch: (req, server) => app.fetch(req, server),
});

console.log(`pasta on http://${server.hostname}:${server.port}, keeping things in ${dataDir}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void server.stop(true).then(() => {
      app.close();
      process.exit(0);
    });
  });
}
