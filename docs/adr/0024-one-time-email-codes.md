# 0024. Six-digit email codes for verification and password reset

- Status: Accepted
- Date: 2026-12-16

## Context

Sign-up needs email verification, and forgotten passwords need a reset path. Both prove "you can
read this inbox". Options are a link with a long token or a short code typed into the app.

## Decision

- A **6-digit numeric code** (`crypto.randomInt`), emailed, valid for **10 minutes**.
- Stored only as **HMAC-SHA256(CODE_HASH_SECRET, code)**: a plain hash of a 6-digit code could be
  reversed by trying all 1,000,000 values; the HMAC cannot be recomputed without the server secret.
- **5 attempts per code**, enforced with an atomic `findOneAndUpdate` that increments `attempts`
  only while `attempts < 5`, so parallel guesses cannot exceed the limit. Successful use deletes the
  code (single use).
- **One live code per (user, purpose)** (unique index); requesting a new one replaces the old one.
  A `verify_email` code cannot be used to reset a password.
- A **TTL index** cleans up expired codes; the service also checks `expiresAt` itself because the
  TTL monitor runs only about once a minute.
- Per-IP rate limits on endpoints that send codes (5 per 15 minutes) and that check them (10 per 15 minutes).

## Alternatives considered

- **Magic link with a long random token.** Rejected: works only on the device that opens the
  email, and email scanners that pre-fetch links can consume single-use tokens. A typed code works
  on any device and is simple to test.
- **Store the code in plain text.** Rejected: a database read (backup leak, injection) would hand
  out working reset codes.
- **Longer codes (8+ digits) without attempt limits.** Rejected: harder to type; attempt limits plus
  expiry give stronger guarantees (5 guesses of 1,000,000 = 0.0005% chance per code).

## Consequences

- One more secret (`CODE_HASH_SECRET`), validated to differ from `JWT_ACCESS_SECRET`.
- Codes are guessable in principle; the protection comes from expiry, attempt limits and rate limits together.

## How I would explain this in an interview

"Codes are 6 random digits, valid for 10 minutes, five tries each, stored as an HMAC so a database
leak can't reveal them. The attempt counter is incremented atomically before comparing, so firing
guesses in parallel can't get around the limit."
