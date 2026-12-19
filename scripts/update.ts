// Run inside the Windows installation clone.
// Each update keeps the previous commit and data. A rollback keeps the replaced data too.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
const repo = resolve(import.meta.dir, "..");
const home = resolve(process.env.PASTA_HOME || join(homedir(), ".pasta"));
const data = join(home, "state", "data");
const backups = join(home, "backups");
const lock = join(home, "updating");
const [action, branch, ...rest] = process.argv.slice(2);

function run(cmd: string[], show = false) {
  const p = Bun.spawnSync(cmd, {
    cwd: repo,
    stdin: "ignore",
    stdout: show ? "inherit" : "pipe",
    stderr: "inherit",
    env: { ...process.env, PASTA_HOME: home, PASTA_UPDATING: String(process.pid) },
  });
  if (!p.success) throw Error(cmd.join(" ") + " failed.");
  return p.stdout?.toString().trim() || "";
}
const git = (...args: string[]) => run(["git", ...args]);
const pasta = (command: string) => run([process.execPath, "--no-env-file", "--config=NUL", "src/main.ts", command], true);
function install(commit: string) {
  git("checkout", "--quiet", "--detach", commit);
  run([process.execPath, "install", "--frozen-lockfile"], true);
}
function start() {
  pasta("start");
  pasta("doctor");
}
type Copy = { from: string; to: string; dir: string };
function copies(): Copy[] {
  if (!existsSync(backups)) return [];
  return readdirSync(backups)
    .sort()
    .reverse()
    .flatMap((name) => {
      const dir = join(backups, name);
      const note = join(dir, "update.json");
      if (!existsSync(note)) return [];
      const { from, to } = JSON.parse(readFileSync(note, "utf8"));
      if (![from, to].every((v) => /^[a-f0-9]{40}$/.test(v))) throw Error("Invalid backup record " + note);
      return [{ from, to, dir }];
    });
}

function update() {
  if (process.platform !== "win32" || git("rev-parse", "--git-dir") !== ".git")
    throw Error("Run this in the Windows installation clone.");
  if (rest.length || !action || (action === "--branch" ? !branch : branch !== undefined))
    throw Error("Use --branch <name>, <tag>, --latest, --list or --rollback.");
  const from = git("rev-parse", "HEAD");
  const rollback = action === "--rollback";
  const last = copies()[0];
  let to: string;
  if (rollback) {
    if (!last || last.to !== from || !existsSync(join(last.dir, "data", "pasta.db")))
      throw Error("No matching update to roll back.");
    to = last.from;
  } else if (action === "--branch") {
    git("check-ref-format", "refs/heads/" + branch);
    git("fetch", "--quiet", "origin", "refs/heads/" + branch);
    to = git("rev-parse", "--verify", "FETCH_HEAD^{commit}");
  } else {
    git("fetch", "--quiet", "--tags", "origin");
    const tags = git("tag", "--list", "v*")
      .split(/\r?\n/)
      .filter((t) => /^v\d+\.\d+\.\d+(-rc\.\d+)?$/.test(t))
      .sort((a, b) => Bun.semver.order(b.slice(1), a.slice(1)));
    if (action === "--list") {
      console.log("Installed " + from + "\nTags: " + tags.join(", "));
      for (const copy of copies()) console.log(copy.from + " to " + copy.to + " in " + copy.dir);
      return;
    }
    const tag = action === "--latest" ? tags[0] : action;
    if (!tag || !tags.includes(tag)) throw Error("Unknown release. See --list.");
    to = git("rev-parse", "--verify", "refs/tags/" + tag + "^{commit}");
  }
  if (from === to) {
    console.log(to + " is already installed.");
    return;
  }
  if (git("status", "--porcelain")) throw Error("The installation clone has local changes.");
  if (process.env.PASTA_DATA || !existsSync(join(data, "pasta.db")))
    throw Error("Updates need the default data folder. Run pasta setup and pasta start first.");
  for (const file of ["bin/pasta.cmd", "scripts/update.ts", "src/windows.ts"])
    if (!git("ls-tree", "--name-only", to, "--", file)) throw Error("That version lacks Windows support.");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  mkdirSync(lock);
  try {
    const dir = mkdtempSync(join(backups, new Date().toISOString().replace(/:/g, "-") + (rollback ? "-replaced-" : "-")));
    const saved = join(dir, "data");
    pasta("stop");
    let changed = false,
      starting = false;
    try {
      if (!rollback) cpSync(data, saved, { recursive: true, preserveTimestamps: true });
      if (!rollback) console.log("Saved " + from + " data in " + dir);
      install(to);
      if (rollback) {
        renameSync(data, saved);
        console.log("Kept replaced data in " + saved);
        changed = true;
        cpSync(join(last.dir, "data"), data, { recursive: true, preserveTimestamps: true });
      }
      starting = true;
      start();
      if (rollback) renameSync(join(last.dir, "update.json"), join(last.dir, "restored.json"));
      else writeFileSync(join(dir, "update.json"), JSON.stringify({ from, to }));
    } catch (error) {
      console.error("Update failed. Restoring " + from);
      if (starting) pasta("stop");
      install(from);
      if (changed || starting) {
        if (existsSync(data)) renameSync(data, join(dir, "failed"));
        cpSync(saved, data, { recursive: true, preserveTimestamps: true });
      }
      start();
      throw error;
    }
    console.log("Installed " + to + " (was " + from + ").");
    if (!rollback) console.log("To restore the previous code and data run bun scripts/update.ts --rollback");
  } finally {
    rmdirSync(lock);
  }
}
try {
  update();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
