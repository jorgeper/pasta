import { expect, test } from "bun:test";
import { join } from "node:path";
import { checkApi } from "spacemonkey";
import { testDef } from "./pasta.ts";

// api.json is what pasta has given out: every method, who may call it, what it takes and what it gives. A
// change that would stop a caller working fails here until it is meant (see "An API that only grows" in
// spacemonkey's README).
// With an administrator, as an installed Pasta has one: the tools a connected app is given are part of the API.
const def = testDef({ dataDir: join(import.meta.dir, "unused"), admin: "root" });

test("the API only grows", () => {
  expect(checkApi(def, join(import.meta.dir, "..", "api.json"))).toEqual([]);
});
