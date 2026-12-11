# Ridgeway Mileage: handoff

Last updated: 2026-12-10 (moved to GitHub)

## What it is
A phone-first app for every driver with a company truck to log odometer readings. Two entries a day: odometer at the start of work, odometer at the end. It writes straight into each driver's Google Sheet in the shared drive folder **Mileage Logs** (folder id `1-VqanIE8QAw0ktQlDwBiZiEMj6vwBY7-`), one sheet per driver named `Mileage Log - NAME 2026` (Matt's is spelled `Mileage Lot - Matt 2026`; the script accepts both). `Mileage Log - Master` is the blank template and is ignored.

## How the sheets work
- Row 6 is the header: Date, In Odometer, Out Odometer, Business KM, Personal KM. Data starts at row 7.
- Business KM is a formula: Out minus In. Personal KM is a formula: this row's In minus the Out of the row directly above.
- Totals are `=SUM(D7:D161)` and `=SUM(E7:E161)` in C3 and E3.
- Because Personal KM looks at the row directly above, an empty day row in the middle breaks it for the next day. Matt's own habit is to delete unused day rows. The app does the same.

## How it is built
| Piece | Where |
|---|---|
| App (drivers use this) | https://mlieuwen-code.github.io/ridgeway-mileage/ |
| Code (public GitHub repo) | `mlieuwen-code/ridgeway-mileage`, branch `main`, served by GitHub Pages from the root |
| Backend | Apps Script project **Ridgeway Mileage** (Matt's work account), editor: https://script.google.com/home/projects/1bmaqDOMNeCP3YW2aLEDBpUS4vRET_s8Qh6vsnHrKDp3dwoDVufdzguRP/edit |
| Backend web app URL | https://script.google.com/macros/s/AKfycbxrkaKfh9SVNNrvRoE9zVN7I96DLRvmw0gVL5RRCnla4ebeLkYnfGs8_wZR89zTyXiE/exec (Version 3, Dec 10 2026) |
| Crew code | Script property `CREW_CODE` in the Apps Script project. Matt chose it. **Never put it in the repo or a doc.** Ask Matt if needed. |

- `index.html` is the whole app (CSS, HTML, plain JS, no build step). It POSTs `{action, code, ...}` as text/plain JSON to the backend URL. Actions: `drivers`, `state`, `save`, `skip`.
- It only uses the real backend when served from `*.github.io`; anywhere else (the Claude artifact preview, a local file) it runs on a practice copy and saves nothing.
- Code screen first, then "Who's driving?". Code and name are kept in localStorage (`rm-code`, `rm-driver`) **and** written into the address as `?driver=NAME&code=CODE`, because an iPhone home-screen icon has its own storage separate from Safari. Add to Home Screen after picking the name, and the icon opens straight to that driver's log.
- Opening animation stays up until the log has loaded (`window.rmReady`, set the first time the app shows anything but its loading view): at least 2.7 s, at most 10 s; the bar pulses while it waits. The splash's own fade-out keyframe was removed so the logo stays visible while waiting.
- Header is `position:fixed` (not sticky) and the page background behind it (`html`) is navy, so newer iPhones tint the status-bar area navy instead of a grey haze. `--hh` (set from the header's height) keeps the page clear of it.
- Opening animation: `#cb-splash`, copied from the Crew Board with the pill changed to MILEAGE. Plays once per app launch (sessionStorage `rmSplashSeen`), about 2.8 s, tap to skip, and replays once right after a phone enters the crew code (`playSplash()`).
- `sw.js` is a service worker that fetches the app's own files from the network first (no cache) and falls back to the saved copy with no signal, so changes show on the next open instead of waiting out GitHub's 10-minute cache. Bump `CACHE` only if the saved copies need clearing.
- Home-screen bits: `manifest.webmanifest`, `mileage-icon-180/192/512.png` (RA logo with MILEAGE under it), apple-mobile-web-app meta tags, safe-area padding.
- `apps-script/Code.gs` in the repo is a copy of the backend. **The real one lives in the Apps Script editor; keep the copy in sync.**
- Backend (`Code.gs`): `doPost` checks the crew code (8 wrong tries locks it for 15 minutes), then calls `drivers_`, `stateOf_`, `save_`, `skip_`. All are private (trailing underscore) so nothing can call them except through `doPost`. `doGet` now shows a "Ridgeway Mileage has moved" page with a button to the GitHub app, so the old Google link still lands people in the right place.
- The Apps Script project still has an `Index.html` file from the first version. Nothing uses it any more.
- The app only types into the Date, In Odometer and Out Odometer columns. The sheet's formulas do the math. Sheets with typed numbers instead of formulas get the numbers typed in.
- Each phone picks its driver once. Catch-up: weekdays in the last 14 days with a missing start or end are listed, oldest first. "Skip this day" removes that day's empty row (km then land in Personal KM on the next start reading). A day with a start but no end can be set to "No work driving" (end = start). Skips are remembered in script properties (`skip:NAME`).
- Empty day rows older than 14 days, in the middle of a log, are removed on the next save for the same reason.
- A day missing from the sheet (a Saturday, or a skipped day entered later) gets a row inserted in date order with the formulas re-linked.
- Checks: end not below start, a reading not below the one before it or above a later one. Jumps over 500 km (start) or 800 km (end) need a second tap.

## How changes go live
- **Page:** edit `index.html`, commit, push to `main`. Pages updates in about a minute. There is no preview copy yet.
- **Backend:** paste the new `Code.gs` into the Apps Script editor (earlier sessions set the Monaco model's value from an uploaded file), save, then Deploy > Manage deployments > pencil > Version: New version > Deploy. That keeps the same URL. A "New deployment" makes a different URL and breaks the app. Copy the file into `apps-script/Code.gs` in the repo too.

## Status
- Live on GitHub since Dec 10, 2026. Crew Board look (RA logo, Lexend, Ridgeway light and night colours).
- Checked Dec 10: the GitHub page reaches the backend and the code check refuses a wrong code; the old Google link shows the "moved" page.
- **Not yet done through the app:** a real save into a sheet. Matt's first save is the first live write test. The other drivers' sheets are untested (Jordan's uses text dates like "Sept 17"; Joel, John and Josh are almost empty).
- Matt's iPhone Shortcuts automations (arrive at the shop 5–9 AM, leave 2–7 PM) were given the old Google link. They still work through the "moved" page, but pointing them at the GitHub link with `?driver=Matt&code=…` skips that step.

## Rules
- Matt is not a developer: explain in shop terms. He likes to see it first, then says "push it".
