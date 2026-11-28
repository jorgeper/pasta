// Drawing Markdown and colouring code. These libraries are most of the page's weight, so this file is its own
// piece of the script, fetched after the page is already usable (see `loadRich` in app.ts).
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { marked } from "marked";

export function highlighted(text: string, lang?: string): { html: string; lang?: string } {
  try {
    if (lang && hljs.getLanguage(lang)) return { html: hljs.highlight(text, { language: lang }).value, lang };
    // Guessing the language of a long text is slow, and a guess from its start is as good.
    const guess = hljs.highlightAuto(text.slice(0, 20_000));
    if (guess.language && text.length <= 20_000) return { html: guess.value, lang: guess.language };
    if (guess.language) return { html: hljs.highlight(text, { language: guess.language }).value, lang: guess.language };
  } catch {}
  return { html: escapeHtml(text) };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const name = (lang ?? "").trim().split(/\s+/)[0];
      return `<pre><code>${highlighted(text, name || undefined).html}</code></pre>`;
    },
  },
});
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node instanceof HTMLAnchorElement) {
    node.target = "_blank";
    node.rel = "noopener noreferrer";
  }
});

/** Markdown as HTML that is safe to put in the page. */
export function markdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, { async: false }), { FORBID_TAGS: ["style", "form", "input", "button"] });
}
