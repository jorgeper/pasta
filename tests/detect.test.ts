import { expect, test } from "bun:test";
import { detect } from "../src/detect.ts";

const kind = (text: string) => detect(text).kind;

test("one address, or a list of them, is a link", () => {
  expect(kind("https://example.com/a?b=1")).toBe("link");
  expect(kind("https://example.com\nhttp://two.example/x\n")).toBe("link");
});

test("words with an address in them are text with links", () => {
  expect(detect("see https://example.com for more")).toEqual({ kind: "text", hasLinks: true });
});

test("plain words are text", () => {
  expect(kind("Pick up milk on the way home.")).toBe("text");
  expect(kind("Dear Ana,\n\nThanks for the note. I will call you on Monday.\n\nJorge")).toBe("text");
  expect(kind("4242 4242 4242 4242")).toBe("text");
  expect(kind("Meeting notes: we agreed to ship on Friday, and to talk again (briefly) next week.")).toBe("text");
});

test("markdown", () => {
  expect(kind("# Title\n\nSome words with **bold** in them.\n\n- one\n- two\n")).toBe("markdown");
  expect(kind("Here:\n\n```js\nconst a = 1;\n```\n")).toBe("markdown");
  expect(kind("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("markdown");
  expect(kind("- [ ] buy milk\n- [x] call Ana")).toBe("markdown");
});

test("a plain list alone is not markdown", () => {
  expect(kind("- milk\n- eggs")).toBe("text");
});

test("code", () => {
  expect(detect('{"a": 1, "b": [true, null]}')).toEqual({ kind: "code", lang: "json" });
  expect(kind("function add(a, b) {\n  return a + b;\n}\n")).toBe("code");
  expect(kind("import os\n\ndef main():\n    print(os.getcwd())\n\nmain()\n")).toBe("code");
  expect(kind("# count the words\nimport sys\nfor line in sys.stdin:\n    print(len(line.split()))\n")).toBe("code");
  expect(detect("#!/bin/sh\necho hi\n")).toEqual({ kind: "code", lang: "bash" });
  expect(kind("SELECT id, name\nFROM users\nWHERE id = 3;")).toBe("code");
  expect(kind("<div class=\"a\">\n  <span>hi</span>\n</div>")).toBe("code");
});

test("a command line is code", () => {
  expect(detect("git rebase -i HEAD~3")).toEqual({ kind: "code", lang: "bash" });
  expect(detect("curl -fsSL https://example.com/install.sh | sh")).toEqual({ kind: "code", lang: "bash" });
});
