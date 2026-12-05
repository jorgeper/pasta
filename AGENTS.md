# Working on pasta

Pasta is a scratchpad for your own devices, served over Tailscale. What it does, how to run it and how it is
built are in `README.md`.

## Deploying

Pasta runs on this machine as two systemd user services of the `pasta` user (`scripts/install.sh` explains them)
and is served at its tailnet address by that user's own Tailscale node. A deploy replaces `/home/pasta/pasta` with
a commit from this repository and restarts the app. What people pasted lives in `/home/pasta/.local/share/pasta`
and is never touched. The owner's token, the lock and the core's log are in `/home/pasta/.pasta`, which the
install makes once and then keeps.

`scripts/deploy.sh <ref>` sends that commit to the `pasta` user, runs the install there, and waits for the app to
answer. Only committed work goes. To set what shared links start with, `PASTA_LINK=go/pasta scripts/deploy.sh
<ref>`; once set, later deploys keep it.

- Check first: `bun run typecheck` and `bun test`. If either fails, do not deploy.
- Report the commit deployed and the script's last line. If it says pasta does not answer, say so plainly: the
  previous checkout is at `/home/pasta/pasta.old`, and the app's log is `journalctl --user -u pasta -n 30` run as
  `pasta`, which only the person can do. The core also logs to `/home/pasta/.pasta/logs/core.log`, which only the
  person can read.
- Never run `tailscale`. A deploy changes nothing about how the page is published.
- Only the page's port (7278) is published. The core's (7277) is for the command line and agents on this
  machine: never suggest publishing it.
- A ref whose `package.json` depends on a folder of this machine (`file:../spacemonkey`) cannot be deployed: the
  script refuses it. Say so; pinning it to a tag is the person's call.
- `sudo` is only ever used through `scripts/deploy.sh`. If anything else seems to need it, stop and ask.

### One-time setup

`scripts/deploy.sh` exits with status 2 and "the one-time setup has not been done" until the person has run
these, from their own account (they need the sudo password, so give them the commands; do not try them):

```sh
sudo install -m 755 -o root -g root scripts/deploy-receive.sh /usr/local/bin/pasta-deploy-receive
echo "$USER ALL=(pasta) NOPASSWD: /usr/local/bin/pasta-deploy-receive" | sudo tee /etc/sudoers.d/pasta-deploy
sudo chmod 440 /etc/sudoers.d/pasta-deploy
sudo visudo -cf /etc/sudoers.d/pasta-deploy
```

This lets that account run one program as `pasta` without a password: the receiver, which unpacks what it is sent
and runs its install script. If `scripts/deploy-receive.sh` changes, the first line has to be run again.

## How work is done here

This project follows the `spacemonkey-*` skills (spacemonkey-start, spacemonkey-review, spacemonkey-address, spacemonkey-done, spacemonkey-issues, spacemonkey-release, spacemonkey-deploy).
They read this table. `spacemonkey-setup` wrote it; change a row by hand when it is wrong.

| | |
|---|---|
| Kind | server app |
| Worktrees | `../pasta-work/<slug>` (beside the main checkout), on the branch `work/<slug>` |
| After making a worktree | `bun install --frozen-lockfile` |
| Check before landing | `bun run typecheck`, then `bun test` |
| Try a change | `PASTA_PORT=<free port> PASTA_CORE_PORT=<another free port> PASTA_DATA=<scratch folder>/data PASTA_HOME=<scratch folder>/home bun run dev`, then open `http://127.0.0.1:<PASTA_PORT>`. Never use 7277 or 7278: they are the deployed pasta's |
| Channels | candidate, release |
| Version is kept in | the tag and `package.json` |
| Release | push the tag; nothing builds the release's files |
| Deploy | `scripts/deploy.sh <tag>` installs that tag on this machine as the `pasta` user, and reaches everyone on the tailnet. The newest is `git tag --list 'v*' --sort=-v:refname \| head -1`. Roll back: `scripts/deploy.sh <the previous tag>` (what was pasted is kept; the checkout it replaced is also at `/home/pasta/pasta.old`). Nothing lists what is deployed yet |
| More | the **Deploying** section above |
