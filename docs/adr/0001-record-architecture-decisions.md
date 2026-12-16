# 0001. Record architecture decisions

- Status: Accepted
- Date: 2026-12-16

## Context

Huddle makes many technology choices (database, real-time transport, auth design, hosting).
Months later, "why did we do it this way?" is hard to answer from code alone, and every choice
must be defensible in a code review or interview.

## Decision

Record every significant decision as a short Markdown ADR in `docs/adr/`, numbered `NNNN-title.md`,
with: context, decision, alternatives considered, why each was rejected, consequences, and a
2–3 sentence interview explanation. ADRs are not edited to change history; a new ADR supersedes an
old one.

## Alternatives considered

- **No written record (decisions live in people's heads and commit messages).** Rejected: commit
  messages describe _what_ changed, not which alternatives were weighed.
- **A wiki or Notion page.** Rejected: it drifts away from the code. ADRs in the repo are reviewed
  and versioned together with the code they describe.
- **One big DESIGN.md.** Rejected: hard to see when and why a single decision changed.
  `docs/ARCHITECTURE.md` still gives the overall picture and links to the ADRs.

## Consequences

- A small writing cost per decision.
- New contributors (and interviewers) can read the reasoning in order.

## How I would explain this in an interview

"I kept Architecture Decision Records in the repo: one short file per decision with the
alternatives I rejected and why. It forced me to justify each choice up front, and it means the
reasoning is versioned right next to the code."
