import { join } from "node:path";
import { bundleCss } from "tofu/server";

const root = join(import.meta.dir, "views");

async function build(view: string) {
  const [page, styles, script] = await Promise.all([
    Bun.file(join(root, `${view}.html`)).text(),
    bundleCss(join(root, "view.css")),
    Bun.build({ entrypoints: [join(root, `${view}.ts`)], target: "browser", format: "iife", minify: true }),
  ]);
  if (!script.success) throw new AggregateError(script.logs, "Pasta view did not build");
  // Keep only tofu's main Latin face inline; its system fallbacks handle other alphabets.
  const css = styles.css.replace(/@font-face\s*\{[^}]*\}/g, rule => {
    const font = styles.fonts.find(f => f.path.includes("nunito-latin-wght-") && rule.includes(f.path));
    return font ? rule.replace(font.path, `data:${font.type};base64,${Buffer.from(font.bytes).toString("base64")}`) : "";
  });
  const js = (await script.outputs[0]!.text()).replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
    <title>Pasta</title><style>${css}</style></head><body>
    <main><fieldset disabled>${page}</fieldset><div id="status" class="t-hint" role="status">Waiting for Pasta…</div></main>
    <script>${js}</script></body></html>`;
}

export function pasteView(view: "browse" | "composer") {
  let cached: Promise<string> | undefined;
  return { resourceUri: `ui://pasta/${view}`, html: () => cached ??= build(view) };
}
