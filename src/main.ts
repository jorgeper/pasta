#!/usr/bin/env bun
import { app } from "spacemonkey";
import { pastaDef } from "./app.ts";
import { settingsIn } from "./settings.ts";

// The whole program. `pasta serve` is the core, `pasta list`, `pasta add` and the rest its command line, and
// `pasta mcp` the tools for an agent: all of them from the methods in methods.ts. Installing it, starting it,
// its network and its sign-in are the kit's commands (`pasta install`, `pasta network`, `pasta web link`).
await app(pastaDef(settingsIn()));
