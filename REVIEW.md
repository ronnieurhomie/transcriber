# Review instructions

Failure in this repo means breaking a promise in SECURITY.md (the Mac app reachable from outside localhost, accepting domains outside the list, reading cookies or credentials) or analytics recording links, file names or transcript text. Any of those is always Important.

- A claim about behavior needs a file and a line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- When `app/extractor.py` changes, check URL validation and that user text never reaches a shell.
- When `browser/analytics/` or `browser/public/analytics.mjs` changes, check what the payload contains.
- Skip `browser/public/runtime/`, licenses, and anything `scripts/check.sh` already checks.
- Style and naming are a Nit. Report five of those at most.
