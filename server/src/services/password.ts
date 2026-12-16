import argon2 from 'argon2';
import { randomToken } from '../lib/crypto.js';

/**
 * Hash a password with argon2id (ADR 0012). The library picks a random salt and stores it,
 * together with the cost parameters, inside the returned string:
 *   $argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>
 * argon2.hash is async: the heavy work runs on libuv's thread pool, not on the event loop,
 * so other requests keep being served while a password is hashed.
 */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

/** Re-hash the attempt with the salt/parameters stored in `hash` and compare. */
export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}

let dummyHash: Promise<string> | undefined;

/**
 * Login for an email that does not exist must take as long as login with a wrong password.
 * Otherwise an attacker could tell which emails have accounts by timing the response
 * (no user = fast reply, user = ~tens of ms of argon2). We verify against this throwaway hash,
 * computed once and reused (`??=` assigns only if dummyHash is still undefined).
 */
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomToken());
  return dummyHash;
}
