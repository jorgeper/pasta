# Changelog

What changed for the people who use pasta, newest first.

## Unreleased

## 0.11.0 - 2026-12-28

### Added

- A connected app can be removed in Administration. It is signed out for everyone, and has to be connected again to come back. Before, it could only be revoked for one person at a time.

### Changed

- Administration is arranged anew: its first page is a short list in three groups, and each person, role, pot, connected app and method has a page of its own. What was Audit is now Activity, Interfaces is Methods, and Diagnostics and Data are in About. Old links still work.
- The first role somebody other than you gets on Mine or Everyone is given on the command line for now: the new page refuses it. Changing or removing such a role works on the page.

### Fixed

- On Windows, Pasta goes on running when you close the terminal it was started from. An installed Pasta has this once it has been started again by this version.

## 0.10.0 - 2026-12-23

### Added

- `pasta mcp` also finds its access token in `~/.pasta/.env` (`PASTA_MCP_TOKEN=…`), so an agent's own configuration need not hold it. A variable of that name still comes first.
- `pasta status` says the address programs on this computer send their calls to, as `Core`.

### Changed

- The sign-in page, Administration, the page that approves a connected app and what the commands say call the app Pasta, where they said `pasta`.
- When Pasta is not running or not installed, a command tells you to run `pasta start` or `pasta install`. Before, it named `pasta serve` and `pasta setup`.
- In `api.json`, `admin.inspect` and `admin.change` are the administrator's alone. They refused everyone else before too, but were listed as open to every member.
- The installed Pasta no longer reads a `.env` in the folder you type a command in, or beside its code. The one it reads is `~/.pasta/.env`, where the saywhat token already goes.

### Fixed

- A phone no longer locks in the middle of dictating and cuts it off. The screen stays on until dictation stops.
- In Settings, About, a long build name wraps beside "Build" and is no longer cut off.
- A yes-or-no flag typed with a value takes only `true` or `false`. Before, any word but `false` counted as yes, so `pasta pot delete recipes --toss=no` tossed what was in the pot.
- With a mistake in `~/.pasta/config.toml`, Pasta no longer starts on default settings, on its usual ports and under the wrong administrator. Every command says what is wrong in the file and does nothing; `pasta help`, `version`, `setup`, `stop` and `startup` still work.
- When `pasta install` or `pasta rollback` fails partway, what it did is taken back, and Pasta is started again if it was running.
- On Windows, `pasta install` and `pasta rollback` typed in a folder they have to move tell you to run them from another folder. Before, they stopped Pasta and left it stopped.

## 0.9.0 - 2026-12-22

### Removed

- The `guest` role is gone from Pasta's API. It stood for a person with no login, and since 0.7.0 nobody could be one: a browser is signed in or is shown how to sign in. Something written against `api.json` that named the role must stop naming it; nothing changes for a person using Pasta.

## 0.8.1 - 2026-12-22

### Fixed

- You are one person to Pasta however you reach it. After switching between this computer only, your tailnet and a Dev Tunnel, Mine, your pots and Administration are still yours. Before, each way in could know you by a different name, and your things looked gone.

## 0.8.0 - 2026-12-22

### Changed

- A browser that is not signed in is shown how to sign in at whatever page it opened, and is taken back to that page once it is signed in. Before, every page but the first led to the front page, and you had to find your way back. On a tailnet, a device Tailscale names no one for is told so at any page.

## 0.7.0 - 2026-12-22

### Added

- Install Pasta with `bun src/main.ts install`. It runs from a copy in `~/.pasta`, starts again when you sign in to Windows, and `pasta install main`, `pasta install release` and `pasta rollback` change which build runs. Installing saves your data first when a build changes how it is stored.
- `pasta network tailscale` puts the page on your tailnet under a name of its own, with nothing to set up by hand. `pasta network local` and `pasta network dev-tunnel` are the other two ways to reach it.
- Settings opens over the page, with Appearance, About (the versions and the build that is running), Administration for the administrator, and Sign out.
- Connect Daemon to a pot over HTTPS on your tailnet.
- Keep Pasta's own settings in `~/.pasta/config.toml` under `[pasta]`: what shared links start with, the largest upload, and where saywhat is.
- In Connected apps, use Edit to correct a callback or change the pots and permissions a client can request. After a change, reconnect the app.
- In a chat that supports MCP Apps, browse and search pastes or edit a draft before approving it. You can give a connected app access to your own Mine pot or Everyone, one pot at a time.

### Changed

- Pasta is now installed, reached and signed in to the way every Space Monkey app is. Coming from an earlier Pasta: stop it, remove its Startup shortcuts and its `bin` folder from your Path, then run `bun src/main.ts install` in a clone and `pasta network tailscale`. What you pasted is kept where it was. On the tailnet it is filed under your Windows account name and you are now known by your Tailscale login, so Mine looks empty and your pots are not yours until it is filed under the new name; no command of Pasta's does that.
- On your tailnet you are signed in by Tailscale alone, with no link to open first, and each person has a Mine pot under their Tailscale login. On this computer alone, `pasta web link` signs a browser in, as before. A device with no user is no longer let in to the Everyone pot.
- Connected apps are approved at one address, the page's own. An app approved at the other address is connected again.
- Pasta looks like the other apps again: it is on Tofu 0.33.0.
- A shared link opens for people who are signed in, and no longer for anyone who can reach the page.
- Look for Pasta’s tilted clipboard and tomato on gold in browser tabs, on your home screen and beside the pot name.

### Removed

- The page is in English only. The Spanish version and the Language choice in Settings are gone.
- Pasta no longer installs on Linux. The install and deploy scripts for a Linux server are gone. A Linux installation keeps working on the version it has.
- `pasta doctor`, the updater (`scripts/update.ts`) and `pasta web link tailnet` are gone: `pasta install`, `pasta status` and `pasta network` take their place.
- The theme choice and the versions in Pasta's own settings page, and the `versions` command and tool: the kit's settings and `pasta about` say the same.
- `PASTA_DATA`, `PASTA_LINK`, `PASTA_MAX_MB`, `PASTA_SAYWHAT_URL`, `PASTA_SAYWHAT_TOKEN`, `PASTA_URL` and `PASTA_ADMIN` are no longer read from the environment, and `PASTA_PORT` no longer names the page's port. What you pasted is in `~/.pasta/state/data`, Pasta's settings and the ports are in `config.toml`, the saywhat token is in `.env`, and `pasta network` sets the address and the administrator.

## 0.7.0-rc.3 - 2026-12-19

### Fixed

- When a connection fails, Pasta explains how to check the app’s registration or restart an expired approval.

### Added

- Unavailable actions are greyed out. Hover or tap for the reason, and see a message when you drop or paste something your role does not allow.
- In Windows Administration you can create a pot for yourself, choose Viewer or Text author, and manage that access in People.
- On Windows you can start Pasta in the background, sign in from PowerShell, try a branch and restore the previous version with its data.
- Administrators can create pots, grant roles and register connected apps in Settings. Members can approve text access to one pot and an administrator can revoke it immediately. Access and duplicate protection survive a service restart.

## 0.7.0-rc.2 - 2026-12-07

### Changed

- While you dictate, a soft red blob wobbles behind the microphone as it hears you, in place of the small dot.

## 0.7.0-rc.1 - 2026-12-07

### Added

- Dictation: a microphone beside the paste box types what you say into it as you speak, in English or Spanish,
  and nothing is sent until you send it. It needs saywhat, a speech-to-text service on your own GPU machine;
  the README says how to set it up.

## 0.6.0 - 2026-12-06

### Added

- The page speaks Spanish too, where pots are cacerolas. It follows the browser's language until you pick
  English or Español in Settings, and that browser keeps the choice.

## 0.5.0 - 2026-12-06

### Added

- Pots for a few people, such as you and a friend, that nobody else can see. The owner makes one with `pasta pot
  make`, gives it a title like “Ana & Me”, and says who is in it. The people in it find it in the top bar's list
  of pots beside Mine and Everyone, and can move things in and out of it.

### Changed

- The page calls your scratchpad and the shared one pots now: Mine and Everyone. The first tab is Pot, beside
  the Pantry.
