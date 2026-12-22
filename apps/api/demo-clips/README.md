# Demo clips (AI-generated)

Drop-in clips for `npm run seed:media`. Everything here is **AI-generated demo content**. It is not a real user post and must never be presented as one.

If `demo-clips/<key>.mp4` exists, `seed:media` uses it instead of the stock clip (and instead of a download). It is transcoded to the same format as the other clips (H.264 + AAC mp4, fit within 720x1280, faststart) and keeps its own audio; no audio is synthesized or muxed in. The poster and thumbnail are taken from a frame of the clip. ffmpeg is required for these.

## Adding a clip

1. Name the file after its seed key: the dare key from `src/scripts/demo-data.ts`, e.g. `bottle-flip.mp4`. For a dare with several attempts you can target one attempt with `<dare>-<user>.mp4` (e.g. `hoop-avery.mp4`), which wins over `<dare>.mp4`.
2. Make sure `src/scripts/media-manifest.json` has an entry for that dare and user (an `override` entry needs no download URLs), and that the dare text in `demo-data.ts` describes what the clip shows.
3. Run `npm run seed:media`, then `npm run seed:demo`.

Delete the matching file under `.local-media/videos/` to force a re-transcode.
