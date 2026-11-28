# pasta

A scratchpad shared by your own devices over Tailscale. Paste text, an image or a file on one device and it is
there on the others. No accounts: being on your tailnet is the only key.

- **Scratchpad**: a stack of pasted things, newest at the bottom next to an always-empty paste box.
- **Copy, Download, Archive, Delete** on each thing. Archiving takes it off the scratchpad; the archive is
  searchable and anything in it can be restored.
- **Preview or Raw**: links, Markdown and code are detected and shown drawn; a switch shows the raw text. The
  detection is a guess, so the type chip on each card lets you change it.
- **Live**: every open page updates as soon as anything changes.

## Using it

| | Laptop | Phone |
|---|---|---|
| Paste | `⌘V` anywhere on the page, or drop a file on it | the blue button, then Safari's own "Paste" bubble |
| Copy the newest thing | `⌘C` with nothing selected | **Copy** on the card |
| Type something | type in the box, `Return` | type in the box, the blue button |
| Add a photo or file | `+` | `+` |

From a terminal:

```sh
echo hello | curl --data-binary @- https://pasta.<tailnet>.ts.net/    # add text
curl -T photo.jpg https://pasta.<tailnet>.ts.net/                     # add a file
curl https://pasta.<tailnet>.ts.net/raw                               # print the newest thing
```

### iPhone shortcuts

iOS does not let a web page appear in the share sheet, but a Shortcut can. In the Shortcuts app:

- **Send to Pasta** (share sheet): turn on *Show in Share Sheet*, then one action, *Get Contents of URL*:
  URL `https://pasta.<tailnet>.ts.net/api/items`, Method `POST`, Request Body `File`, File `Shortcut Input`.
- **Clipboard to Pasta**: *Get Clipboard*, then the same action with File set to `Clipboard`.
- **Pasta to clipboard**: *Get Contents of URL* `https://pasta.<tailnet>.ts.net/raw`, then *Copy to Clipboard*.

The last two work well on the Action Button or as home screen icons. The page itself can also be put on the home
screen (Share, *Add to Home Screen*).

## Running it

Needs [Bun](https://bun.sh).

```sh
bun install
bun start        # http://127.0.0.1:7278
bun test
```

Settings, from the environment:

| | default | |
|---|---|---|
| `PASTA_PORT` | `7278` | the port on localhost |
| `PASTA_DATA` | `~/.local/share/pasta` | where everything pasted is kept (`pasta.db` and `blobs/`) |
| `PASTA_MAX_MB` | `100` | the largest single upload |
| `PASTA_URL` | none | the full HTTPS address; with it, any other name or plain HTTP is redirected there |
| `PASTA_HOST` | `127.0.0.1` | leave it; Tailscale publishes the port |

## Putting it on a server, at `pasta.<tailnet>.ts.net`

A Tailscale address is a machine's name, so for pasta to have its own, it gets its own small Tailscale node:
a second `tailscaled` that runs as your user, without root, next to the machine's.

```sh
git clone <this repo> ~/pasta && cd ~/pasta
scripts/install.sh
```

The script installs two systemd user services and prints the two `tailscale` commands that log the new node in
as `pasta` and publish the port over HTTPS. HTTPS matters: browsers only let a page read and write the
clipboard on a secure address. It needs HTTPS certificates turned on for the tailnet (DNS, in the admin console).

Typing just `pasta/` in a browser works too: the node also answers plain HTTP under its short name, and the app
sends that on to the full HTTPS address (`PASTA_URL`, which the script fills in once the node is logged in).

To update: `git pull && scripts/install.sh`. When pasta runs under its own user on the machine you develop on,
`scripts/deploy.sh` sends a commit across and restarts it; its one-time setup is in `.claude/skills/deploy/SKILL.md`.

If you would rather not add a node, publish it under the machine's own name instead:
`tailscale serve --bg --https=8443 7278`, at `https://<machine>.<tailnet>.ts.net:8443`.

## What to know

- **Anyone on the tailnet can read and change everything**, including devices shared into it. Narrow that with
  a Tailscale access rule on the `pasta` node if you need to. Requests that come through Tailscale Funnel (the
  public internet) are refused.
- **Archive keeps, Delete removes.** A password you pasted stays in the archive until you delete it.
- Pasted HTML is never run: raw files are served sandboxed, Markdown is sanitised, and other sites open in the
  same browser cannot write here.
- Back up `PASTA_DATA` if the archive matters to you.
