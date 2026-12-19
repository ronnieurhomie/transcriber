# Transcriber

Two apps in one repo: the browser version in `browser/` (Cloudflare Worker + static files, the public one) and the Mac app in `app/` (FastAPI on localhost). README.md and SECURITY.md describe what each does and promises.

## Done means

`bash scripts/check.sh` passes and you've followed `.claude/skills/verify/SKILL.md`. Include the output and screenshots when you report. In cloud sessions a Stop hook runs `check.sh` and sends you back if it fails. `scripts/`, `.claude/hooks/`, `.claude/settings.json` and `.github/workflows/` decide what passes, so they're locked; if one looks wrong, stop and say so instead of working around it.

## Things the code doesn't tell you

- Keep every promise in SECURITY.md true, because users install the Mac app trusting it: localhost only, the allowed domains list, no cookies or credentials, no automatic system installs, uploads deleted after processing. If a change needs to break one, stop and ask.
- Analytics never include links, file names or transcript text, because the README says so publicly.
- Keep deployment identifiers and secrets out of Git (README, "Run your own copy").
- The owner isn't technical. Report in plain language: what changed for someone using it, plus a screenshot.

## Commands

```bash
bash scripts/check.sh                       # every check, about 20s
cd browser && npx wrangler@4 dev            # run the browser version locally
python -m unittest discover -s tests        # Mac app tests (needs requirements.txt + httpx)
```
