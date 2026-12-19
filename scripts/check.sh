#!/bin/bash
# Every check Claude must pass before it says a change is done. About a minute from a fresh clone, seconds after that.
# Prints a short list of what failed and exits non-zero if anything did.
cd "$(dirname "$0")/.." || exit 1
export WRANGLER_SEND_METRICS=false
failed=()
# Record a failure with the last lines of its log, so the reason is right there.
fail() { failed+=("$1:"$'\n'"$(tail -n 15 "$2" 2>/dev/null | sed 's/^/    /')"); }

# 1. Mac app: Python unit tests, in a throwaway venv outside the repo (the app's own .venv is left alone)
VENV="${TMPDIR:-/tmp}/transcriber-check-venv"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV" && "$VENV/bin/pip" install -q -r requirements.txt httpx >/tmp/check-pip.log 2>&1 || fail "pip install" /tmp/check-pip.log
fi
"$VENV/bin/python" -m unittest discover -s tests >/tmp/check-py.log 2>&1 || fail "python tests" /tmp/check-py.log

# 2. Browser version: every script parses, and the Worker bundles
: >/tmp/check-syntax.log
for f in browser/worker.mjs browser/public/*.mjs browser/analytics/*.mjs; do
  node --check "$f" >>/tmp/check-syntax.log 2>&1 || echo "  in $f" >>/tmp/check-syntax.log
done
grep -q "in " /tmp/check-syntax.log && fail "syntax error" /tmp/check-syntax.log
(cd browser && npx -y wrangler@4 deploy --dry-run --outdir /tmp/check-worker) >/tmp/check-worker.log 2>&1 || fail "worker bundle" /tmp/check-worker.log

# 3. Opens at phone size in headless Chrome, offline; a bad link gets a message
export PW_CORE="${TMPDIR:-/tmp}/claude-playwright-core"
[ -d "$PW_CORE/node_modules/playwright-core" ] || npm i --prefix "$PW_CORE" playwright-core@1.66.1 --no-audit --no-fund >/dev/null 2>&1
node scripts/smoke.mjs /tmp/transcriber-smoke >/tmp/check-smoke.log 2>&1 || fail "phone smoke test" /tmp/check-smoke.log

if [ ${#failed[@]} -eq 0 ]; then echo "all checks passed"; exit 0; fi
echo "checks failed:"; printf -- '- %s\n' "${failed[@]}"
exit 1
