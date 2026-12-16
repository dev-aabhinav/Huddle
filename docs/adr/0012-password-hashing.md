# 0012. argon2id for password hashing

- Status: Accepted
- Date: 2026-12-16

## Context

Passwords must never be stored in plain text or with a fast hash (SHA-256): if the database leaks,
an attacker with a GPU can try billions of fast hashes per second.

## Decision

Hash passwords with **argon2id** using the `argon2` npm package (prebuilt native binaries), with the
library's defaults (memory-hard: 64 MiB, 3 iterations, parallelism 4). Each hash embeds its own
random salt and parameters, so parameters can be raised later and old hashes still verify.
OTP codes and password-reset tokens are also stored only as hashes.

## Alternatives considered

- **bcrypt.** Rejected (narrowly): battle-tested and fine, but it is CPU-hard only (cheap to attack
  with GPUs/ASICs compared with a memory-hard function) and silently truncates passwords longer
  than 72 bytes. OWASP's Password Storage Cheat Sheet lists argon2id first.
- **scrypt (built into Node's crypto).** Rejected: memory-hard and dependency-free, a good option,
  but argon2id is the more current recommendation and its encoded hash format includes the parameters.
- **PBKDF2.** Rejected: not memory-hard; mainly recommended where FIPS compliance is required.

## Consequences

- Native module: Docker images must use a base with a matching prebuilt binary (Debian slim is
  fine). CI covers this.
- Hashing takes tens of milliseconds and real memory on purpose; this is one more reason login is
  rate-limited (M1). The exact cost on our hardware will be measured, not assumed.

## How I would explain this in an interview

"argon2id, because it is memory-hard: each guess needs a lot of RAM, which kills GPU cracking
throughput. bcrypt would be acceptable, but it only costs CPU and truncates at 72 bytes. The salt
and parameters live inside the hash string, so I can raise the cost later without breaking old logins."
