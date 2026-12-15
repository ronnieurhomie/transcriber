# Transcriber

Turn a public TikTok video, Instagram Reel or X post into an editable English transcript in your browser. You can also choose a recording from your device. Free to use, with no signup or installation.

**[Open Transcriber](https://transcriber.next-ai-lab.workers.dev/)** · [Browser source and setup](browser/)

## Get a transcript

Paste a public video link and select **Transcribe**, choose a file, or select **Try demo**. Text appears as sections finish. The progress bar shows the download and transcription stages, and the tab title tells you when the transcript is ready.

The browser beta supports **English speech up to 5 minutes and 30 MiB**. Direct links work with **TikTok, X and experimental Instagram Reels**. For YouTube, Xiaohongshu (RedNote), or a blocked link, choose a saved audio or video file.

## Check the wording

- **Listen along.** Click a word to jump to it. Highlights follow playback and scrubbing at speeds up to 3×. Replay a section with a three-second lead-in.
- **Review a section.** Recheck the audio with Whisper Small, compare available source captions, or scan captions visible in the video. Listen to differences and choose which replacements to apply.
- **Edit and copy.** The original transcript opens by default. Switch to Cleaned for punctuation and paragraph breaks. Each view has its own copy action.

## What runs on your device

Whisper transcribes in your browser. The first run downloads about 66 MB. Optional audio rechecks download about 252 MB on first use, and on-screen caption scanning downloads about 7 MB. Your browser may cache these files.

Local recordings and transcript text stay in your browser. Public link retrieval uses external services. The hosted beta collects limited usage analytics, including country, referral category, visible time, finishes and copies. [Privacy and hosting details](browser/#privacy)

## Mac app

The [separate Mac app](docs/MAC.md) runs on localhost and has different platform support and limits. The v0.6.x GitHub releases cover that app.
