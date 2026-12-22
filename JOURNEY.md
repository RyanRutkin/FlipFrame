# Development journey

## MVP implementation

- Starting point: a browser media-pipeline proof with passing Chrome tests. It
  supports only a fixed sequence, not an editor.
- The integrated VS Code browser previously advertised AAC encoding but could
  not decode AAC due to product policy. Standalone Chrome worked. When checking
  codec support, test real encoding and decoding in the target browser instead
  of relying on capability probes alone.
- The previous test server left a child process running after its wrapper was
  stopped. Use the test runner's managed server and check for leftover processes
  rather than starting duplicate servers.
- Keep the MVP test-first but focused: cover timeline and crop boundaries and
  one representative end-to-end export instead of building a large test suite.
- Keep temporary files and browser profiles inside this repository during this
  unattended run. Do not deploy or make changes to other repositories.
- Chrome rejected a Playwright launch after all Windows profile variables were
  redirected to repository-local paths. Keeping the registered Windows
  `USERPROFILE` while redirecting `TEMP`, `TMP`, `APPDATA`, and `LOCALAPPDATA`
  allowed Chrome to start with a repository-local Playwright profile. Avoid
  changing the registered profile variable in future Windows test runs.
- A focused test exposed stop-motion timing drift: rounding every 12-fps
  image independently to the 30-fps output produced 10 fps. Quantize
  cumulative frame boundaries instead, and test the total duration.
- A fixed proof was replaced with an editable, mobile-first sequence. Preview
  and download use the same MP4 render, so visual and audio output match.
- Chrome tests now cover a stitched, trimmed, cropped and mixed export, image-only
  portrait output, cancellation, and a simulated camera. A physical camera,
  actual mobile device, and a separate desktop media player remain manual
  checks; do not mistake simulated tests for device certification.
- Audio is mixed in one-second chunks to avoid holding the entire decoded
  soundtrack in memory. The final MP4 remains in memory. Vite reports a large
  bundle warning; the optional AAC encoder is already lazy-loaded.
- Before public deployment, review the AAC extension's FFmpeg LGPL notices,
  source availability, and other redistribution obligations. Static hosting
  and real-device checks were not performed during this repository-only run.
- Final local checks: the timeline tests, TypeScript production build, lint,
  four focused Chrome tests, and `npm audit` passed. Chrome used a temporary
  profile under the repository. No dependency vulnerabilities were reported at
  the time of the audit; recheck advisories before publishing.

## Layered editor

- Replaced the sequence layout with independent visual and audio tracks, a dark
  timeline, segment inspector, and fixed export controls. Track paging avoids
  vertical scrolling in the main workspace; timeline zoom makes stop-motion
  frames easier to select.
- The SoundTouchJS worklet's `processOffline` introduced leading silence in a
  focused stretch test. Switched to the unmodified SoundTouchJS core's
  documented buffered API, processing ahead and flushing its tail. Tests check
  the beginning, end, short clips, duration, and pitch; do not assume an
  offline audio API automatically compensates for streaming latency.
- Video AAC tracks can extend slightly beyond the visual stream because of
  encoder padding. Initial audio imports are limited to the visual source's
  time range so adjacent video clips do not unexpectedly create extra tracks.
  The resulting audio clips are independent and can subsequently be edited.
- Stop the temporary Vite process as well as its wrapper before running
  Playwright: on Windows the wrapper left its child alive and Vite's project
  lock blocked the test server.
- Audio clip processing now holds decoded and processed clips in memory, unlike
  the original chunk-only audio mixer. This is a deliberate current limitation;
  streaming processing and real-device testing remain future work.

## GitHub Pages

- Pages project sites use a repository subpath; a normal Vite build initially
  referenced root-level assets. Build with the base path reported by
  `configure-pages` and verify the resulting HTML and assets before deploying.
- Include the unmodified media-library license texts and source provenance in
  the published static files. Review distribution obligations and refresh the
  notices when upgrading those libraries.

## Mobile editor refinements

- Segment edits now remain drafts until validated and saved; clearing a numeric
  field no longer silently commits zero. Tests exercise partial input and audio
  speed boundaries before checking the rendered output.
- Export resolution comes from the largest timeline source, not the preview
  element. A selected orientation swaps the dimensions, and odd dimensions are
  rounded up for H.264 encoders. Large source resolutions may exceed device
  capabilities, especially on mobile.
- Camera recording uses the browser's supported recording format and requests
  microphone permission separately; the resulting video and audio are imported
  as independent tracks. The automated test uses simulated devices and does not
  replace testing on a physical phone.
- Group edits are validated before applying any track changes. Group range
  actions use the clips' common project-time overlap; group paste preserves
  timing on the original tracks and reports missing tracks or collisions.
