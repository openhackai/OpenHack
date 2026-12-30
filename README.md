# OpenHack

<p align="center">
 <a href="https://www.star-history.com/openhackai/openhack">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /></picture>
 </a>
</p>

OpenHack is a local AI security scanner. Connect your AI provider, pick a project or a target, and review findings in a browser dashboard or your terminal.

![OpenHack v2 demo showing onboarding, scanning, and reviewing findings](docs/assets/openhack-v2-demo.gif)

- **Source scans** map your codebase, review it in focused passes, challenge each candidate finding, and judge the evidence. Confirmed findings come with a proof of concept to run yourself.
- **[Pentests](#pentests)** test a running web app you are authorized to test from a Docker sandbox, reproduce each finding with a separate agent, and write and run a proof of concept. See the [benchmarks](https://openhack.com/benchmarks).

No account is needed. Scans, findings and settings stay on your machine; your AI provider receives the source excerpts or requests each review needs.

[Install](#install) · [Quick start](#quick-start) · [Providers](#providers) · [Dashboard](#dashboard) · [Pentests](#pentests) · [CLI](#terminal-commands) · [Data](#data-and-source-handling) · [Updates](#updating) · [Telemetry](#telemetry) · [Development](#development) · [License](#license)

## Install

On macOS, Linux or [WSL 2](#windows-wsl-2):

```sh
curl -fsSL https://install.openhack.com | sh
```

This verifies the release's SHA-256 checksum and installs `openhack` in `~/.local/bin` (license notices go in `openhack-licenses` beside it). It needs no sudo and does not edit your shell profile. If `openhack` is not found, run `export PATH="$HOME/.local/bin:$PATH"`.

The installer currently selects [v2.1.1](https://github.com/openhackai/OpenHack/releases/tag/v2.1.1). To choose a version or directory:

```sh
curl -fsSL https://install.openhack.com | sh -s -- --version 2.1.1 --install-dir "$HOME/.local/bin"
```

**Requirements:** an AI provider, and Docker for pentests only. Bun, Node.js and Python are not needed. Linux builds need glibc; Alpine/musl is not supported.

<details>
<summary><b>Manual download</b></summary>

Download the archive for your system from [GitHub Releases](https://github.com/openhackai/OpenHack/releases), extract it, and run `openhack`. Each has a separate SHA-256 checksum file.

| System | Archive suffix |
| --- | --- |
| macOS, Apple Silicon | `darwin-arm64.tar.gz` |
| macOS, Intel | `darwin-x64.tar.gz` |
| Linux, ARM64 | `linux-arm64.tar.gz` |
| Linux, x64 | `linux-x64.tar.gz` |

macOS builds are Developer ID signed and Apple notarized. Native Windows downloads are deferred until publisher signing is ready. Releases before v2 use the previous harness and cannot be installed by the script.

</details>

### Windows (WSL 2)

Install and run OpenHack inside your WSL 2 distribution, not from PowerShell.

- **Projects:** use Linux paths, such as `/home/you/project` or `/mnt/c/Users/you/project`. Type the path if no folder chooser opens.
- **Dashboard:** if no browser opens, run `openhack --no-open` and visit **http://127.0.0.1:6969** in Windows. This needs WSL's localhost forwarding; without it, use a browser inside WSL.
- **Pentests:** start Docker yourself and make it available to the distribution, for example through Docker Desktop's WSL integration. `docker version` in WSL must show a **Server** version.

## Quick start

```sh
openhack
```

The dashboard opens at **http://127.0.0.1:6969** and walks you through connecting a provider, choosing a model, choosing a project, and starting a scan.

It keeps running after you close the browser; run `openhack` to reopen it or `openhack dashboard stop` to stop it. Use `--no-open` to skip the browser and `--port 6970` to change the port.

To scan from the terminal instead, run `openhack scan` in your project.

## Providers

Connect a provider in **Settings**, or use an environment variable or CLI login:

| Provider | Connect with | Scan flag | Code scans | Pentests | Billing |
| --- | --- | --- | :-: | :-: | --- |
| OpenAI | `OPENAI_API_KEY` | `--openai` | ✅ | ✅ | API account |
| Anthropic | `ANTHROPIC_API_KEY` | `--anthropic` | ✅ | ✅ | API account |
| Morph | `MORPH_API_KEY` | `--provider morph` | ✅ | ✅ | Morph account |
| OpenRouter | API key in Settings | | ✅ | ✅ | OpenRouter account |
| OrcaRouter | API key in Settings | | ✅ | ✅ | OrcaRouter account |
| Google Gemini | API key in Settings | | ✅ | ✅ | Google account |
| Perplexity Orchestrator | API key in Settings | | ✅ | ✅ | Perplexity account |
| Cerebras | API key in Settings | | ✅ | ✅ | Cerebras account |
| OpenCode | API key in Settings | | ✅ | ✅ | OpenCode Go plan limits |
| Silk Compute, Together AI, Fireworks AI, Groq, DeepSeek, Mistral AI, xAI, AI/ML API | API key in Settings | | ✅ | ✅ | That service's account |
| Custom OpenAI-compatible endpoint | Settings · Provider | | ✅ | ✅ | Wherever the endpoint bills |
| Codex subscription | `codex login` | `--codex` | ✅ | ❌ | ChatGPT plan or API, depending on the login |
| Claude Code subscription | `claude auth login` | `--claude-code` | ✅ | ❌ | Claude plan limits |

**Choosing a model:**

```sh
openhack config set provider codex
openhack config set model gpt-6-sol
openhack config set reasoning high
```

Changing the provider selects its default model. Resumed scans keep their original provider, model and configuration.

**Custom endpoints** cover gateways such as LiteLLM and local servers such as vLLM, Ollama or LM Studio. Enter the base URL (usually ending in `/v1`), the API (Chat Completions for most, Responses for OpenAI and Azure OpenAI), and a bearer key, a key in another header, or no key. The model must support tool calling; type its ID if the endpoint cannot list models.

**Perplexity Orchestrator** uses the Orchestrator API's Chat Completions endpoint and model catalog. **Google Gemini** uses Google's OpenAI-compatible Chat Completions endpoint.

**OpenCode** uses its [Go inference gateway](https://opencode.ai/docs/console/gateways/) with a personal or workspace API key that has Go access, and counts toward that plan's usage limits. It lists the [Go models](https://opencode.ai/docs/console/api/models/) that support tools. Source excerpts go to the gateway and the model it serves.

<sub>Icon sources: Gemini from [About Gemini](https://gemini.google.com/about/) via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Google_Gemini_icon_2025.svg); OpenCode from its [official favicon](https://opencode.ai/favicon.svg).</sub>

**Subscriptions** need a current version of the official Codex or Claude Code CLI. OpenHack runs it in an isolated temporary directory with its execution tools disabled, and never copies its login tokens. Scans can be slower because each tool round starts the CLI again.

## Dashboard

- **Assistant:** ask about projects and findings, start or resume scans, triage, and set up pentests. Pentest actions need your approval, and API keys never pass through the chat.
- **Dashboard:** open findings, severity counts and recent scans.
- **Projects:** every folder you have scanned. Each has an overview, its own scans, and settings with a project context that is added to every new scan of it.
- **Scans:** live activity, agent tasks, coverage, estimated cost, and stop/resume.
- **Findings:** code and pentest findings with evidence, proof of concept, remediation guidance, notes and status. Filter to **Validated**, or use **Copy for agent** to hand one to a coding agent.
- **Pentests:** engagements, live runs, and a graph of routes and findings.
- **Settings:** credentials, model, reasoning, workers, spend limit, tool rounds, system instructions, pentest defaults and updates.
- **OpenHack Pro:** about the enterprise product's business-impact assessment, triage, automatic fixes and Slack integration, which are not part of the local scanner.

**Cost:** scans stop at a spend limit ($50 by default) when the model's price is known. Cost shows as unknown for subscriptions and unpriced models.

**Partial scans** have usable findings but unfinished work; resume to retry it. A partial scan does not mean the codebase is clean.

## Pentests

A pentest maps and attacks a running web app from the outside, validates each finding independently, and writes and runs a proof of concept. Start and follow pentests in the dashboard.

> [!IMPORTANT]
> Only test systems you are authorized to test. Each engagement records who authorized it, and the dashboard asks again when the target or scope changes.

- **Model:** any provider marked for pentests in [Providers](#providers). Your default is used when it can run them, otherwise the first connected one that can.
- **Docker:** Docker Desktop, OrbStack or Colima. OpenHack starts an installed one if it is stopped, but does not install [Docker](https://docs.docker.com/get-started/get-docker/) for you. The three images it needs are downloaded before the first pentest, or built locally for an unpublished build.
- **Reachable targets:** a target that does not accept a connection is marked Unreachable where you add it and when you launch. The pentest can still start. Localhost is not checked.
- **Scope:** the sandbox's only exit is a proxy that allows the hosts in scope.
- **Traffic marker:** every request carries `X-OpenHack-Engagement: <pentest ID>`, so a target's owner can recognise and block it. In the browser, this header makes cross-origin requests trigger a preflight.
- **Limits:** a run stops at its time or spend limit, whichever comes first. Models without a known price use only the time limit. Morph and Silk Compute publish prices; OpenAI's are in `src/harnesses/pentest/engine/prices.json`.
- **Test-account passwords** are never returned by the dashboard API, and leave the host's disk once handed to the engine's container.

<details>
<summary><b>Email verification (optional OpenHack sign-in, off by default)</b></summary>

Some apps email a code or link before a new account can sign in. With an OpenHack account, each run gets a few receive-only addresses at `inbox.openhack.com` to register with. Without one, pentests skip those flows.

The hosted mailbox is still being set up. To turn the feature on, start OpenHack with `OPENHACK_ACCOUNT=1`, then choose **Settings → OpenHack account → Sign in with OpenHack**. Sign out in the same place.

OpenHack receives only the request for addresses (how many, and a label made from the target's host name), the checks for new mail, and the mail itself, which is deleted after seven days. Source code, findings, reports and model keys stay on your machine. The sign-in is stored in `account.json`, readable only by you.

</details>

## Terminal commands

```sh
openhack scan [PATH]                 # Scan a project (default: current directory)
openhack scan . --workers 4 --steps 20
openhack scan . --context 'Multi-tenant API; verify tenant isolation.'
openhack scan . --json --fail-on high

openhack scans                       # This project's history; --all for every project
openhack show SCAN_ID
openhack resume SCAN_ID --steps 30

openhack findings --severity high --state open
openhack status SCAN_ID:FINDING_ID resolved
openhack note SCAN_ID:FINDING_ID 'Reviewed the authorization boundary.'

openhack providers                   # Which providers are ready
openhack config                      # Show settings
openhack docker status               # Whether Docker is ready for pentests
openhack dashboard status            # Or: dashboard stop
openhack version
openhack COMMAND --help              # Full reference
```

- **Output:** progress goes to stderr; `--json` writes the report to stdout.
- **Exit codes:** `0` complete, `1` failed, partial or invalid input, `2` an open validated finding meets `--fail-on`, `130` cancelled.
- **Resuming:** Ctrl+C, **Stop**, and `openhack dashboard stop` save a checkpoint. Resume needs unchanged source; if it changed, start a new scan.

Environment variables:

| Variable | Effect |
| --- | --- |
| `OPENHACK_HOME` | Workspace directory instead of `~/.openhack` (same as `--home`) |
| `OPENHACK_APP_URL` | OpenHack app used for the optional account sign-in; must be `https`, or `http` on localhost |
| `OPENHACK_ACCOUNT=1` | Enables the optional OpenHack account and mailbox |
| `OPENHACK_NO_UPDATE_CHECK=1` | Skips the automatic release check |
| `OPENHACK_TELEMETRY=0`, `DO_NOT_TRACK=1` | Turns off the install and update event |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `MORPH_API_KEY` | Provider keys; these take precedence over saved ones |

Flags such as `--all`, `--json`, `--fail-on`, `--workers` and the provider shortcuts are listed by `openhack help` and `openhack help COMMAND`.

## Data and source handling

- **Your code is read, never executed or modified.** A source finding is an AI review, not proof of a runtime exploit, and OpenHack does not run its proof of concept. Run it only against systems you are authorized to test, or use a [pentest](#pentests) to prove findings against a running app.
- **Scanning is not offline.** Source excerpts and paths go to your AI provider, whose usage and retention policies apply. OpenAI API requests use `store: false`.
- **Exclusions:** scans honor `.gitignore` and `.openhackignore`, and skip symlinks and common credential, dependency and build paths. Add sensitive paths to `.openhackignore` first.
- **API keys** are saved as plaintext in `credentials.json`, with owner-only permissions where supported. They are never returned by the dashboard API or included in reports. Environment keys take precedence.
- **Storage:** the dashboard listens on loopback only. Data lives in `~/.openhack`; change it with `OPENHACK_HOME` or `--home DIRECTORY`. Triage carries forward across scans of a project.

<details>
<summary><b>Workspace layout</b></summary>

```text
settings.json
credentials.json
account.json              # the optional OpenHack sign-in
telemetry.json            # the random ID for the install and update event
updates.json              # when OpenHack last checked for a release
chats/                    # conversations with the assistant
dashboard-<port>.json
dashboard-<port>.log
projects/<project-hash>/
  project.json
  scans/<scan-id>.json
  triage.json
pentests/<engagement-id>/
  engagement.json
  triage.json
  runs/<run-id>.json
  runs/<run-id>/          # report, events, transcript and proxy log
pentest/                  # the engine, extracted by standalone executables
```

</details>

## Updating

```sh
openhack update          # Install the newest release
openhack update check    # Only check for one
```

You can also update from the dashboard. Updates are verified by SHA-256 and OpenHack's signature, keep your scan data, and restart a running dashboard. They are refused while a scan or pentest is running.

OpenHack checks GitHub a few times a day and sends nothing about you or your work. Turn this off in Settings, with `openhack config set updateCheck off`, or with `OPENHACK_NO_UPDATE_CHECK=1`.

Version 2.0.0 has no updater, so run the installer again. Update a source checkout with git.

## Telemetry

OpenHack sends one anonymous event on install and one per update, and nothing else. It contains the OpenHack version (and the one it replaced), the operating system and processor type, and a random install ID. It never includes your projects, code, targets, findings, providers, models or usage.

Events go to OpenHack's own server (`telemetry.openhack.com`), which stores the event and its arrival time, but no IP address or location. Nothing is sent from CI or source checkouts.

Turn it off in Settings → Workspace, with `openhack config set telemetry off`, or with `OPENHACK_TELEMETRY=0` or `DO_NOT_TRACK=1`. Set `OPENHACK_TELEMETRY_DEBUG=1` to print each event as it is sent.

## Development

Install the Bun version pinned in `.bun-version`, then:

```sh
git clone https://github.com/openhackai/OpenHack.git
cd OpenHack
bun install --frozen-lockfile
bun run dev
```

The UI runs at **http://localhost:5173** with its API on port 6969; set `OPENHACK_DEV_API_PORT=6970` if that port is taken. Development shares your `~/.openhack` workspace unless you set `OPENHACK_HOME`. To replay onboarding, open `http://localhost:5173/?demo=onboarding#/`; finishing it starts a real scan.

Tests never call paid model APIs:

```sh
bun run check          # Types, tests, production build (needs Python 3 on macOS/Linux)
bun run test:package   # Extracted package and dashboard lifecycle
bun audit

# Pentest engine
cd src/harnesses/pentest/engine
python3 -m venv .venv && .venv/bin/pip install -e ".[test]"
PYTHONPATH=src .venv/bin/python -m pytest
```

<details>
<summary><b>Building and signing standalone executables</b></summary>

```sh
bun run build:standalone             # dist/openhack for this machine
bun run test:standalone

bun run build:all                    # Every target
bun run package:standalone --all

bun run build:standalone --target=bun-linux-x64
bun run package:standalone bun-linux-x64
```

Executables go to `dist/standalone/<platform>/`, archives and checksums to `dist/releases/`. CI builds and smoke-tests all six targets on their own operating system and architecture, and uploads unsigned artifacts.

**Release signing:** `bun run sign:release` signs each archive with the key named by `OPENHACK_RELEASE_KEY_FILE`. The updater installs only signed releases.

**macOS signing in CI:** run the **Signed macOS builds** workflow manually from `main`. It signs, notarizes, tests and packages, but never publishes. It uses these Actions secrets, and removes its temporary keychain afterwards:

- `MACOS_CERTIFICATE_P12` (base64 PKCS#12, including the intermediate certificate), `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY`
- `APPLE_NOTARY_KEY_P8`, `APPLE_NOTARY_KEY_ID`, `APPLE_NOTARY_ISSUER`

**macOS signing locally:** set `OPENHACK_SIGNING_IDENTITY`, `OPENHACK_SIGNING_KEYCHAIN`, `OPENHACK_NOTARY_KEY_FILE`, `OPENHACK_NOTARY_KEY_ID` and `OPENHACK_NOTARY_ISSUER`, then:

```sh
bash scripts/macos/sign-and-notarize.sh dist/standalone/darwin-arm64/openhack
```

Notarization tickets cannot be stapled to bare executables, so never modify or re-sign an accepted binary before packaging it. Never commit credentials.

</details>

## License

Copyright (c) 2026 OpenHack. Licensed under the **GNU Affero General Public License, version 3 only (AGPL-3.0-only)**, without warranty. See [LICENSE](LICENSE) for the full terms, including source-sharing obligations for distribution and network use.

The v2.0.0 release and earlier MIT-licensed revisions keep their MIT terms. For a release's corresponding source, use its Git tag in [this repository](https://github.com/openhackai/OpenHack). Third-party components keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
