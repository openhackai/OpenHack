# OpenHack v2 guidance

## Scope

This repository contains the local Bun/TypeScript CLI, its React/Vite dashboard, and two harnesses. The dashboard binds to loopback and stores scans, pentests, findings, settings, and credentials under the user's `.openhack` directory.

## Layout

- `src/harnesses/code-scanning/`: the source-scanning harness (TypeScript). Keep source scanning here. It reads code and never runs it: the proof of concept it writes for a confirmed finding is text for the user to run themselves; nothing may claim it was run.
- `src/harnesses/pentest/`: the pentest harness. `engine/` is the Python engine (its own `pyproject.toml`, tests, and Dockerfiles). The engine runs in its own container (`docker/runner.Dockerfile`), so users need Docker but no Python; the TypeScript files beside it find Docker, pull or build the images (`images.ts`), run the engine (`runner.ts`), and store engagements, runs, and triage (`pentests.ts`).
- `src/core/`: app services shared by both harnesses (workspace, chats, credentials, file storage).
- `src/providers/`, `src/server/`, `src/cli/`, `src/shared/`: model providers, the loopback API, the CLI, and contracts shared with `web/`.
- `tests/` mirrors `src/`; the Python engine's tests live in `src/harnesses/pentest/engine/tests/`.

Do not add account requirements, deployment secrets, other scanning engines, or automatic remediation. Pentests run only against targets the user confirms they are authorized to test; keep that confirmation required.

## OpenHack account and hosted services

OpenHack must stay fully usable with no account: scanning, pentesting, findings and the dashboard never need a sign-in. The one exception to "everything is local" is the optional OpenHack account (`src/core/account.ts`, Settings → OpenHack account), which unlocks services OpenHack hosts for the local app. Today that is one service, the mailbox. The account is off unless `OPENHACK_ACCOUNT=1` (`accountEnabled()` in `src/core/workspace.ts`): with it off, the account routes answer 404 and the dashboard hides the sign-in and the mailbox note, until the app's mailbox routes are live.

- **Sign-in** is the OpenHack app's device-code flow (`POST /api/cli/auth`, then `/api/cli/auth/poll`). The person clicks Sign in with OpenHack, approves the code in their browser, and the token for the organization they chose is saved owner-only in `account.json` under the data folder. `OPENHACK_APP_URL` points a development build at another app; it must be https, or http on localhost.
- **The account token goes to the OpenHack app and nowhere else.** Never return it from the dashboard API, and never put it in a report, a log, a model prompt, an engagement file or a container. A sign-in belongs to the app that issued it: under another `OPENHACK_APP_URL` the install is signed out.
- **Mailbox.** When signed in, a pentest run asks the app for receive-only inbox addresses (`POST /api/mailbox/addresses`) and gets back the addresses and a read token that reads mail to those addresses only. Only that read token reaches the engine (`mailbox` in the engagement file). The engine's `mailbox.py` polls for mail and copies it into the sandbox at `/work/engagement/mailbox/inbox.json`; the sandbox has no route to the mailbox and never sees a token. A run that cannot get addresses says why and carries on without them.
- **What leaves the machine:** the sign-in exchange, the request for addresses (a count and a label made from the target's host), and the polling for mail. Mail to those addresses is received and kept by OpenHack. Source code, targets beyond that label, findings, reports and model keys are never sent to OpenHack.
- Mail is written by the target or by a stranger. The tester is told to treat it as data, and the dashboard's activity names the sender and recipient, not the content.
- Adding another hosted service needs the same shape: optional, behind this sign-in, a failure never blocks local work, and what it sends is documented here and in the README. Do not add telemetry beyond the install and update event below.
- **Updates** (`src/core/updates.ts`). OpenHack asks GitHub for the latest release, and on request downloads it, checks its published SHA-256 and its signature, confirms it runs, and renames it over the installed executable; the dashboard then restarts on it. Every release archive is signed (`bun run sign:release`, an Ed25519 key whose public half is `RELEASE_KEYS`): the updater refuses a release without a valid `.sig`, so sign before publishing. The private key never belongs in this repository; to rotate, ship the new public key one release before signing with it. Nothing new starts in the dashboard while an update installs. Only a release executable replaces itself. It is refused while a scan or pentest runs. The check can be turned off (`updateCheck`, `OPENHACK_NO_UPDATE_CHECK=1`).
- **Install and update event** (`src/core/telemetry.ts`). The only telemetry: one event on install and one per update, carrying the version, the previous version, the operating system, the processor type and a random per-install ID. Never add another event or another property, and never send paths, targets, providers, models, findings or usage. It is opt-in: off unless `telemetry` is true or `OPENHACK_TELEMETRY=1`, and always off with `OPENHACK_TELEMETRY=0`, `DO_NOT_TRACK`, in CI and in source checkouts; a failure never blocks anything. It goes to OpenHack's own collector, which stores the event and its arrival time and no address; the collector and its dashboard are private and are not part of this repository, and no credential for either belongs here.
- Tests use a fake app (`tests/account.test.ts`) and a fake mailbox (`engine/tests/test_mailbox.py`); automated tests must not call the OpenHack app, GitHub or the analytics host.

## Pentest safeguards

These exist so a pentest is only run with permission and so a target's owner can recognise and block it. Do not remove, weaken, bypass or make optional any of them, and do not add a setting, flag, environment variable or code path that turns one off. A change that touches one must keep it at least as strict. If a task seems to need one relaxed, stop and ask the maintainers.

- **Authorization confirmation.** An engagement cannot be saved or run without `authorization.confirmed: true` (`src/shared/pentest.ts`), and the engine refuses to start without it and a named authorizer (`engine/src/ph4/engagement.py`).
- **Consent screens.** The dashboard states the conditions in red where consent is given and asks again when the target or scope changes (`NewPentest.tsx`, `PentestForm.tsx`). Every way of starting or resuming a run from the dashboard goes through the second ask, `PentestConsentDialog` (`web/src/pages/pentests/PentestConsent.tsx`): its box starts unticked each time and the run starts only from it. A new way to start or resume a run must go through it too. The Assistant's pentest actions stay behind their approval cards (`confirmedTools` in `src/core/chat-tools.ts`).
- **Traffic marker.** Every request a pentest sends carries `X-OpenHack-Engagement: <engagement id>` (`engine/src/ph4/marker.py`). The egress proxy sets it on plain HTTP and replaces any value the tester set (`engine/docker/egress_proxy.py`); the sandbox's curl, Python, ffuf and browser send it inside HTTPS. Keep the header name, keep it on every client the sandbox has, and give any tool added to the sandbox image the same marking.
- **Scope and pacing.** The sandbox's only exit is the proxy, which refuses hosts outside the engagement's scope, refuses internal addresses a name later resolves to, and paces requests. Bare wildcard scopes are rejected.
- **Non-destructive default.** `rules.destructive` is false unless the owner sets it, and the shell guard (`guardrails.refuse_damage`) applies to every caller.
- **The record.** Who confirmed authorization, the scope and the engagement id are stored with every run.

Tests cover each of these (`engine/tests/test_marker.py`, `test_guardrails.py`, the engagement and proxy tests). Do not delete or loosen those tests to make a change pass.

## CLI and UI contract

- `openhack` opens the local dashboard, starting it in the background when needed.
- `openhack scan` scans the current directory. Explicit commands and provider shortcuts are supported; maintain command-specific help.
- Use the shared Base UI controls and existing app styles. Use the existing app/Nucleo icons; do not add another icon library.
- Preserve explicit user models and saved scan configuration when resuming.

## Validation

Use Bun. Run `bun install --frozen-lockfile`, `bun run check`, `bun run coverage` and `bun run test:package` before shipping; when changing the dashboard, also run `bun run e2e:dashboard` (Python Playwright). For the pentest engine, also run `PYTHONPATH=src python -m pytest` in `src/harnesses/pentest/engine` (Python 3.11+, `pip install -e ".[test]"`). Automated tests must not call paid model APIs or start containers. Keep credentials, local scan data, build outputs, and `node_modules` out of commits. Never log credential values or raw provider errors that may contain source or secrets.
