# FlipFrame

A free, browser-based video editor for stitching and trimming clips, cropping,
slideshows, and stop-motion animation. Media stays on your device; there is no
upload or processing server.

## Use

1. Open the **Inspector** on mobile, then add video, photos, or audio. New media
   is appended to the selected matching track. Audio from a video is imported
   as a separate audio clip on the video track's associated audio line, initially
   aligned with the video's visible range. The starting video and audio lines
   are associated. If the associated audio line is deleted, an empty unassociated
   audio line is reused or a new one is created on the next import. If imported
   audio would overlap existing audio, a new audio line becomes the video line's
   sole association; the old audio line and its clips are preserved.
2. Add video and audio tracks below the timeline. Tracks play simultaneously;
   new video tracks start at the top, and higher video tracks appear in front.
   Recordings use the same audio association rules as imported videos. Select a track to change its opacity,
   size, position, or volume, or to change its ordering.
3. Select a clip for its segment editor. Drag its body to slide it in time or
   drop it on another matching video or audio line. Moves snap to frame boundaries,
   leave other clips unchanged, and reject overlaps. Drag its right edge to resize it and
   ripple later clips on that track. Images hold for the chosen duration;
   videos reveal available source footage and then freeze their final frame.
   Audio stretches without intentionally changing its pitch. Edit timing,
   source range, speed, or pitch in the inspector, then choose **Save segment**.
   Invalid values must be corrected before saving; **Discard changes** abandons
   the draft. To crop or scale a visual segment, choose the corresponding icon
   and drag a preview corner; drag the selected area to position it. These
   segment adjustments are independent of track-wide size and position.
   Video and audio clips are independent after import: edits do not keep them
   synchronized automatically. Moving clips does not change line associations.
4. To edit multiple clips, Shift-click them on desktop. On mobile, long-press a
   clip, tap additional clips, and choose **Edit selected**; the **Select
   multiple** button provides an alternative. The group editor shows only
   properties shared by every selected clip. Mixed values are left blank until
   changed. Group start moves clips together without changing their relative
   positions; shared values apply to each clip. A visual group preview shows
   the first visual clip in track order.
5. Copy, paste, and delete whole clips with the timeline buttons. In the segment
   editor, drag the selection handles or enter times to copy, cut, or delete a
   range. For a group, range edits use the same project-time interval within
   the common overlap of every selected clip. Group pastes return to their
   original tracks, preserve their relative timing, and insert after the last
   selected clip (or at the project end if nothing is selected). Later clips
   on affected tracks shift to make room. Single-clip paste inserts after the
   selected clip. The inspector can also move clips to a matching track; clips
   on the same track cannot overlap.
6. For stop motion, capture camera frames or add images, set frames per second,
   and use **Apply to all images**. Camera frames use that rate automatically.
   Alternatively, record video with microphone audio, or record silent video,
   using the camera controls.
   Use the timeline zoom for short clips. Scroll the timeline vertically to see
   all lines and horizontally to see later times; dragging near its edges also
   scrolls. On touch screens, scroll from a track label or empty lane, and drag
   from a segment's body. The inspector scrolls independently; close it to see the timeline
   on a phone.
7. The first visual source selects landscape or portrait; change it at any time
   with **Format**. Output dimensions come from the visual source on the timeline
   with the most pixels, swapping width and height to match the chosen format.
   Odd dimensions are rounded up to even values for H.264. Content is fitted
   and centered within that frame. Select **Render preview**, then play or
   download the resulting MP4. **Cancel render** stops an ongoing render as
   soon as the current processing step finishes. Rendering closes the camera.

The preview is rendered using the same pipeline as the download, so it takes
time to prepare. The segment preview shows that segment's framing, not the
other tracks or the finished composite. The project is kept in memory and is
lost on refresh. Audio clips,
their processed copies, and the finished MP4 are buffered in memory; large or
heavily stretched projects can exhaust memory or take a long time, particularly
on mobile devices. Save your exported video before closing the page.

The export ends when the last track ends. If audio continues after the visual
tracks, the last composite frame is held. When audio clips overlap, the mix is
attenuated by a fixed project-wide amount to reduce clipping. Audio stretch and
pitch shifting are approximate and can introduce artifacts, especially at
extreme settings or on short clips. Supported speeds are 0.1×–8× and pitch
shifts are −24–24 semitones; some extreme combinations cannot be processed and
are reported at render time.

## Browser requirements

Use a recent browser with WebCodecs and H.264 encoding support. Input codecs
and output support vary by browser and device; unsupported files are reported
instead of silently dropping audio. Chrome on Windows was tested with synthetic
media. The interface is mobile-first, but actual mobile devices and browsers
have not yet been certified. Camera capture requires HTTPS or localhost and
user permission. Recording audio additionally requires microphone permission;
video recording requires browser recording and decoding support. The camera and microphone are
released when closed or when the app unmounts. Source-sized output may exceed
the device's encoder or memory limits; failures are reported instead of
automatically reducing the resolution.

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

[Mediabunny](https://github.com/Vanilagy/mediabunny), its AAC encoder extension,
and [SoundTouchJS core](https://github.com/cutterbl/SoundTouchJS) are MPL-2.0.
The optional encoder includes an FFmpeg WebAssembly build with
LGPL-2.1-or-later notices. The unmodified libraries' notices are included in
`public\third-party-notices.html`. Review applicable source availability,
distribution, and codec obligations before release.
