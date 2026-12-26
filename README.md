# Transcriber

Transcribe short videos for free in your browser. Paste a public TikTok, Instagram Reel or X link, or open a recording from your device. No signup, installation or monthly quota.

**[Open Transcriber](https://transcriber.next-ai-lab.workers.dev/)** · [Watch the 13-second demo](https://ronnyew.com/media/transcriber/demo.mp4) · [Read the case study](https://ronnyew.com/projects/transcriber/) · [Browser setup](browser/)

[![Transcriber highlighting “forget” during playback. Watch the 13-second demo.](docs/images/review.png)](https://ronnyew.com/media/transcriber/demo.mp4)

## Try the demo yourself

Select **Try a sample** to transcribe the same clip. The speaker asks for car blueprints, then changes his mind. Click **forget** in the transcript to hear the reversal around 1:07. Select **Edit** to correct the line, then **Done** to return to playback.

<details>
<summary>See the start screen and the corrected line</summary>

![Start screen with a video link field, Transcribe, Open file and Try a sample.](docs/images/start.png)

![The manually corrected phrase “forget all about that” selected in the editor.](docs/images/editing.png)

</details>

## Transcribe your own clip

Paste a link and select **Transcribe**, or choose **Open file**. Text appears section by section. The tab title changes to **Transcript ready** or **Check transcript** when processing finishes.

The browser version supports **English speech up to 5 minutes and 30 MiB**. If a platform blocks a link, or your clip is from YouTube or RedNote, open a saved audio or video file instead.

## Check the wording

- **Listen along.** Click a word to jump to it. Highlights follow playback and scrubbing at speeds up to 3×. Replay a section with a three-second lead-in.
- **Check flagged passages.** Select a timestamp to hear possible missing speech, repeated text or unusual word timing.
- **Review a section.** Recheck the audio with Whisper Small, compare available source captions, or scan captions visible in the video. Apply individual changes or replace the section after listening.
- **Edit and copy.** The original transcript opens by default. Switch to Cleaned for punctuation and paragraph breaks. Each view has its own copy action.

## What runs on your device

Whisper transcribes in your browser. The first run downloads about 66 MB. Optional audio rechecks download about 252 MB on first use, and on-screen caption scanning downloads about 7 MB. Your browser may cache these files.

Local recordings and transcript text stay in your browser. Public link retrieval uses external services. The hosted beta collects limited usage analytics, including country, referral category, visible time, finishes and copies. [Privacy and hosting details](browser/#privacy)

## Mac app

The [separate Mac app](docs/MAC.md) runs on localhost and has different platform support and limits. The v0.6.x GitHub releases cover that app.
