# Working on pasta

Pasta is a scratchpad for your own devices, served over Tailscale. What it does, how to run it and how it is
built are in `README.md`.

## Where it runs

Pasta runs on Windows, as the person's own user, from an installation clone: the README's **Installing it** section
says how it is set up, reached and updated. There is no Linux install.

- What people pasted lives in `~/.pasta/state/data`; the owner's token, the lock and the logs are in `~/.pasta`.
  Nothing in a change's trial may touch that folder.
- Check first: `bun run typecheck` and `bun test`. If either fails, do not install.
- Never run `tailscale`. An update changes nothing about how the page is published.
- Only the page's port (7378) is ever published. The core's (7377) is for the command line and agents on this
  machine: never suggest publishing it.

## How work is done here

This project follows the `spacemonkey-*` skills (spacemonkey-start, spacemonkey-review, spacemonkey-address, spacemonkey-done, spacemonkey-issues, spacemonkey-release, spacemonkey-deploy).
They read this table. `spacemonkey-setup` wrote it; change a row by hand when it is wrong.

| | |
|---|---|
| Kind | server app |
| Worktrees | `../pasta-work/<slug>` (beside the main checkout), on the branch `work/<slug>` |
| After making a worktree | `bun install --frozen-lockfile` |
| Check before landing | `bun run typecheck`, then `bun test` |
| Try a change | `PASTA_PORT=<free port> PASTA_CORE_PORT=<another free port> PASTA_DATA=<scratch folder>/data PASTA_HOME=<scratch folder>/home bun run dev`, then open `http://127.0.0.1:<PASTA_PORT>`. Never use 7377 or 7378: they are the installed Pasta's |
| Channels | candidate, release |
| Version is kept in | the tag and `package.json` |
| Release | push the tag; nothing builds the release's files |
| Deploy | `bun scripts/update.ts <tag>` in the installation clone installs that tag on this machine and restarts Pasta. The newest is `git tag --list 'v*' --sort=-v:refname \| head -1`. Roll back: `bun scripts/update.ts --rollback` (the code and the data saved before the last update come back). `bun scripts/update.ts --list` shows the tags and the backups |
| More | the **Where it runs** section above |
