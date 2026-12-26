# Transcriber for the browser

[Open Transcriber](https://transcriber.next-ai-lab.workers.dev/) · [Watch the demo](https://ronnyew.com/media/transcriber/demo.mp4) · [Screenshots](../README.md#try-the-demo-yourself)

Paste a full public TikTok video, Instagram Reel or X post URL and select **Transcribe**. You can also choose **Open file** or **Try a sample**. English speech up to 5 minutes and 30 MiB is supported. If a platform blocks a link, try a saved file.

- Follow the words during playback or click the text to seek.
- Edit and copy the original, or copy a reading version with punctuation cleanup.
- Select a warning to replay the passage with three seconds of context. Checks for repetition and timing gaps run locally without a second download and can miss errors.
- Recheck a section with Whisper Small, compare available source captions, or scan on-screen captions. Choose individual corrections or replace the section. Suspected repetition loops are comparison-only. Manual edits are protected.

The browser downloads about 66 MB for the first transcription. Optional rechecking and on-screen scanning download about 252 MB and 7 MB respectively on first use. Browser caching and device performance vary.

For Instagram, paste a full public Reel URL. The browser shows download progress and retries an interrupted transfer once. Instagram must provide playable media through its public embed.

## Privacy

Speech recognition and caption scanning run on the device. Local media and transcript text stay in the browser. For Instagram Reels, the Worker requests the public embed by Reel ID and the browser downloads the media from Meta. Some public Reels may be unavailable or slow. Public TikTok links go to TikWM with a Cloudflare Worker fallback. Public X post IDs go to FxEmbed. The browser fetches media from the platform.

The hosted beta records session counts, country, broad referral source, visible time, finishes and copies. The analytics payload excludes links, file names and transcript text. This checkout disables analytics storage by default.

## Run your own copy

Use Node.js and Wrangler 4. From this directory run:

```sh
npx wrangler@4 dev
```

Open the localhost URL Wrangler prints. The Worker serves both static assets and model routes. Model downloads require internet access. Browser runtimes and [third-party notices](public/licenses/) are included.

For deployment, choose a unique Worker name and unused rate limit namespace IDs in your own Cloudflare account before running `npx wrangler@4 deploy`.

Optional analytics require a D1 database bound as `USAGE`, initialized with [schema.sql](analytics/schema.sql), and a separate `USAGE_RATE` rate limiter (60 requests per minute). Set `USAGE_DASHBOARD_PASSCODE` as a Worker secret for the private dashboard at `/insights` with username `admin`. Keep deployment identifiers and secrets out of Git.
