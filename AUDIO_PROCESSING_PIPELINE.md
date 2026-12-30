# Audio Processing Pipeline

This document summarizes the real audio-processing flow used by the app for `Preview` and `Export`.

- `Bass EQ` and `Virtual Bass` are separate and independent techniques.
- `Gain` is the final master-level control.
- `Virtual Bass` is optional and only processes when it is active.
- Export uses a final protection stage to control true peak before encoding.
- True-peak oversampling follows a `4x` strategy based on the input sample rate.
  Common cases in this app are:
  - `44.1 kHz -> 176.4 kHz`
  - `48 kHz -> 192 kHz`

## Preview

Preview runs in real time through Web Audio.

- `Bass EQ` shapes the low-end on the main path.
- `Master Gain` applies the final preview level.
- `Virtual Bass` runs as a parallel branch and is mixed back into the master path.
- The final output is a single monitored signal.

```text
PREVIEW
Source
 -> Bass EQ
 -> Master Gain -----------------> Output

Source
 -> optional Virtual Bass branch
 -> Mix into Master Gain --------> Output
```

## Export

Export runs through FFmpeg and produces the final rendered file.

- Export follows the same routing as Preview, which is the reference for how the result should sound.
- `Bass EQ` shapes only the main path.
- If `Virtual Bass` is active, it is generated from the unprocessed input in a parallel branch and mixed in after `Bass EQ`.
- `Virtual Bass` filters use the Web Audio default Q (`1 dB`, or `1.122` in FFmpeg's linear scale) so both engines match.
- `Virtual Bass` saturation runs at `4x` through `aresample`. FFmpeg's own `asoftclip` oversampling lowers the level by about `5 dB`, and its `param` only accepts values up to `3`.
- `Virtual Bass` joins the main path with a fixed `4 ms` delay in both Preview and Export.
- `Gain` applies the requested master-level increase.
- `True-peak oversample (4x input sample rate)` gives the limiter a safer working stage.
- Typical export cases are `44.1 kHz -> 176.4 kHz` and `48 kHz -> 192 kHz`.
- `Limiter` controls final peak behavior before encoding.
- `Resample to output sample rate` returns the signal to the target sample rate.
- `AAC encode` can raise peaks again, so the encoded audio is measured. If it exceeds the selected true-peak target, only the audio is rendered again with a lower limiter ceiling.
- The original video stream is then copied untouched next to the processed audio. Dolby Vision videos are exported as `.mp4` because FFmpeg only writes their signalling into that container.

```text
EXPORT
Input
 -> Bass EQ
 -> Mix with optional Virtual Bass branch (taken from Input)
 -> Gain
 -> True-peak oversample (4x input sample rate)
 -> Limiter
 -> Resample to output sample rate
 -> AAC encode
 -> True-peak check (repeat from Limiter with a lower ceiling if needed)
 -> Copy original video + processed audio
```

## Functional Interpretation

- `Virtual Bass` adds perceived bass through harmonic generation, which is useful on small speakers.
- The limiter is the final protection stage before the audio is encoded into the output file.
