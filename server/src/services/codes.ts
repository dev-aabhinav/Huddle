import type { Types } from 'mongoose';
import { VerificationCode, type CodePurpose } from '../models/VerificationCode.js';
import { hmacSha256, randomDigits, safeEqual } from '../lib/crypto.js';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;

/**
 * Create a new 6-digit code for (user, purpose), replacing any previous one, and return it in
 * plain text so it can be emailed. Only its HMAC is stored.
 */
export async function issueCode(
  userId: Types.ObjectId | string,
  purpose: CodePurpose,
  secret: string,
): Promise<string> {
  const code = randomDigits(6);
  // upsert: update the existing (user, purpose) row, or insert one if there is none.
  // Resetting attempts here is safe because the old code is overwritten at the same time.
  await VerificationCode.updateOne(
    { user: userId, purpose },
    {
      $set: {
        codeHash: hmacSha256(secret, code),
        attempts: 0,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    },
    { upsert: true },
  );
  return code;
}

/**
 * Check a code and, if it is right, delete it (single use). Returns true only on success.
 *
 * The attempt counter is incremented BEFORE comparing, in one atomic operation whose filter
 * also requires attempts < MAX and an unexpired code. If an attacker fires 100 guesses in
 * parallel, MongoDB applies the increments one at a time and only 5 of them can match the
 * filter, so the limit cannot be raced. (Reading attempts first and incrementing later could be.)
 */
export async function consumeCode(
  userId: Types.ObjectId | string,
  purpose: CodePurpose,
  code: string,
  secret: string,
): Promise<boolean> {
  const stored = await VerificationCode.findOneAndUpdate(
    {
      user: userId,
      purpose,
      attempts: { $lt: MAX_CODE_ATTEMPTS },
      expiresAt: { $gt: new Date() },
    },
    { $inc: { attempts: 1 } },
    // Return the document AFTER the increment (the default returns the old version).
    { returnDocument: 'after' },
  );
  if (!stored || !safeEqual(stored.codeHash, hmacSha256(secret, code))) return false;

  // deletedCount is 0 if a parallel request with the same correct code deleted it first:
  // only one of them may succeed.
  const { deletedCount } = await VerificationCode.deleteOne({ _id: stored._id });
  return deletedCount === 1;
}
