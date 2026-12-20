import type { Browse, Draft } from "../paste-tools.ts";

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const controls = document.querySelector("fieldset")!;
const pot = byId<HTMLSelectElement>("pot");
const version = "2026-01-26";
type HostContext = { theme?: string; density?: string; styles?: { variables?: Record<string, string> } };
type Result = {
  protocolVersion?: string; hostContext?: HostContext;
  isError?: boolean; content?: { text?: string }[]; structuredContent?: unknown;
};
type Tools = { paste_browse: Browse; paste_draft: Draft; paste_send: { pot: string; id: string } };
const pending = new Map<number, { resolve: (result: Result) => void; reject: (error: Error) => void }>();
let sequence = 0;
let origin = "*";

export function status(words: string, error = false) {
  const line = byId("status");
  line.textContent = words;
  line.classList.toggle("error", error);
}

export async function wait(words: string, work: () => Promise<void>) {
  if (controls.disabled) return;
  controls.disabled = true;
  status(words);
  try {
    await work();
  } catch (error) {
    status(error instanceof Error ? error.message : "Could not finish. Try again.", true);
  } finally {
    controls.disabled = false;
  }
}

function post(message: object) {
  parent.postMessage({ jsonrpc: "2.0", ...message }, origin);
}

export function request(method: string, params: object) {
  const id = ++sequence;
  return new Promise<Result>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    post({ id, method, params });
  });
}

function content<T>(result: Result): T {
  if (result?.isError) throw new Error(result.content?.[0]?.text || "Pasta refused the request.");
  if (!result?.structuredContent) throw new Error("No result from Pasta. Try again.");
  return result.structuredContent as T;
}

export async function call<K extends keyof Tools>(name: K, args: object) {
  return content<Tools[K]>(await request("tools/call", { name, arguments: args }));
}

export function destinations(data: Browse | Draft) {
  pot.replaceChildren(...data.pots.map(p => new Option(p.title, p.id)));
  pot.value = data.pot;
}

function context(ctx: HostContext) {
  const root = document.documentElement;
  if (ctx.theme) root.dataset.theme = ctx.theme;
  if (ctx.density) root.dataset.density = ctx.density;
  for (const [key, value] of Object.entries(ctx.styles?.variables ?? {})) {
    if (/^--t-[\w-]+$/.test(key)) root.style.setProperty(key, value);
  }
}

export async function connect<T>(render: (data: T) => void) {
  let ready = false;
  let height = 0;
  const main = document.querySelector("main")!;
  const resize = new ResizeObserver(() => {
    if (height === main.offsetHeight) return;
    height = main.offsetHeight;
    post({ method: "ui/notifications/size-changed", params: { height } });
  });
  window.addEventListener("message", event => {
    const msg = event.data;
    if (event.source !== parent || (origin !== "*" && event.origin !== origin) || msg?.jsonrpc !== "2.0") return;
    if (!msg.method) {
      const req = pending.get(msg.id);
      if (!req) return;
      if (origin === "*" && event.origin !== "null") origin = event.origin;
      pending.delete(msg.id);
      if (msg.error) req.reject(new Error(msg.error.message));
      else req.resolve(msg.result);
      return;
    }
    if (!ready) return;
    switch (msg.method) {
      case "ui/notifications/host-context-changed": context(msg.params); break;
      case "ui/notifications/tool-input":
        controls.disabled = true;
        status("Waiting for Pasta…");
        break;
      case "ui/notifications/tool-result":
        try {
          render(content<T>(msg.params));
          controls.disabled = false;
          status("");
        } catch (error) {
          status(String(error), true);
        }
        break;
      case "ui/resource-teardown":
        ready = false;
        resize.disconnect();
        controls.disabled = true;
        post({ id: msg.id, result: {} });
        break;
    }
  });
  try {
    const init = await request("ui/initialize", {
      protocolVersion: version, appInfo: { name: "Pasta", version: "1" }, appCapabilities: {},
    });
    if (init.protocolVersion !== version) throw new Error("This host needs a different version of the Pasta view.");
    context(init.hostContext ?? {});
    ready = true;
    post({ method: "ui/notifications/initialized", params: {} });
    resize.observe(main);
  } catch (error) {
    status(String(error), true);
  }
}
