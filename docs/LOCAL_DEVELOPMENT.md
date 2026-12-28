# Local development on macOS

OpenHack's source checkout has a Bun/TypeScript API and a React dashboard served
by Vite. There is no separate database service; local workspace data and saved
settings live under `~/.openhack` by default. Python is used by the pentest
engine. The dashboard runs that engine with Python from the process `PATH`,
while its actual target testing takes place in Docker containers.

## Requirements

- macOS with Conda (Python 3.11 or newer), Bun 1.4.5 (the version in
  `.bun-version`), and Docker Desktop, OrbStack, or Colima.
- A supported model provider configured in the dashboard before scans. API
  credentials can be entered in Settings or supplied as provider environment
  variables. Do not put real credentials in this repository.
- Codex subscription scans review the source snapshot and bounded static context
  supplied to each task. OpenHack does not give those Codex CLI turns source-tool
  rounds because the CLI can still surface a native `exec` request despite its
  feature restrictions; the scanner rejects native execution.
- Docker is needed for pentests. Source scans and the dashboard do not require
  Docker.

## Install

From the repository root:

```sh
conda create -n openhack python=3.11 pip
conda activate openhack
python -m pip install -e "./src/harnesses/pentest/engine[test]"
bun install --frozen-lockfile
```

The engine's `pyproject.toml` is authoritative for its Python dependencies.
The Python environment is used directly when the dashboard starts an engine
process, so activate it before launching OpenHack. Docker's engine and proxy
images are obtained or built by OpenHack when a pentest first needs them.

## Run the development app

From the repository root, with the Conda environment active:

```sh
bun run dev
```

OpenHack's API listens on `127.0.0.1:6969`; Vite serves the dashboard on
`127.0.0.1:5173` and proxies `/api` to the API. Set
`OPENHACK_DEV_API_PORT=6970` if port 6969 is already in use. The development
app normally uses `~/.openhack`, just like an installed copy. To isolate local
development data, set `OPENHACK_HOME` to a private writable directory before
starting it.

To launch the installed dashboard later, run `openhack`. It uses the same
workspace as the development app unless `OPENHACK_HOME` is set differently.

## Run checks

```sh
bun run check
bun run test:package
(cd src/harnesses/pentest/engine && PYTHONPATH=src python -m pytest)
```

For a Python engine run without Docker, the engine's test suite exercises the
engine components locally. Real pentests require a running Docker-compatible
daemon and should only target systems you are authorized to test.

## Keep local files private

Do not commit API keys, account tokens, `.env` files, local workspace data,
Conda environments, `node_modules`, or build output. The repository ignores
its common generated files; check `git status --short` before committing.
