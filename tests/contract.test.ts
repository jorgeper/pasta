import { expect, test } from "bun:test";
import { join } from "node:path";
import { checkApi } from "spacemonkey";
import { pastaDef } from "../src/app.ts";

// api.json is what pasta has given out: every method, who may call it, what it takes and what it gives. A
// change that would stop a caller working fails here until it is meant (see "An API that only grows" in
// spacemonkey's README).
const def = pastaDef({ dataDir: join(import.meta.dir, "unused") });

test("the API only grows", () => {
  expect(checkApi(def, join(import.meta.dir, "..", "api.json"))).toEqual([]);
});
