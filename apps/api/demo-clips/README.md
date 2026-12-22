# Demo clips (AI-generated)

Drop-in clips for `npm run seed:media`. Everything here is **AI-generated demo content**. It is not a real user post and must never be presented as one.

If `demo-clips/<key>.mp4` exists, `seed:media` uses it instead of the stock clip (and instead of a download). It is always transcoded to the same format as the stock clips (H.264 Main level 3.1, yuv420p, 25 fps, 720x1280 with scale/crop to vertical, tagged bt709 tv range, AAC 44.1 kHz, faststart), because raw High-profile untagged sources are risky on phones and keeps its own audio; no audio is synthesized or muxed in. The poster and thumbnail are taken from a frame of the clip. ffmpeg is required for these.

## Adding a clip

1. Name the file after its seed key: the dare key from `src/scripts/demo-data.ts`, e.g. `bottle-flip.mp4`. For a dare with several attempts you can target one attempt with `<dare>-<user>.mp4` (e.g. `hoop-avery.mp4`), which wins over `<dare>.mp4`.
2. Make sure `src/scripts/media-manifest.json` has an entry for that dare and user (an `override` entry needs no download URLs), and that the dare text in `demo-data.ts` describes what the clip shows.
3. Run `npm run seed:media`, then `npm run seed:demo`.

Delete the matching file under `.local-media/videos/` to force a re-transcode.

## Every clip must play

`seed:demo` creates a clip for every attempt in `demo-data.ts`. Attempts with no manifest entry reuse the media of another clip of the same dare (e.g. the other `bottle-flip` attempts use finn's), or a stock stand-in for dares without a clip (`STOCK_FALLBACK` in `media-plan.ts`). After seeding, run `npm run seed:media -- --check` to list any clip whose video, thumbnail or poster file is missing (exits non-zero).
