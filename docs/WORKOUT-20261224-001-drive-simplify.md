# WORKOUT-20261224-001 — v193, H
Base: 7a5b07c49398a97609f8fcf45bcdf43d395a4be6 (v192). Standard release; Draft only; main and Pages not authorized.

## Gate and provisioning
Production retains the existing invited owner/account check for a v192 binding. It preserves the binding and notes bytes and resumes only under the current epoch, account, and plan. For an unenrolled browser, the old file URL field is removed. The one-link fallback hashes the already-authorized secret invite and the known existing file ID together; a single visible candidate must match this pinned digest, the authenticated account and the existing private ACL, app binding UUID, parent, checksum, v2 strong ETag and v3 version checks. No reserve or create operations in either production reconnect mode, even for incomplete bindings. Synthetic pilot functionality is unchanged.

The no-link path is implemented but **not enabled in production**: ownerConfig.enrollmentHash is null. The verification value must be generated from a trustworthy, already-verified established owner binding (Google permission ID, exact Drive file ID, private app binding UUID). Hash the UTF-8 JSON.stringify array ["geunlog-owner-enrollment-v1", accountId, fileId, bindingId] using SHA-256 lowercase hex. The actual GeunLog OAuth application's private appProperties was not available through the connected metadata interface. Do not derive this value from an unverified candidate, guess it, expose raw IDs, or use a synthetic value in production. The existing approved invite + known existing file pin is the fail-closed fallback. Full no-link activation awaits verified provisioning and review of the final candidate.

Drive API requests and GIS are initiated only on user action, scope stays drive.file. Before consent there are only read/identity operations and no binding write. For a fresh browser, the selected existing target and revision are captured before consent; the first media write still uses the same remote revision/CAS checks and requires recent valid records. New enrollment note state starts OFF. The strong owner v2 PUT and note locks apply with or without legacy invite. Prior tags and PWA contracts remain protected. Existing file ID never changes, no cloud/policy/Worker changes.

## Test
- npm test (including focused production-gate vm test)
- npm run test:mobile (including real app/synthetic GIS and Drive 320/390 UI; automatic enrollment uses a synthetic pin)
- npm run test:pwa (including actual v192 baseline SW upgrade and byte-for-byte binding + notes storage preservation)
- synthetic-only fixtures. Actual OAuth, real Drive media writes, Android installed PWA NOT_RUN; no release action.
