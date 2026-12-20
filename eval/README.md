# Evaluation fixtures

A small corpus for scoring a scan's findings against known, deliberate defects.
The fixture under `eval/fixtures/vulnerable-express/` is a vulnerable Express app
with three labelled findings in `eval/expected.json`.

Score a saved scan report:

```sh
openhack scan eval/fixtures/vulnerable-express --json > eval/report.json
bun run eval --expected eval/expected.json --report eval/report.json
```

The scorer matches a reported finding to an expected one by file and CWE
(case-insensitive). It reports precision, recall, F1, false positives and the
number of missed findings, and can print JSON with `--json`. It never calls a
model; run the scan yourself with the provider you want to evaluate.

## Recording results

A published score should name the model, the commit and the report file it was
computed from. Run the scan with your own provider key and keep the command and
output alongside the report; this repository does not ship precomputed model
scores because they depend on the model, provider and code-scanning settings.
