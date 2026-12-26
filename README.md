# OpenHack

<p align="center">
 <a href="https://www.star-history.com/openhackai/openhack">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /></picture>
 </a>
</p>

OpenHack is a local AI security scanner. It reviews source code, and it pentests running web apps you are authorized to test. Pick a project or a target, connect your AI provider, and review findings in a browser dashboard or your terminal.

![OpenHack v2 demo showing onboarding, scanning, and reviewing findings](docs/assets/openhack-v2-demo.gif)

OpenHack does two things:

- **Source scans** map your codebase, assign focused source reviews, challenge each candidate finding, and judge the evidence. A confirmed finding comes with a proof of concept to run yourself.
- **Pentests** test a running web app from the outside in a Docker sandbox, have each finding reproduced by a separate agent, and write and run a proof of concept. See [Pentests](#pentests) and the [benchmarks](https://openhack.com/benchmarks).

Scan history, findings, notes, and configuration stay in your local workspace. No account is needed. The selected AI provider processes the source excerpts or requests needed for each review.

## Install

On macOS or Linux:

```sh
curl -fsSL https://install.openhack.com | sh
```

The installer currently selects **v2.1.1**. It detects your OS and processor, downloads the matching GitHub release archive, verifies its SHA-256 checksum, and installs `openhack` in `~/.local/bin`. License notices are preserved in `~/.local/bin/openhack-licenses`. It needs no sudo, does not modify shell profiles, and does not start the app automatically. If needed, add the directory to your current terminal's PATH:

```sh
export PATH="$HOME/.local/bin:$PATH"
openhack
```

To select a version or installation directory:

```sh
curl -fsSL https://install.openhack.com | sh -s -- --version 2.1.1 --install-dir "$HOME/.local/bin"
```

**Release status:** [v2.1.1 is available](https://github.com/openhackai/OpenHack/releases/tag/v2.1.1) for macOS and Linux. Both macOS builds are Developer ID signed and Apple notarized. Windows downloads are deferred until publisher signing is ready. Earlier releases use the previous harness and are not installed by this script.

To install manually, use the standalone downloads on [GitHub Releases](https://github.com/openhackai/OpenHack/releases). Choose the archive matching your operating system and processor:

| Operating system | Processor | Archive suffix |
| --- | --- | --- |
| macOS | Apple Silicon | `darwin-arm64.tar.gz` |
| macOS | Intel | `darwin-x64.tar.gz` |
| Linux | ARM64 | `linux-arm64.tar.gz` |
| Linux | x64 | `linux-x64.tar.gz` |

The standalone executable includes the Bun runtime, dashboard assets and the pentest engine. It requires no separate Bun, Node.js, Python, or package installation; pentests also need Docker (see [Pentests](#pentests)). Linux archives target glibc systems; Alpine/musl is not supported by these builds.

Extract the archive, then run `openhack`. You can place the executable in a directory on your `PATH` to run it from any terminal. Archives also include licenses and a build manifest; a separate SHA-256 checksum file accompanies each download.

An AI provider is required to scan. API-key mode needs no additional provider software. To use a Codex or Claude Code subscription, install and sign in to that provider's official CLI.

## Start your first scan

```sh
openhack
```

OpenHack opens the dashboard at **http://127.0.0.1:6969**. The inline setup walks you through four steps:

1. **Connect a provider.** Use an existing Codex or Claude Code login, save an API key (OpenAI, Anthropic, Morph, Silk Compute, or a hosted service such as OpenRouter, Together AI, Fireworks AI, Groq, DeepSeek, Mistral AI, xAI, Cerebras, AI/ML API, Perplexity Orchestrator or Google Gemini), or add another OpenAI-compatible endpoint.
2. **Choose a model.** Pick one the provider lists, or type a model ID.
3. **Choose a project.** Browse with the native folder chooser or enter a directory path. On systems without a native chooser, use the built-in folder browser. You can skip this and scan later.
4. **Start the scan.** Review the settings and follow the scan's progress.

After setup, **Run scan** opens a page where you pick a project you scanned before or another folder, and the provider and model for that scan.

The dashboard runs in the background. Closing the browser leaves it running; running `openhack` again reopens it. Use `openhack --no-open` to start it without opening a browser, or `openhack --port 6970` to choose another port.

## Providers

| Provider | Authentication | Billing |
| --- | --- | --- |
| OpenAI API | OpenAI API key | Your API account |
| Anthropic API | Anthropic API key | Your API account |
| Morph | Morph API key | Your Morph account |
| Silk Compute | Silk Compute API key | Your Silk Compute account |
| Hosted OpenAI-compatible services | An API key for OpenRouter, Together AI, Fireworks AI, Groq, DeepSeek, Mistral AI, xAI, Cerebras, AI/ML API, Perplexity Orchestrator, Google Gemini or OpenCode | That service's account or plan |
| Custom endpoint | Any other OpenAI-compatible API (Chat Completions or Responses), with a bearer key, a key in another header, or no key | Wherever the endpoint bills |
| Codex | Official Codex CLI login | ChatGPT plan limits or API billing, depending on the login |
| Claude Code | Official Claude Code CLI login | Your Claude plan's usage limits |

Connect a provider in **Settings** or use environment variables for API access:

```sh
export OPENAI_API_KEY='your-api-key'
openhack scan /path/to/project --openai

export ANTHROPIC_API_KEY='your-api-key'
openhack scan /path/to/project --anthropic

export MORPH_API_KEY='your-api-key'
openhack scan /path/to/project --provider morph

export SILK_API_KEY='your-api-key'
openhack scan /path/to/project --provider silkcompute
```

A custom endpoint is set up in **Settings · Provider**: its name, base URL (usually ending in `/v1`), API (Chat Completions for most gateways and model servers, Responses for OpenAI and Azure OpenAI), and how it takes its key. It works with gateways such as OpenRouter or LiteLLM and with model servers on your machine such as vLLM, Ollama or LM Studio. When the endpoint cannot list its models, type the model ID in Settings; scans and the assistant refuse to use an endpoint that has no model and say so. Scans need a model that supports tool calling.

The Perplexity Orchestrator preset uses the Orchestrator API's Chat Completions endpoint and model catalog for source scans. It is not available in the pentest provider picker.

The Google Gemini preset uses Google's OpenAI-compatible Chat Completions endpoint for source scans. It is not available in the pentest provider picker. Its provider mark is Google's Gemini icon, sourced from the [About Gemini](https://gemini.google.com/about/) page via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Google_Gemini_icon_2025.svg).

The OpenCode preset uses the [Go inference gateway](https://opencode.ai/docs/console/gateways/) with a personal or workspace API key that has Go access. It lists [Go models](https://opencode.ai/docs/console/api/models/) that support tools and uses the plan's usage limits. Source excerpts are sent to OpenCode's gateway and the model it serves. OpenCode is not available in the pentest provider picker. Its mark is from [OpenCode's official favicon](https://opencode.ai/favicon.svg).

Source scans work with every provider above. Pentests need OpenAI, Morph, Silk Compute, or a supported OpenAI-compatible endpoint (hosted or custom); a Codex or Claude Code subscription cannot run a pentest yet.

For existing subscriptions:

```sh
codex login
openhack scan /path/to/project --codex

claude auth login
openhack scan /path/to/project --claude-code
```

OpenHack keeps control of the scanning workflow and source tools. Subscription adapters invoke the provider CLI in an isolated temporary directory with its native execution tools disabled. They reuse the CLI's authentication without copying its login tokens.

Use a current provider CLI that supports OpenHack's isolation flags. Model access and usage limits depend on your provider account. Subscription requests can be slower because each tool round invokes the CLI again.

Select a provider and model in Settings or from the terminal:

```sh
openhack providers
openhack config set provider codex
openhack config set model gpt-6-sol
openhack config set reasoning high
```

Switching the saved provider chooses its default model. A model supplied for an individual scan applies only to that scan. Resumed scans retain their original provider, model, and configuration.

## Dashboard

- **OpenHack Assistant:** the home page. Ask about your projects and findings in plain language, or tell it to start a scan, resume one, triage a finding, or set up a pentest. Creating, editing, deleting or starting a pentest is shown as a Run / Cancel card you approve first; API keys never pass through the chat.
- **Dashboard:** project overview, open findings, severity counts, and recent scans.
- **Scans:** all projects, live activity, agent tasks, coverage, findings, estimated cost, and controls to stop or resume scans.
- **Findings:** code and pentest findings in one inbox: source or request/response evidence, validation, proof of concept, remediation guidance, notes, and manual open/resolved/dismissed status. A **Validated** filter hides everything that was not confirmed, and **Copy for agent** hands a finding to a coding agent.
- **Pentests:** engagements against running web apps, their runs with live progress, a graph of the routes found and how findings connect, and what each run found. See [Pentests](#pentests).
- **Projects:** every folder you have scanned, with its scans and open findings.
- **OpenHack Pro:** learn about the enterprise product's business-impact assessment, triage, automatic fixes, and Slack integration. These are Pro capabilities, not integrations enabled in the local scanner.
- **Settings:** provider credentials, model, reasoning effort, worker count, the most a scan may spend, tool rounds, system instructions, pentest defaults, updates, and local configuration.

A scan's cost is estimated from the provider's published token prices; it shows as unknown for subscriptions and for models with no published price. A scan stops at its spend limit ($50 unless you change it) where prices are known.

A scan with useful results and unfinished work is marked **Partial**. Its findings remain available, and resume retries unfinished tasks. A partial scan does not mean the codebase is clean.

## Pentests

A pentest tests a running web app from the outside, as an attacker would, inside a Docker sandbox whose only exit is a proxy that allows the hosts in scope. It maps the app, tests it, has each finding validated independently, and writes and runs a proof of concept for each one.

Every request a pentest sends carries the header `X-OpenHack-Engagement: <the pentest's ID>`, so the owner of a target can recognise the test's traffic and block it. The ID is the one in the pentest's address in the dashboard. The proxy sets the header on plain HTTP; inside HTTPS the sandbox's own tools (curl, Python, ffuf, sqlmap, the browser) send it. In the browser this makes cross-origin requests ask the other origin's permission first, as any custom header does.

Only test systems you are authorized to test. Each engagement records who authorized it, and the dashboard asks you to confirm again when the target or scope changes.

What a pentest needs:

- **Docker**, running (Docker Desktop, OrbStack or Colima). When one is installed but stopped, the Pentests page starts it. When none is installed, the page links to [Docker's install page](https://docs.docker.com/get-started/get-docker/); OpenHack does not download or install Docker for you.
- **A model** from OpenAI, Morph, Silk Compute or a custom OpenAI-compatible endpoint. Pentests use the default provider when it can run them, otherwise the first of those that is connected.

Nothing else is installed by hand. The pentest engine runs in its own container, so no Python is needed. Its three images (the engine, the agent's sandbox with a browser and testing tools, and the egress proxy) are downloaded before the first pentest and reused after that; a build that has not been published builds them locally instead.

### Email verification (optional OpenHack sign-in)

This feature is off by default while the hosted mailbox is being set up; start OpenHack with `OPENHACK_ACCOUNT=1` to turn it on.

Many apps send a code or a link by email before a new account can sign in. To test those, a pentest needs an inbox of its own. In **Settings → OpenHack account**, choose **Sign in with OpenHack** and approve the code in your browser. From then on each run is given a few receive-only addresses at `inbox.openhack.com`. The tester uses them to register accounts and reads the confirmation codes and links that arrive.

Signing in is optional, and nothing else in OpenHack needs it. Without it, pentests run as before and skip flows that need email. When signed in, the only things sent to OpenHack are the request for addresses (how many, and a label made from the target's host name) and the checks for new mail. Mail sent to those addresses is received by OpenHack and deleted after seven days. Your source code, findings, reports and model keys stay on your machine. Sign out in the same place; the sign-in is stored in `account.json` in the workspace, readable only by you.

Each engagement sets a time limit and a spend limit; a run stops at whichever comes first. The spend limit needs the model's price: Morph and Silk Compute publish their prices, and OpenAI prices are in `src/harnesses/pentest/engine/prices.json`. For other models only the time limit applies, and the Pentests page says so. Test-account passwords stay in the engagement file, are never returned by the dashboard API, and leave the host's disk as soon as they are handed to the engine's container.

## Terminal commands

```sh
openhack scan                         # Scan the current directory
openhack scan /path/to/project
openhack scan . --workers 4 --steps 20
openhack scan . --context 'Multi-tenant API; verify tenant isolation.'
openhack scan . --json --fail-on high

openhack scans                       # Current project's history
openhack scans --all                 # All projects
openhack show SCAN_ID
openhack resume SCAN_ID --steps 30

openhack findings --severity high --state open
openhack status SCAN_ID:FINDING_ID resolved
openhack note SCAN_ID:FINDING_ID 'Reviewed the authorization boundary.'

openhack providers                   # Which providers are ready
openhack config                      # Show settings
openhack config set model gpt-6-sol
openhack docker status               # Whether Docker is ready for pentests

openhack update                      # Install the newest release
openhack update check

openhack dashboard status
openhack dashboard stop
openhack version
openhack help scan
```

Pentests are started and followed in the dashboard.

`scans` and `findings` default to the current project; pass a directory or `--all` to broaden the scope. The dashboard always shows all projects. Use `openhack help` or `openhack COMMAND --help` for the full command reference.

Progress goes to stderr; `--json` writes the final report to stdout. Scan exit codes are `0` for complete, `1` for failed/partial or invalid input, `2` when an open validated finding meets `--fail-on`, and `130` for cancellation.

Ctrl+C saves a checkpoint for a terminal scan. Use Stop for a dashboard scan. Resume requires the same source snapshot; after changing the source, start a new scan. `openhack dashboard stop` checkpoints scans owned by that dashboard before shutting it down.

### Dashboard network access

The dashboard defaults to `http://127.0.0.1:6969`. Use `--host ADDRESS` with `openhack`, `openhack dashboard`, or `openhack dashboard start` to select a bind address. `--host` takes precedence over `OPENHACK_HOST`, followed by the last saved binding for that workspace and port. Use a local IPv4 or IPv6 address, `localhost`, `0.0.0.0` for all IPv4 interfaces, or `::` for all IPv6 interfaces.

Non-loopback bindings require HTTPS and a dashboard password. Supply PEM file paths when you first configure the binding.

```sh
OPENHACK_DASHBOARD_TLS_CERT=/path/to/server.pem \
OPENHACK_DASHBOARD_TLS_KEY=/path/to/server-key.pem \
OPENHACK_DASHBOARD_TLS_CA=/path/to/ca.pem \
openhack dashboard start --host 192.168.1.25 --no-open
```

Open `https://192.168.1.25:6969` using the server's actual IP. The certificate must list that IP in its subject alternative names, and the browser must trust its issuer. `OPENHACK_DASHBOARD_TLS_CA` is needed when the local CLI does not already trust the issuer. For wildcard binds, use an interface IP in the browser and also include the CLI's health-check IP in the certificate (`127.0.0.1` for `0.0.0.0`, or `::1` for `::`).

Use the username `openhack` and the generated `tls.password` in `~/.openhack/dashboard-6969.binding.json`. The file is owner-only on Unix and contains the saved host, certificate paths, and password. Background starts and update restarts reuse these settings. To go back to loopback, run `openhack dashboard stop` and then `openhack dashboard start --host 127.0.0.1`.

Every remote dashboard request, including requests for assets and API reads, requires authentication. The server accepts only configured host addresses, rejects requests from other origins, and requires JSON plus the dashboard client header for changes.

## Data and source handling

OpenHack stores its workspace under `~/.openhack`.

```text
settings.json
credentials.json
account.json              # the optional OpenHack sign-in, when you use it
telemetry.json            # the random ID for the install and update event
updates.json              # when OpenHack last checked for a new release
chats/                    # conversations with the assistant
dashboard-<port>.json
dashboard-<port>.binding.json  # saved dashboard binding and remote password, when configured
dashboard-<port>.log
projects/<project-hash>/
  project.json
  scans/<scan-id>.json
  triage.json
pentests/<engagement-id>/
  engagement.json
  triage.json
  runs/<run-id>.json
  runs/<run-id>/          # the engine's report, events, transcript and proxy log
pentest/                  # the pentest engine, extracted by standalone executables
```

Use `OPENHACK_HOME` or `--home DIRECTORY` to choose a different workspace. Reports include source evidence, coverage, configuration, usage, activity, and checkpoints. Triage carries forward across scans of the same project; older reports remain available in scan history.

Saved API keys are local plaintext in `credentials.json`, with owner-only file permissions where supported. They are not returned by the dashboard API or included in reports. An API key in the environment takes precedence over a saved key. Provider login tokens remain managed by the provider CLI.

Source collection honors `.gitignore` and `.openhackignore`, skips symlinks and common credential/dependency/build paths, and records exclusions and incomplete coverage. Add sensitive paths to `.openhackignore` before scanning.

Project code is read, not executed. Required source excerpts and paths are sent to your chosen remote AI provider; scanning is not offline inference. OpenAI API requests use `store: false`. Provider usage and retention policies still apply. Findings are AI source reviews, not proof of a successful runtime exploit. Each confirmed finding gets a proof of concept written from the source, with placeholders for the target and credentials. OpenHack does not run it: use it only against an instance you own or are authorized to test, or run a [pentest](#pentests) to have findings proven against a running app. The local scanner does not automatically modify code or create pull requests.

## Updating

OpenHack checks GitHub for a newer release a few times a day. When there is one, the dashboard shows a notice with an **Update** button, and Settings → Workspace has the same button. From a terminal:

```sh
openhack update          # download, check and install the newest release
openhack update check    # only say whether there is one
```

An update downloads the release for your system from GitHub, checks it against its published SHA-256 and OpenHack's signature, confirms the new executable runs, and replaces the installed one. A running background dashboard restarts on the new version. Scan data stays in your workspace. An update is refused while a scan or pentest is running.

The check asks GitHub for the latest release and sends nothing about you or your work. Turn it off in Settings, with `openhack config set updateCheck off`, or with `OPENHACK_NO_UPDATE_CHECK=1`; you can still update by hand.

Version 2.0.0 has no updater. Run the installer again once to get one: `curl -fsSL https://install.openhack.com | sh`. A copy run from source is updated with git, and Windows downloads are replaced by hand.

## Anonymous install and update event

OpenHack sends one event when it is installed and one each time it is updated. That is the only telemetry. An event contains:

- the OpenHack version, and on an update the version it replaced
- the operating system and processor type (for example `darwin`, `arm64`)
- a random ID made for this install, stored in `telemetry.json` in your data folder

It does not contain anything about your projects, code, targets, findings, providers, models or how you use OpenHack. The event goes to OpenHack's own server (`telemetry.openhack.com`), not to an analytics company. The server stores the event and the time it arrived. It does not store your IP address or a location.

Turn it off in Settings → Workspace, with `openhack config set telemetry off`, or by setting `OPENHACK_TELEMETRY=0` or `DO_NOT_TRACK=1`. Nothing is sent in CI or from a copy run from source. Set `OPENHACK_TELEMETRY_DEBUG=1` to print each event as it is sent.

## Development

Install the Bun version pinned in `.bun-version`, then:

```sh
git clone https://github.com/openhackai/OpenHack.git
cd OpenHack
bun install --frozen-lockfile
bun run dev
```

The development UI runs at **http://localhost:5173** with hot reload, and its API defaults to port 6969. If an installed dashboard is already using that port:

```sh
OPENHACK_DEV_API_PORT=6970 bun run dev
```

Development uses the same workspace unless you override `OPENHACK_HOME`. To replay the complete onboarding flow against existing scan history, open `http://localhost:5173/?demo=onboarding#/`. Finishing setup starts a real scan and opens the full scan list. This replay is development-only and is excluded from production builds.

Validation does not call paid model APIs:

```sh
bun run check          # Types, deterministic tests (including TLS via openssl), production build
bun run test:package   # Extracted package and dashboard lifecycle
bun audit
```

The pentest engine has its own tests, which use fakes for the model and the sandbox:

```sh
cd src/harnesses/pentest/engine
python3 -m venv .venv && .venv/bin/pip install -e ".[test]"
PYTHONPATH=src .venv/bin/python -m pytest
```

The terminal cancellation test uses Python 3's standard-library PTY support on macOS/Linux. This is a development test dependency, not an installation requirement for OpenHack.

## Building standalone executables

```sh
bun run build:standalone
bun run test:standalone
```

This creates `dist/openhack` (or `dist/openhack.exe`) for the build machine. To build all supported targets, or one target:

```sh
bun run build:all
bun run package:standalone --all

bun run build:standalone --target=bun-linux-x64
bun run package:standalone bun-linux-x64
```

Cross-platform executables are written to `dist/standalone/<platform>/`; versioned archives and checksums go to `dist/releases/`. `bun run sign:release` signs each archive with the release key named by `OPENHACK_RELEASE_KEY_FILE`; the in-app updater installs only signed releases. CI builds and smoke-tests each of the six targets on its corresponding operating system and architecture, including dashboard assets and start/reuse/stop behavior with no runtime on `PATH`.

The general build workflow uploads unsigned CI artifacts. The separate **Signed macOS builds** workflow runs manually from `main`: it signs with Developer ID, requires Apple notarization to succeed, tests the signed executable on its native architecture, and only then packages the archive and final checksums. It never publishes a release automatically. Windows publisher signing remains a separate release prerequisite. A successful cross-compile alone is not a native runtime test.

The macOS workflow uses these Actions secrets: `MACOS_CERTIFICATE_P12` (base64 PKCS#12 identity including the intermediate certificate), `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY`, `APPLE_NOTARY_KEY_P8`, `APPLE_NOTARY_KEY_ID`, and `APPLE_NOTARY_ISSUER`. Signing keys are imported into an isolated temporary keychain and removed after the job. No credentials belong in this repository. The workflow refuses to run against unmerged branches.

For local signing, set `OPENHACK_SIGNING_IDENTITY`, `OPENHACK_SIGNING_KEYCHAIN`, `OPENHACK_NOTARY_KEY_FILE`, `OPENHACK_NOTARY_KEY_ID`, and `OPENHACK_NOTARY_ISSUER`, then run `bash scripts/macos/sign-and-notarize.sh dist/standalone/darwin-arm64/openhack` (or the `darwin-x64` executable). An Apple rejection or timeout fails the command. Bare executable files cannot have notarization tickets stapled; Apple records their signed hashes. Never modify or re-sign an accepted binary before packaging it.

## License

Copyright (c) 2026 OpenHack. OpenHack is licensed under the **GNU Affero General Public License, version 3 only (AGPL-3.0-only)**. See [LICENSE](LICENSE) for the full terms, including source-sharing obligations for distribution and modified versions used over a network. OpenHack is provided without warranty as described in the license.

This license applies from the license-change commit onward. The previously published **v2.0.0** release and earlier MIT-licensed revisions retain their original MIT terms.

Source code and build instructions are available in [this repository](https://github.com/openhackai/OpenHack). For a release, use its matching Git tag to obtain the corresponding source.

Third-party components retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Standalone distributions include Bun, font, and dependency license notices.
