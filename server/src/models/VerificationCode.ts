import { Schema, model } from 'mongoose';

/** What a code is for. A code issued for one purpose can never be used for the other. */
export const CODE_PURPOSES = ['verify_email', 'reset_password'] as const;
export type CodePurpose = (typeof CODE_PURPOSES)[number];

/**
 * A 6-digit one-time code sent by email. Stored as an HMAC, never in plain text.
 */
const verificationCodeSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  purpose: { type: String, enum: CODE_PURPOSES, required: true },
  codeHash: { type: String, required: true },
  // Wrong guesses so far. After MAX_CODE_ATTEMPTS the code is dead, so guessing 1 of 1,000,000
  // codes has at most a 5 in 1,000,000 chance per code issued.
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});

// At most one live code per user and purpose: requesting a new code REPLACES the old one
// (upsert in services/codes.ts), so old codes stop working.
verificationCodeSchema.index({ user: 1, purpose: 1 }, { unique: true });
// Cleanup only. MongoDB's TTL task runs about once a minute, so an expired code can still exist
// for up to ~60 seconds; services/codes.ts therefore also checks expiresAt itself.
verificationCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const VerificationCode = model('VerificationCode', verificationCodeSchema);
