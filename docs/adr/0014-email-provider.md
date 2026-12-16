# 0014. Pluggable email sender; Brevo free tier in production

- Status: Proposed (owner approval needed before creating a Brevo account, M8)
- Date: 2026-12-16

## Context

Sign-up verification and password reset send a one-time code by email. Development and CI must not
send real email. Pricing and limits checked 2026-12-16:

- **Resend:** free 3,000 emails/month, 100/day; sending to arbitrary recipients needs a verified domain.
- **Brevo:** free 300 emails/day, no time limit, API and SMTP included; free emails carry Brevo branding.
- **Gmail SMTP:** free, but needs an app password on a personal account, low daily limits, and
  messages from a personal Gmail look like spam to many providers.

## Decision

- Define a small `EmailSender` interface with two implementations:
  - `ConsoleEmailSender` (development and tests): logs the email and keeps it in an in-memory outbox
    that tests read to get the OTP.
  - `BrevoEmailSender` (production): calls Brevo's transactional email HTTP API.
- Pick the implementation from `EMAIL_PROVIDER` (`console` | `brevo`).
- Prefer **Brevo** because the project has no custom domain; if a domain is bought later, Resend
  is a drop-in alternative behind the same interface.

## Alternatives considered

- **Resend.** Rejected for now: needs a verified domain to email arbitrary users.
- **Gmail SMTP via Nodemailer.** Rejected: ties the app to a personal account's credentials and
  daily limits, and deliverability is poor.
- **No email verification.** Rejected: required by the brief, and it stops sign-ups with other
  people's email addresses.

## Consequences

- One more outside account and secret (`BREVO_API_KEY`), plus a verified sender address.
- 300/day is far above demo needs; OTP requests are rate-limited per email and per IP anyway.
- Brevo's sender verification steps are confirmed with the owner in M8 before deployment.

## How I would explain this in an interview

"Email is behind a small interface: a console sender in dev and tests, where tests read the OTP from
an in-memory outbox, and Brevo's API in production because its free tier works without owning a
domain. Swapping providers is one new class, not a change across the codebase."
