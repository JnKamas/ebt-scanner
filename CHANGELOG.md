# Changelog

Older entries describe those versions, including features since changed or removed.

## [Unreleased]

Next version: **1.5.8**.

## [1.5.7] - 2026-12-31

- Keep desktop content above the navigation bar and match the Settings icon to the active tab color.
- Hide navigation while scanning and cover the bottom edge of the iPhone Home Screen app with the camera background.
- Update js-yaml to 4.3.3 to address excessive memory use when parsing YAML.

## [1.5.6] - 2026-12-22

- Keep printer-code reuse unchanged when tapping a frequent comment. Prevent the same tap from opening the camera.
- Retry failed queue saves, export an unsaved queue and finish interrupted photo cleanup after reopening. Remove accepted photos in batches.
- Protect submissions across tabs and account changes. Show uncertain results separately and let users choose a location for each batch.
- Point out the matching queue entry for duplicate serials and prevent invalid €500 pairings. Clear inherited codes when reuse is disabled.
- Keep partial addresses intact during sign-in and offer the full EBT address as a separate choice.
- Restart stalled recognition, distinguish overlapping serials and allow manual entry during scanner preparation. Improve camera keyboard navigation and comment validation.
- Show available hit partners and distinguish missing journey details from zero days or kilometres.
- Add 32 regression tests covering touch input, queue recovery and submission results. Update semver to 7.8.6.

## [1.5.5] - 2026-12-22

- Show hit partners in the submission headline and list hit journeys by longest elapsed time first, with available EBT maps.

## [1.5.4] - 2026-12-18

- Continue scanning automatically after both valid codes are captured, including after rescanning a printer code. Show any browser storage error inside the scanner.

## [1.5.3] - 2026-12-16

- Show only the release version in production. Keep the three-digit view number on previews.

## [1.5.2] - 2026-12-16

- Use the full screen for Entry and the camera in the iPhone Home Screen app.
- Show the app’s mint € logo on the iPhone Home Screen.
- Include a three-digit view number in the production version label.

## [1.5.1] - 2026-12-14

- Keep the iPhone Entry form aligned with the keyboard and restore normal scrolling after editing comments.
- Show only queued banknotes in Queue and remove their saved code crops when clearing the local queue.
- Preselect €5 when no denomination has been chosen.
- Open the full app changelog from About & privacy.

## [1.5.0] - 2026-12-12

- Complete camera scans are queued automatically, and the scanner starts the next banknote. The previous codes and photos stay visible until the next printer code is found.
- Review larger codes and full-width photos in matching-height cards. The printer code takes one third of the row and the serial number takes two thirds.
- Edit the comment inside the scanner. Recognition pauses while the editor is open.
- Retry the same code or close the scanner after a timeout.
- Switch cameras inside a live camera test and save a camera separately for each code.
- Find the printer-code reuse option on Entry. Settings groups camera controls, installation and local data.
- Keep the bottom navigation docked after closing the keyboard in the iPhone Home Screen app.
- Number develop previews and keep the visual demo available at its direct URL.

## [1.4.0] - 2026-12-11

- Keep both code captures side by side in one camera view. Start scanning the serial automatically after the printer code, straighten tilted code photos and show them in equal-size tiles, and change denominations with one tap.
- Put a single Scan button below the location and comment. Choose a denomination, enter codes, and queue the banknote inside the scanner.
- Keep the duplicate serial warning visible while scanning continues, including when a later frame contains no readable code.

## [1.3.10] - 2026-11-26

- Review both scan photos in scan order, with the recognized codes sized to match. Both result screens keep the actions at the bottom and omit OCR confidence scores.
- Require country, postal code, and city before opening the banknote scanner.

## [1.3.9] - 2026-11-24

- Apply comment suggestions when focus shifts during selection and keep the latest comment when adding a note to the queue.

## [1.3.8] - 2026-11-19

- Run server functions in Frankfurt so EBT account requests use a European server region.

## [1.3.7] - 2026-11-18

- Require at least 90% OCR confidence for printer codes and serial numbers.
- Show a “Scanning timed out” dialog with retry advice when the 15-second scan window expires.
- Correct hit-journey map arrows to match EBT's note page and read journey entries from the API's `step` field.
- Remove profile maps and the map-sharing notice; keep hit-note journey maps.
- Show the matching bundled flag beside the editable country in the entry location.
- Show the player's EBT account country flag beside their username in both profile cards.
- Preserve the country input's accessible label when its flag is shown.

## [1.3.6] - 2026-11-17

- Recover printer-code OCR readings with O in digit positions as 0 and S as 5, retaining format validation and the 70% confidence requirement.

## [1.3.5] - 2026-11-17

- Reduce scan delays by avoiding unnecessary enlargement of camera crops, transferring pixels directly to OCR and checking new frames sooner. Confidence and checksum checks are unchanged.
- Remove internal version-preparation and routine release-documentation entries from the public changelog and GitHub Release notes; record the release-note and development-version rules in project instructions.

## [1.3.4] - 2026-11-15

- Expand fast unit coverage for both serial checksums, printer formats and OCR corrections, confidence and fragment boundaries, field limits and server-side submission validation.
- Apply city, postcode and comment suggestions on completed taps even when the browser omits a click; retain keyboard selection.
- Give each address lookup its own timeout and explain timeouts, connection failures and rate limiting without raw abort errors.
- Reuse recently loaded EBT suggestions within the current account's entry fields.

## [1.3.2] - 2026-11-10

- Match displayed printer and serial code sizes to their photographed OCR boxes in scan results and banknote cards.
- Move Submit queue and submission notices above the banknote list.
- Remove confirmed submitted notes and their unshared code crops from this browser, including submitted history from earlier versions; rejected and uncertain notes remain queued.
- Make banknote cards more compact while preserving matching crop and code sizes.
- Keep a single timestamp in each banknote heading and show location and comment side by side.
- Fit displayed codes closely to their scanned character size while preserving natural letter and digit proportions.
- Add an isolated visual demo on develop previews with fake notes, submissions, rejections and hit journeys; production has no demo controls or accessible demo page.

## [1.3.1] - 2026-11-10

- Show the serial code and crop for the configured result duration before queuing and starting the next banknote; retain Redo scan and Continue now for both codes.
- Aligned existing settings and scanner checks with the shared result duration and serial preview.

## [1.3.0] - 2026-11-10

- Added paired OCR code-box crops saved locally per banknote, with queued and submitted notes together in one list.
- Sent complete valid scans directly to Queue for review and inline editing; optional next-note scanning skips serials already queued.
- Added in-place Save and Cancel, location flags and single-line code values with aligned crops.
- Preserved banknote records after submission, atomic record saves, retry after storage failures and shared printer crops when deleting a note.
- Cropped older preview images when opened and kept photo images out of submission requests.
- Clarified that Settings camera tests do not run recognition.
- Restricted tests to pre-main-merge checks and required successful checks on the exact release commit before publishing.
- Updated regression coverage for confirmed submission payloads and asynchronous record persistence.

## [1.2.3] - 2026-11-10

- Rejected malformed EBT insertion statuses without removing unconfirmed notes or clearing retry guards.
- Required confirmation before clearing a non-empty local queue.

## [1.2.2] - 2026-11-08

- Displayed the app version alongside About & privacy in its original header position.
- Simplified Settings and clarified that its preferences are local to the browser and device, separate from the EBT profile.

## [1.2.1] - 2026-11-08

- Prevented stale tabs from overwriting saved queues, synchronized queue and pending submission changes, and blocked concurrent submissions between tabs.
- Bound note submissions to the sign-in shown in the tab, rejecting changed sessions before contacting EBT.
- Protected session fingerprints with a private HMAC-SHA256 key; account actions fail closed if the server key is missing or malformed.
- Fixed the browser test to wait for a queued-note edit to reach storage after acquiring the cross-tab lock.
- Updated GitHub workflow actions to native Node.js 24 releases pinned to exact commits, removing the deprecated action-runtime warning.

## [1.2.0] - 2026-11-07

- Limited login attempts to 10 per IP per 10 minutes in each Vercel region, on production and previews.
- Restricted page scripts and kept local PaddleOCR processing in an isolated worker.
- Reduced optional remember-me cookies to 30 days. Default sign-in still uses a session cookie.
- Added EBT session checks on logout, with retry and explicit local-only sign-out when EBT cannot confirm it.
- Added support@eurocoins.cc as the public contact and private security-reporting address.
- Renamed the repository to JnKamas/ebt-scanner and simplified the public documentation.
- Updated About & privacy, including links to the source for the version being viewed.
- Removed offline app caching. Internet access is required; saved drafts and queued notes are preserved.

## [1.1.0] - 2026-11-07

- Added a separate development preview so changes can be tested before release.
- Added About & privacy with author credit, password/session details and backend links.
- Made the source public for transparency and shortened the documentation.
- Fixed offline caching so visiting About cannot replace the saved scanner page.
- Added version checks, changelog tracking and automatic GitHub Releases after approved main merges.
- Set the production baseline to 1.0.0 and the upcoming development version to 1.1.0.

## [1.0.0] - 2026-11-06

The existing production app, recorded as the starting point for versioned releases.
Relabeled from v0.1.0 without changing the deployed code; the original package metadata remains in that historical commit.

- Printer-first scanning with local PaddleOCR, code validation and manual entry.
- Local drafts and queue, saved locations, camera preferences and offline entry.
- EBT sign-in, batch submission, receipts, profile statistics and hit journeys.
- Session-only sign-in by default, with optional remember-me for up to six months.

[Full commit history](https://github.com/JnKamas/ebt-scanner/commits/develop/) ·
[GitHub Releases](https://github.com/JnKamas/ebt-scanner/releases)
