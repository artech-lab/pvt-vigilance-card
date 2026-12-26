# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.1.0] - 2026-12-26

### Added

- The test opens on the full page, above the dashboard, and closes by itself at the end. If the browser does not
  support it, the test runs inside the card as before.
- Option `fullscreen_test` (default `true`), also in the visual editor. Set it to `false` to keep the test inside
  the card.
- The result screen shows the lost frames, the excluded stimuli and the refresh rate of the screen. These values are
  not saved.

### Changed

- Less drawing during the test: no glow around the number and no tap highlight; the progress bar and the time are
  updated 4 times a second and stay still while the number is visible.
- A stimulus that appears late because of a lost frame is not scored, up to 5 per test. This is decided before the
  response, never from the reaction time.

## [2.0.1] - 2026-12-26

### Removed

- `clock` layout: the row with the time and mean of the last test above the start button. The time of the last
  test is still shown by the clock hand and in the header.

## [2.0.0] - 2026-12-26

### Added

- New `clock` layout: a 24-hour clock with 12 two-hour bands built from all your tests. A longer segment
  means faster responses (length proportional to 1/RT); colors compare each band with your average and with
  the lapse threshold. It also shows your most alert and slowest band and the last test.
- History of the last 7 days, 30 days and 12 months, in a section that can be collapsed.
- Pick a band on the clock, or a day or month in the history, by touch, mouse or keyboard.
- Comparison of today's test with the average of the previous ones.
- Options `layout`, `default_period` and `history_open`, also in the visual editor.
- German localization of the card and of the visual editor.

### Changed

- The `clock` layout is the default. Set `layout: classic` to keep the 1.x card, with the score ring and the
  time-of-day chart.
- `band_start`, `band_end` and `band_size` only apply to the `classic` layout: the clock always covers
  24 hours. Existing configurations stay valid.
- The `clock` layout does not show the 0-100 score, which is still computed, saved and written to
  `score_entity` as before.
- The card is in the HACS default store: the READMEs no longer ask to add a custom repository.
- The card source is now UTF-8: translations no longer need `\uXXXX` escapes. CI checks the encoding and rejects
  invisible or bidirectional control characters. The unit tests also check that no personal data is tracked.

The test protocol, the timing and the stored history are unchanged: tests saved with 1.x appear at once.

## [1.0.0] - 2026-11-08

First public release.

### Added

- 3-minute brief Psychomotor Vigilance Test (PVT-B) with the standard protocol: random wait of 1-4 s,
  lapse threshold 355 ms, false starts below 100 ms, warm-up trials.
- Score 0-100, mean, best and worst reaction time, lapses, false starts and a short verdict.
- Persistent history stored by Home Assistant through the frontend user-data API: no helpers needed,
  shared by all devices of the same user, not affected by the recorder purge (latest 5,000 tests).
- History charts in the style of the statistics graph: last 7 days and a configurable time-of-day
  profile (`band_start`, `band_end`, `band_size`) built from all tests.
- Frame-aligned stimulus onset, hardware event timestamps and per-input latency compensation
  (`offset_touch`, `offset_mouse`, `offset_keyboard`).
- Answers by touch, mouse or keyboard (Space or Enter); the test is discarded if the page is hidden.
- Optional helpers for automations and goal cards, written in a guaranteed order:
  values, then counter, then date and time.
- One-click creation of the helpers and statistics sensors from the visual editor (administrators only),
  with fixed English names; existing helpers are reused and linked to the card.
- Statistics sensors that keep a permanent copy of every result in the long-term statistics, and an
  automatic one-time rebuild of an empty history from them.
- English and Italian localization of the card and of the visual editor.
- Warning in the browser console when two copies of the card are loaded.
- Unit tests, browser end-to-end tests, HACS validation and release workflows.

[Unreleased]: https://github.com/artech-lab/pvt-vigilance-card/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/artech-lab/pvt-vigilance-card/releases/tag/v2.1.0
[2.0.1]: https://github.com/artech-lab/pvt-vigilance-card/releases/tag/v2.0.1
[2.0.0]: https://github.com/artech-lab/pvt-vigilance-card/releases/tag/v2.0.0
[1.0.0]: https://github.com/artech-lab/pvt-vigilance-card/releases/tag/v1.0.0
