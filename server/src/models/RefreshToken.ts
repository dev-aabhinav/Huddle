import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * One row per refresh token ever issued (until it expires). The raw token only ever exists in
 * the user's cookie; we store its SHA-256 hash, so a database leak gives nobody a usable token.
 */
const refreshTokenSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // All tokens descending from one login share a family id. If a used token is replayed,
  // the whole family (that login session) is revoked. See services/tokens.ts.
  family: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
});

// Expired tokens are useless; let MongoDB delete them so the collection doesn't grow forever.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RefreshTokenFields = InferSchemaType<typeof refreshTokenSchema>;
export const RefreshToken = model('RefreshToken', refreshTokenSchema);
