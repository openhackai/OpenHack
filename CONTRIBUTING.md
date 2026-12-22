# Contributing

Contributions are accepted under the repository's license, **AGPL-3.0-only**
(inbound = outbound). By opening a pull request you confirm you have the right
to submit the work under that license and that it contains no third-party code
you cannot license that way.

No contributor license agreement is required today. Sign your commits off with
`git commit -s` (Developer Certificate of Origin 1.1, <https://developercertificate.org/>);
the sign-off is your statement that you wrote the change or have the right to
submit it.

Keep changes small and focused. Run:

```sh
bun install --frozen-lockfile
bun run check
bun run coverage            # fails below 85% line coverage of src/
bun run e2e:dashboard       # headless browser smoke; needs Python Playwright
bun run test:package
bun run sbom
# pentest engine changes:
cd src/harnesses/pentest/engine && PYTHONPATH=src python -m pytest
```

Never commit credentials, local scan data, generated `dist/` output, or
`node_modules`. Do not add telemetry beyond the documented opt-in install and
update event, and keep source scanning, findings, and reports strictly local.

For commercial or proprietary licensing inquiries, see
[LICENSING.md](LICENSING.md).
