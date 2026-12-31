# Testing

Labrador10 has tested real banknotes, laptop camera focus and iPhone Safari.

Automated tests cover scanning, note entry, saved drafts, sign-in and submission
handling. They use made-up account data and simulated EBT responses. You can see the
results in [GitHub Actions](https://github.com/JnKamas/ebt-scanner/actions).

Release **1.5.7** changes desktop scrolling, the Settings icon and camera coverage. Preview inspection used desktop Chromium and emulated Pixel and iPhone layouts. The installed iPhone Home Screen app still needs physical-device confirmation.

Release **1.5.6** adds 32 tests covering frequent comment taps, queue and photo recovery, duplicate entries, submissions across tabs, stalled scans, location selection and incomplete hit journeys.

Release **1.5.5** names hit partners and shows the longest journeys first after submission.

Release **1.5.4** restores automatic continuation after a complete camera scan and shows browser-storage warnings inside the scanner.

Release **1.5.3** restores the production version label to the release version and keeps the view number on preview builds.

Release **1.5.2** uses the full screen for Entry and the camera in the iPhone Home Screen app and adds the mint € Home Screen icon.

Release **1.5.1** covers iPhone keyboard layout and scrolling, local queue cleanup, the €5 default denomination, and the in-app changelog.

Release **1.5.0** covers automatic queueing, preserving the previous captures while scanning the next note, editing the comment during a scan, timeout retry and dismissal, switching cameras in a test, and the iPhone keyboard layout.

Release **1.4.0** covers the single Scan entry point, automatic transition from printer code to serial number, denomination changes inside the scanner, equal-size photo tiles, straightening tilted captures, and a stable duplicate serial warning.

Release **1.3.10** covers the location fields required before scanning, code sizes matching their scan photos, direct continuation to the next note, and finishing in the queue.

Release **1.3.9** adds regression coverage for comment suggestion taps after focus
changes, comment changes immediately before queueing, and per-note comments in a
batch containing a hit.

Release **1.3.8** also covers cross-tab queue edits and sign-in changes,
delayed saves, concurrent submissions and server session-key validation.
Header version and privacy links are checked on every tab at 320px width.

Malformed insertion statuses retain notes and retry guards across reloads.
Queue-clear cancellation and confirmation are covered. Version 1.2.3 passed
57 unit tests, 48 browser tests, the TypeScript check and a production build.

Version 1.3.0 adds checks for paired code-box crops, the unified banknote list,
inline editing and cancellation, location flags, direct-to-queue scanning,
shared printer crops and recovery after local record-save failures.

Version 1.3.1 covers the timed serial preview, manual continuation and rescanning
before automatic next-note scanning, while preserving paired crops.

Version 1.3.2 covers compact cards, code sizing, removal of confirmed submitted
notes and crops, and the isolated develop demo with simulated submissions and
hit journeys. Production checks verify that the demo page is unavailable.

Version 1.3.4 adds checks for suggestion taps without a follow-up click,
address lookup timeouts and rate limiting, and more serial, printer and OCR boundaries.

Version 1.3.5 checks raw crop pixels and the detector's longest-side limit,
and camera timeout handling when reading frame pixels fails.

Version 1.3.6 covers position-based O/0 and S/5 printer OCR corrections,
including confidence limits and split text boxes.

Version 1.3.7 adds coverage for the 90% OCR confidence boundary, the scan-timeout
dialog, journey coordinate order and API entry fields, and profile-map removal.

For version 1.3.8, the maintainer confirmed sign-in works on the Frankfurt-region
preview after production EBT requests failed from the US region.
