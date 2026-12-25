# AudioLift
Free, private video-to-audio extractor. Your video lies on the page as a strip of film with its sound tucked behind it, and you pull the sound out by hand. All conversion runs in the browser via FFmpeg WebAssembly (single-threaded `@ffmpeg/core`, no server, no database).

## Develop / build / deploy
`npm install` → `npm run dev` → `npm run build`. `predev`/`prebuild` copy the FFmpeg core into `public/ffmpeg/` (self-hosted, immutable-cached via `vercel.json`). Deploy to Vercel as a Vite project; no COOP/COEP headers are needed, so ad scripts keep working.

## How it is put together
- `src/film.ts` draws the film and the bars on a canvas and handles pulling. Volume, fades and trimming all show in the bars.
- `src/Lifter.tsx` is the tool: file picking, trimming, settings, playing and saving.
- `src/engine.ts` runs FFmpeg, one job at a time: `listen` (the shape of the sound), `stills` (frames for videos the browser can't play) and `extract`.
- `src/App.tsx` holds the page around it, plus the privacy, terms and contact pages.
- `public/sample/` is the clip shown on arrival. The picture and tune were made for AudioLift, and `peaks.json` is its shape, so the converter isn't fetched until someone needs it.

## Privacy architecture
Video is mounted lazily with WORKERFS (never copied to memory), audio is held as a Blob, object URLs are revoked on reset/unmount, FFmpeg virtual files are deleted after every job, Cancel terminates the worker.

## Ads
Set `VITE_AD_PROVIDER=adsense`, `VITE_AD_PUBLISHER_ID` and slot IDs in Vercel. Without them, no ad script or ad placement is rendered. `public/ads.txt` deliberately contains only a publisher-ID placeholder. Before enabling ads, replace it with the exact line AdSense gives you.

## Production URL
The checked-in default is `https://audiolift.timefusionsidk.com`. Before a custom domain is connected, set `SITE_URL` and `VITE_SITE_URL` to the full canonical HTTPS origin in Vercel (for example, `https://audiolift.com`). The prebuild script safely regenerates `robots.txt`, `sitemap.xml`, and canonical/Open Graph URLs. Do not include a trailing slash.

## Limits
Very large files can exhaust memory on phones. Video without preview support can still be converted. Not yet implemented: analytics consent, stream-copy shortcut, automated tests.
