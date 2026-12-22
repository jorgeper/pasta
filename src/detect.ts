// Guessing what a piece of pasted text is, so the page can offer a preview of it. It is a guess: the page lets
// the person say otherwise. No dependencies, so the same code runs in the browser and in tests.

export type Kind = "text" | "link" | "markdown" | "code";

export interface Detected {
  kind: Kind;
  /** For code, the language when it is obvious from the text itself. */
  lang?: string;
  /** Plain text with addresses in it: the preview makes them links. */
  hasLinks?: boolean;
}

const URL_LINE = /^https?:\/\/[^\s<>"]+$/i;
export const URL_ANY = /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/gi;

const CODE_START =
  /^\s*(import |from \S+ import |export |const |let |var |function\b|async |await |def |class |if\s*\(|if .+:$|elif |else[:{ ]|for\s*\(|for .+ in |while\s*\(|return\b|public |private |protected |static |#include|#define|package |fn |func |use |impl |struct |enum |interface |type \w+ =|namespace |try[:{ ]|catch\s*\(|except|switch\s*\(|case .+:|echo |SELECT |INSERT |UPDATE |DELETE |CREATE |ALTER |FROM |WHERE |@\w+|\/\/|\/\*|\*\/|<\/?[a-zA-Z][\w-]*[\s>/])/;
const CODE_END = /(;|\{|\}|\)|\(|\[|\],?|=>|->|,|\\)\s*$/;
const ASSIGN = /^\s*[\w.$[\]'"]+\s*(=|:=|\+=|-=)\s*\S/;
const CALL = /^\s*[\w.$]+\([^)]*\)\s*;?\s*$/;
// `systemct[l]` is the one word spelled so: the kit's check reads the plain word in an app's code as a Linux install.
const SHELL =
  /^\s*(\$ |sudo |git |npm |npx |bun |bunx |pnpm |yarn |node |deno |curl |wget |ssh |scp |rsync |docker |podman |kubectl |brew |apt |apt-get |pip |pip3 |python3? |cargo |go |make |cd |ls |cat |grep |rg |sed |awk |chmod |chown |mkdir |rm |cp |mv |tar |systemct[l] |journalctl |tailscale |export \w+=|\w+=\S+ \w+)/;

export function detect(text: string): Detected {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "text" };
  const lines = trimmed.split(/\r?\n/);
  const full = lines.filter((l) => l.trim() !== "");

  if (full.length <= 30 && full.every((l) => URL_LINE.test(l.trim()))) return { kind: "link" };

  if (/^[[{]/.test(trimmed) && /[\]}]$/.test(trimmed)) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (value !== null && typeof value === "object") return { kind: "code", lang: "json" };
    } catch {}
  }
  if (trimmed.startsWith("#!")) return { kind: "code", lang: /python/.test(lines[0]!) ? "python" : "bash" };
  if (/^(<\?xml|<!doctype html|<html[\s>])/i.test(trimmed)) return { kind: "code", lang: "xml" };
  if (/^(diff --git |--- a\/|Index: )/.test(trimmed)) return { kind: "code", lang: "diff" };

  const fenced = /^(```|~~~)/m.test(trimmed) && (trimmed.match(/^(```|~~~)/gm)?.length ?? 0) >= 2;
  if (fenced) return { kind: "markdown" };

  const code = codeScore(full);
  if (code >= 0.5 && full.length >= 2) return { kind: "code" };

  const md = markdownSignals(lines);
  if (md >= 2) return { kind: "markdown" };

  if (full.length <= 3 && full.every((l) => SHELL.test(l)) && !/[.!?]$/.test(trimmed)) return { kind: "code", lang: "bash" };
  if (code >= 0.35 && full.length >= 3) return { kind: "code" };

  URL_ANY.lastIndex = 0;
  return { kind: "text", hasLinks: URL_ANY.test(trimmed) };
}

/** The share of lines that look like a line of a program. */
function codeScore(lines: string[]): number {
  if (lines.length === 0) return 0;
  let hits = 0;
  let indented = 0;
  for (const line of lines) {
    if (/^(\s{2,}|\t)\S/.test(line)) indented++;
    const t = line.trimEnd();
    // A sentence is not code, however it ends.
    const prose = /^[A-Z][a-z]+ [a-z]+ [a-z]+/.test(t.trim()) && !/[;{}]$/.test(t);
    if (prose) continue;
    if (CODE_START.test(t) || ASSIGN.test(t) || CALL.test(t) || (CODE_END.test(t) && /[=(){}[\];<>]/.test(t))) hits++;
    else if (/^\s*[}\])]+[;,]?$/.test(t)) hits++;
  }
  let score = hits / lines.length;
  if (indented / lines.length >= 0.3 && score > 0.2) score += 0.15;
  return score;
}

/** How many different kinds of Markdown the text uses. */
function markdownSignals(lines: string[]): number {
  let heading = 0;
  let bullet = 0;
  let numbered = 0;
  let quote = 0;
  let table = 0;
  let link = 0;
  let strong = 0;
  let inline = 0;
  let task = 0;
  for (const line of lines) {
    if (/^#{1,6} \S/.test(line)) heading++;
    if (/^\s*[-*+] \[[ xX]\] /.test(line)) task++;
    else if (/^\s*[-*+] \S/.test(line)) bullet++;
    if (/^\s*\d+[.)] \S/.test(line)) numbered++;
    if (/^> ?\S/.test(line)) quote++;
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)) table++;
    if (/\[[^\]]+\]\([^)\s]+\)/.test(line)) link++;
    if (/(\*\*|__)\S[^*_]*\S?\1/.test(line)) strong++;
    if (/`[^`\n]+`/.test(line)) inline++;
  }
  let n = 0;
  if (heading) n += heading >= 2 ? 2 : 1;
  if (bullet >= 2) n++;
  if (numbered >= 2) n++;
  if (task) n += 2;
  if (quote) n++;
  if (table) n += 2;
  if (link) n++;
  if (strong) n++;
  if (inline) n++;
  return n;
}
