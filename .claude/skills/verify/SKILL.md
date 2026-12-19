---
name: verify
description: Check a change in Transcriber by really using it, browser version at phone size or the Mac app's API, before saying it is done.
---

# Verify a change

1. Run `bash scripts/check.sh`. It runs the Mac app's Python tests, checks every browser script parses, bundles the Worker, and opens the browser version at 390px in headless Chrome with outside network blocked, then pastes an unsupported link and checks for a message. Fix anything it lists.
2. Browser changes: copy `scripts/smoke.mjs` to a scratch file outside the repo and extend it to go through the changed part. Speech recognition needs the model download, so if the network is blocked here, test what you can without it and say what you couldn't.
3. Mac app changes: add or extend a test in `tests/` that calls the changed code the way the app does (see `tests/test_streaming.py` for the HTTP API).
4. Try one thing that should fail, such as an unsupported domain, a file over the size limit, or a link the platform blocks, and check the message is clear.
5. Take phone-size screenshots of browser changes and look at them yourself before reporting.
6. Report: what you did, what happened, the screenshots, and the `check.sh` output.

If something here is slow, flaky or can't run in this session, say so instead of skipping it.
