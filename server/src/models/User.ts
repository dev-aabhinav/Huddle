import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/** How long an account may stay unverified before MongoDB deletes it (see the TTL index below). */
export const UNVERIFIED_ACCOUNT_TTL_MS = 24 * 60 * 60 * 1000;

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    // lowercase: true stores "Alice_1" as "alice_1", so uniqueness is case-insensitive.
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // select: false means queries do NOT return this field unless asked for with
    // .select('+passwordHash'). The hash can then never leak by accident in an API response.
    passwordHash: { type: String, required: true, select: false },
    emailVerified: { type: Boolean, default: false },
    passwordChangedAt: { type: Date },
    // Set only while the account is unverified; removed ($unset) on verification.
    unverifiedExpiresAt: { type: Date },
  },
  // timestamps: true adds createdAt and updatedAt and keeps them up to date automatically.
  { timestamps: true },
);

// TTL ("time to live") index: MongoDB's background task deletes a document once the date in
// this field has passed (expireAfterSeconds: 0 = exactly at that date). Documents WITHOUT the
// field are never deleted, so verified users (field removed) are safe. This frees the email and
// username of sign-ups that were never verified, e.g. someone typing another person's email.
userSchema.index({ unverifiedExpiresAt: 1 }, { expireAfterSeconds: 0 });

export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;
export const User = model('User', userSchema);

/** The only shape of a user that leaves the server. Built field by field on purpose. */
export interface PublicUser {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
}

export function toPublicUser(user: UserDoc): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt.toISOString(),
  };
}
