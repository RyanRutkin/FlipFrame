# FlipFrame MVP Implementation Plan

## Goal

Build a free, static React application that lets people combine videos and
images, crop and trim clips, create stop-motion sequences, add music, and
download an MP4. All media processing stays in the browser.

Prioritize a small, clearly defined set of workflows and browsers over handling
every media format and device initially.

## Technical approach

- Use Canvas to compose cropped video frames, images, and camera captures into
  consistent output frames.
- Use WebCodecs for browser-native video encoding and decoding.
- Use [Mediabunny](https://mediabunny.dev/guide/introduction) for reading media,
  encoding integration, and MP4 muxing.
- Use its [AAC encoder extension](https://mediabunny.dev/guide/extensions/aac-encoder)
  when native AAC encoding is unavailable.
- Use React and TypeScript for the interface and Vite for development and static
  builds.

Canvas handles composition; WebCodecs handles codecs. Neither alone creates a
complete MP4. Browser codec support varies, so capability checks and an early
prototype are essential.

## MVP behavior

### Editing

- Add local video and image files to one ordered sequence.
- Reorder and remove items using simple controls; no complex multitrack timeline.
- Trim the beginning and end of each video.
- Crop each item using a rectangular crop control.
- Set image duration and stop-motion playback speed in frames per second.
- Preview the sequence with its crop, trims, and audio applied.
- Offer landscape and portrait 720p output presets. Preserve aspect ratio rather
  than stretching; use letterboxing where necessary.

### Stop motion

- Import image sequences or capture individual frames from a camera.
- Explicitly request camera permission and stop the camera when capture closes.
- Show a useful message if permission is denied or no camera is available.
  Camera capture requires HTTPS or localhost.

### Audio

- Preserve audio from video clips within their trimmed ranges.
- Add one optional local music track starting at the beginning of the sequence.
- Mix music with source audio; offer independent source and music volume
  controls.
- End music at the project end. If the music is shorter, leave the remainder
  without music rather than looping.
- Treat clips without audio as silent. Do not silently drop audio when decoding
  or encoding fails.

### Export

- Download a single MP4 with H.264 video and AAC audio, where supported.
- Display progress, cancellation, and actionable errors.
- Warn that export time and memory use depend on the device and project size.
- Keep the project in memory only; explain that refreshing the page loses it.

## Implementation phases

### 1. Validate the risky path first

Before building the full editor, make a minimal proof of concept that:

1. Reads two short videos with audio and one image.
2. Trims and crops a video, combines the sequence, and mixes in music.
3. Exports a downloadable H.264/AAC MP4.
4. Opens the resulting file in a normal media player and checks audio
   synchronization.
5. Tests camera capture and reports codec capabilities in the target browser.

**Decision gate:** If this cannot work reliably in a current desktop Chromium
browser using the unmodified libraries, report the limitation before building
the rest of the UI. Do not substitute silent video or a different output format
without agreement.

### 2. Establish the project

- Scaffold React, TypeScript, and Vite with a committed lockfile.
- Add a small test setup and static production build.
- Choose current supported, patched dependency versions at implementation time.
- Document startup, build, browser requirements, privacy, and known limitations.

### 3. Build the project model and editor

- Represent the project as an ordered list of media items with trims, crop,
  duration, and source references.
- Implement file validation, thumbnails, reorder/remove controls, and the 720p
  presets.
- Build a simple preview that uses the same timing and crop rules as export.
- Add camera capture and image-sequence timing.

### 4. Implement export

- Decode source frames and audio, apply trims and crops, and compose frames with
  Canvas.
- Mix source audio and music on the project timeline; encode and mux through
  Mediabunny.
- Probe the actual input decoders and selected output encoder configuration
  before export.
- Process incrementally, honor encoder backpressure, and release media resources
  on completion, cancellation, or error.
- Start with an in-memory download for simplicity; document that large exports
  can exhaust memory.

### 5. Verify and release

- Run automated tests for timeline calculations, trimming boundaries, crop
  geometry, image timing, audio placement, and error states.
- Run browser end-to-end tests that export and inspect a real MP4: duration,
  dimensions, frame order, audio presence, and synchronization.
- Manually test camera permission, capture, preview, export, cancellation, and
  download on the supported browser/device combination.
- Deploy the static build over HTTPS. Static hosting may be free depending on
  the provider and usage; no processing server is required.

## Security and dependency policy

- Use a supported, patched Node.js LTS release. On December 21, 2026, the local
  version was verified as 26.15.1. Node 26 releases earlier than 26.15.1 are
  affected by a critical vulnerability; see the
  [Node advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability).
- Use the latest supported, patched Vite release; review
  [Vite advisories](https://github.com/vitejs/vite/security/advisories) and run
  dependency audits. Bind the development server to localhost rather than
  exposing it unnecessarily.
- Keep media and camera data local; do not add uploads, analytics, or third-party
  media requests.
- Use libraries as published and document their licenses and caveats.
  Mediabunny is MPL-2.0; review the AAC extension's bundled dependencies and
  notices before release.
- Recheck advisories and versions at implementation time rather than treating
  current versions as permanently safe.

## Acceptance criteria

The MVP is ready when a user can, in the supported desktop browser:

1. Combine two videos and an image, reorder them, and preview the result.
2. Trim and crop a video and see the same result in the export.
3. Capture several camera frames and export them at the selected stop-motion
   speed.
4. Export an MP4 with audible source audio and added music, correctly
   synchronized.
5. Receive clear errors for unsupported media, codecs, camera access, or failed
   exports.
6. Complete these workflows without media leaving the browser.

## Deferred

- Broad cross-browser and real-device guarantees. The interface itself is
  mobile-first.
- Additional export formats, transitions, and text overlays.
- Multiple music tracks and advanced timeline editing.
- Cloud storage, saved projects, and collaboration.
- Streaming large exports to disk.

## Indicative effort

Approximately 5-10 working days, with the initial proof of concept determining
whether codec or audio limitations change that estimate.
