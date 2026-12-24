# Changelog

All notable changes to this project are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-24

The M1 MVP: a working, fully local study-session blocker.

### Added

- Block list: add and remove sites when no session is running. Typed addresses are cleaned up, so `https://www.facebook.com/` becomes `facebook.com`, and invalid or duplicate entries are rejected (#8).
- Start a study session with a preset of 25, 50 or 90 minutes, or a custom whole number from 5 to 240 (#9).
- Network-level blocking of listed sites and their subdomains with one `declarativeNetRequest` rule; tabs already open on a listed site are reloaded into the block when a session starts (#11).
- Session lock: no stop control, and adding, removing or starting is refused during a session, in the worker as well as the popup (#12).
- Sessions survive browser restarts and extension reloads; the block rule and end alarm are restored with the original end time (#13).
- Sessions end on time through a `chrome.alarms` alarm, even when the worker was suspended; a session that ended while Chrome was closed is cleared silently (#13).
- A live `mm:ss` countdown in the popup and a "Session complete 🎉" notification at the end (#14).
- A warning in the popup when the extension isn't allowed in Incognito windows (#15).
- Build pipeline (Vite), unit tests (vitest), end-to-end tests with the real extension in Chromium (Playwright), and CI with lint, format, typecheck, tests and a dependency audit (#5, #6, #7).

### Changed

- A failed session start is rolled back newest step first, so a saved session always keeps its block (#10).
- If ending a session fails, or the end alarm fires early, the alarm is set again, so a site can't stay blocked after the session is over (#13).

### Fixed

- Popup controls stay disabled until the worker's first answer, so an early click is no longer silently dropped (#15).
- The 1-second countdown no longer re-announces errors to screen readers, clears the invalid-field mark, or moves keyboard focus (#31).

[0.1.0]: https://github.com/mohan-1228/focus-blocker/releases/tag/v0.1.0
