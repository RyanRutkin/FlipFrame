# Layered editor implementation plan

## Goals

- Replace the current vertical editor with a dark, mobile-friendly workspace:
  a horizontal multi-track timeline, a scrollable inspector, and a persistent
  export footer. Keep media on the user's device.
- Support simultaneous video/image and audio tracks. Video track controls set
  opacity, scale, and position; audio track controls set volume.
- Resize visual clips by dragging their right edge. Reveal available footage,
  then hold the last frame if a video is extended past its source. Ripple later
  clips on the same track. Extending an image holds it longer.
- Import a video's audio as an independently editable audio clip. Audio clip
  stretching changes duration while preserving pitch; provide separate pitch
  and speed controls. If audio outlasts the visuals, hold the final composite.
- Provide whole-clip and selected-range copy, cut, paste, and delete. The
  inspector exposes the selected clip's range, crop, speed, and relevant audio
  settings. Preserve the existing camera, stop-motion, rendering, and download
  workflows.

## Implementation

1. Define a typed project model for tracks, independent clips,
   placement, source ranges, transforms, and selection. Implement and test
   resizing, slicing, ripple edits, clipboard operations, and project duration.
2. Extend media inspection and export to composite video tracks in order and mix
   independently editable audio tracks. Use an established, unmodified
   pitch-preserving audio processor, including its distribution notices. Keep
   cancellation, error reporting, chunked mixing, and MP4 compatibility.
3. Build the dark workspace around the model: track management, horizontal
   scrolling, touch-accessible clip edge handles, selection and editing tools,
   inspector, camera controls, preview, and sticky export controls. Make all
   drag operations usable with keyboard or numeric controls as well.
4. Add focused model and browser tests covering ripple editing, selected ranges,
   layered export, audio duration/pitch, and mobile interactions. Run the
   existing relevant tests, build, and lint; manually inspect desktop and mobile
   layouts and report device-specific testing still needed.
5. Update usage instructions, third-party notices, and the development journey.
   Do not deploy or change GitHub Actions as part of this work.

## Constraints and risks

- Processing multiple tracks and time-stretched audio can be memory- and
  CPU-intensive, especially on phones. Surface unsupported codecs, resource
  failures, and cancellation rather than producing a misleading export.
- Audio and video tracks are independent after import; editing one does not
  implicitly modify the other. The output ends at the last track end.
- Clip edits ripple only later clips on the edited track, not unrelated tracks.
  Higher video tracks are composited above lower tracks.
- Existing project state is in-memory only, so no migration of persisted
  projects is required.
