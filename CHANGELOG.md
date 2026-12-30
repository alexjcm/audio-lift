# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog.

## [1.1.0-beta.1] - 2026-12-29

### Added
- Preview test of `Replace Audio`: play the open video with an audio file or the audio of another video. Exporting with the new audio is not available yet.

## [1.0.3] - 2026-12-29

### Added
- iPhone and iPad show how to import the original video from the photo picker (`Options > Current`), and warn when the imported video may be a converted copy.
- `Media Analysis` now shows the video resolution.

### Changed
- The notice for long videos on mobile is shorter and no longer looks like an error.

### Fixed
- Closing the file picker with a video already open no longer shows an import error.

## [1.0.2] - 2026-12-29

### Changed
- The version is now visible on mobile under `More > Info`.
- Clarified repository conventions in `AGENTS.md`, including `kebab-case` naming for utility modules in `src/lib` and mobile-first PWA guidance.
- Standardized `src/lib` utility filenames to `kebab-case` and updated all related imports.
- iPhone and iPad exports now open the system share sheet from a `Save Video` button instead of navigating to the file viewer.
- The FFmpeg engine starts downloading when the file picker opens, shows its progress, and stays cached for one year.
- The maximum file size is now 300 MB.
- The screen stays on and the controls are locked while exporting.
- App updates no longer reload the page once an import has started.

### Fixed
- Export no longer fails when `Virtual Bass` is active with a drive above `3`.
- Export now matches the live preview: `Virtual Bass` is no longer several dB too quiet or affected by `Bass EQ`, and both use the same filter Q and delay.
- Exported audio no longer exceeds the selected true-peak target after AAC encoding.
- iPhone HDR videos keep their Dolby Vision signalling. They are exported as `.mp4`, with the original video stream untouched.
- Silent videos are labeled `Silent Audio` instead of `High Audio`.
- `Virtual Bass` preview ran at half level with mono sources.
- Slow connections no longer abort the engine download while data keeps arriving.
- Failed analyses and exports are no longer repeated with a full in-memory copy of the video.
- The export error message is cleared when exporting again.
- Removed the unused source logo from the offline precache.
- Removed deprecated `navigator.platform` usage in `src/lib/device-profile.ts` and replaced detection logic with non-deprecated signals.

### Refactored

## [1.0.0] - 2026-05-11

### Added
- Initial public release of `Audio Lift`, a Progressive Web App for adjusting and boosting video audio directly in the browser.
- Audio gain increase for video files with local export that preserves the original video stream whenever technically feasible, avoiding unnecessary video quality loss.
- Sub-bass enhancement through an independent `Bass EQ` stage with adjustable low-end range control.
- Sub-bass enhancement through an independent `Virtual Bass` stage based on harmonic excitation, designed to make low frequencies feel stronger on limited speakers.
- Local media import, analysis, preview, and export workflow powered by `FFmpeg.wasm`, without uploading files to a server.
- Loudness (`LUFS`) and true peak (`dBTP`) analysis for more reliable audio adjustments and safer exports.
- Real-time preview tools to compare `Original Signal` and `Processed Output` while adjusting processing.
- Responsive mobile slider interactions for gain, bass, and settings controls.
