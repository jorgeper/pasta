# Changelog

What changed for the people who use pasta, newest first.

## Unreleased

### Added

- On Windows, sign in once more after this update. Your browser then stays signed in across restarts and updates for up to 90 days since its last use. Use `pasta web sessions` and `pasta web revoke <id>` to sign out a device.

- On Windows, use Pasta over your private tailnet from another device or connect Daemon to a pot over HTTPS. A separate administrator link tied to your Tailscale login lets you approve apps.
- In Connected apps, use Edit to correct a callback or change the pots and permissions a client can request. After a change, reconnect the app.
- In a chat that supports MCP Apps, browse and search pastes or edit a draft before approving it. You can give a connected app access to your own Mine pot or Everyone, one pot at a time.

### Changed

- Look for Pasta’s tilted clipboard and tomato on gold in browser tabs, on your home screen and beside the pot name.

### Removed

- Pasta no longer installs on Linux. The install and deploy scripts for a Linux server are gone, and the `pasta` command now runs on Windows only. A Linux installation keeps working on the version it has.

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
