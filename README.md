# FlipFrame

A free, browser-based video editor for stitching and trimming clips, cropping,
slideshows, and stop-motion animation. Media stays on your device; there is no
upload or processing server.

## Use

1. Add videos and/or photos. Reorder or remove items with the sequence controls.
2. Set video trim times and image durations. Adjust the crop percentages; the
   source preview shows the selected rectangle.
3. Optionally add music and adjust source and music volumes. Music starts at
   the beginning, stops at the end, and does not loop. When both clip audio
   and music are present, both are attenuated to reduce clipping.
4. For stop motion, capture camera frames or add images, set frames per second,
   and use **Apply to all images**. Camera frames use that rate automatically.
5. Choose a landscape or portrait output, select **Render preview**, then play
   or download the resulting MP4. **Cancel render** stops an ongoing render.

The preview is rendered using the same pipeline as the download, so it takes
time to prepare. The project is kept in memory and is lost on refresh. The
finished file is also buffered in memory; large projects can exhaust memory or
take a long time, particularly on mobile devices. Save your exported video
before closing the page.

## Browser requirements

Use a recent browser with WebCodecs and H.264 encoding support. Input codecs
and output support vary by browser and device; unsupported files are reported
instead of silently dropping audio. Chrome on Windows was tested with synthetic
media. The interface is mobile-first, but actual mobile devices and browsers
have not yet been certified. Camera capture requires HTTPS or localhost and
user permission. The camera is released when closed or when the app unmounts.

## Development

Use an up-to-date Node.js 26 LTS release (at least 26.15.1):

```powershell
npm ci
npm run dev
```

Open the localhost address reported by Vite. Do not expose the development
server to untrusted networks. Before updating dependencies or deploying, check
current Node and Vite advisories and run `npm audit`.

```powershell
node --test tests\timeline.test.mjs
npm run build
npm run lint
npm test
```

Browser tests use Playwright Chromium. Install its browser with
`npx playwright install chromium`, or set `FLIPFRAME_CHROME_PATH` to an
existing Chrome executable. The tests generate synthetic media and use a fake
camera; they do not verify a physical camera.

`npm run build` creates static files in `dist`; no application server is
necessary. The GitHub Actions workflow deploys pushes to `mvp` to GitHub Pages
using the site's configured base path. It can also be started manually from the
Actions tab. Set the repository's Pages source to **GitHub Actions**. The
expected URL is `https://ryanrutkin.github.io/FlipFrame/`, unless a custom
domain is configured. Confirm the third-party licensing requirements below
before public deployment.

## Third-party media libraries

[Mediabunny](https://github.com/Vanilagy/mediabunny) and its AAC encoder
extension are MPL-2.0. The optional encoder includes an FFmpeg WebAssembly
build; its package includes LGPL-2.1-or-later notices under
`node_modules\@mediabunny\aac-encoder\licenses\ffmpeg`. The deployed
third-party notices include the license texts, source, and build provenance.
Review the applicable distribution obligations before release. The libraries
are used unmodified. Update the notices and copied license files when upgrading
either media package.
