# Working on Pasta

For any agent (Claude Code, Codex, Copilot) changing this repo. `CLAUDE.md` brings this file in. The README says
what Pasta is and how it is used.

## What it is

A Space Monkey app: a scratchpad for your own devices. `src/methods.ts` is the table of everything Pasta can
do; the command line (`pasta …`), the page (`src/web`) and the tools an agent gets are all read from it.
`src/app.ts` is the HTTP side the table cannot carry: the page as it is first drawn, uploads and downloads.

## Rules

- **Read the kit's rules first:** `node_modules/spacemonkey/RULES.md`. They say what every Space Monkey app has
  and how one is built, for the version of the kit this app pins. Before building or restyling a view, read
  `node_modules/tofu/skills/building-with-tofu/SKILL.md` as well.
- **This repo holds only what is Pasta's own.** Installing, the network, sign-in, start at sign-in, settings,
  the theme and Administration are the kit's. When one of them is not right, it is changed in the kit, never
  copied or patched here.
- **`bun run standard` says where Pasta departs from the standard.** It finds nothing when nothing does, and
  says which lines are marked as only naming a word it looks for (one, in `src/detect.ts`). Never mark a line or
  respell a word to get past it.
- **Nothing in a trial touches what people pasted.** It lives in `~/.pasta/state/data` (the store and the
  uploaded files). Try a change in a home of its own: `PASTA_HOME=<scratch folder>`, set up with `setup`, with
  ports nothing uses.
- **The core's port is never published.** Only the page's is, and only by `pasta network`. Never run
  `tailscale` yourself.
- The bar is Tofu's shell (`<tofu-shell>` in `src/web/index.html`) with its bar already written inside it, the
  way Tofu takes a bar that comes with the page: it is in the page's first answer, its name switches pots and
  its picture is the live light. Everything inside the bar is one of Tofu's parts (`.t-brand`, `.t-seg`, `.t-btn`).
- Comments say what a thing is for, in plain sentences.

## Checks

```sh
bun run typecheck
bun test
bun run standard
```

## Every change a person using Pasta would notice goes in the changelog

In the same commit as the change, add a line under `## Unreleased` in `CHANGELOG.md`, under `### Added`,
`### Changed`, `### Removed` or `### Fixed`, in words that person understands.

## How work is done here

This project follows the `dev-*` skills (dev-start, dev-review, dev-address, dev-done, dev-issues, dev-status, dev-release).
They read this table. Change a row by hand when it is wrong.

| | |
|---|---|
| Worktrees | `../../src-worktrees/pasta/<slug>` (beside the folder the clones are in), on the branch `work/<slug>` |
| After making a worktree | `bun install --frozen-lockfile` |
| Check a change | `bun run typecheck`, then the nearest test file |
| Check before landing | `bun run typecheck`, then `bun test`, then `bun run standard` |
| Try a change | `bun src/main.ts install` in the worktree: this computer then runs the worktree's files as they are. `pasta install main` puts `main` back when the try is over. To try without touching the installed Pasta, in a new scratch folder: `PASTA_HOME=<scratch folder> bun src/main.ts setup`, then `PASTA_HOME=<scratch folder> PASTA_PORT=<free port> bun src/main.ts serve --as you`, then open `http://127.0.0.1:<that port + 1>` |
| Version is kept in | the tag, `package.json` and the heading in `CHANGELOG.md` |
| Release | push the tag `vX.Y.Z` and make the GitHub release with that version's changelog section as its notes; nothing is built: the tag is what `pasta install release` installs |
