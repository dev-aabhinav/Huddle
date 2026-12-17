import { Schema, model, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose';
import type { ImageUrls, AvatarUrls } from '../services/media/urls.js';

/** How long an account may stay unverified before MongoDB deletes it (see the TTL index below). */
export const UNVERIFIED_ACCOUNT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Friends are stored as an array of ids on BOTH users (ADR 0025). A MongoDB document is capped
 * at 16 MB; 1,000 ObjectIds take about 17 KB, so this cap keeps documents small and the array
 * cheap to load. Facebook caps friends at 5,000 for similar reasons.
 */
export const MAX_FRIENDS = 1000;

export const PRIVACY_OPTIONS = ['public', 'friends'] as const;
export type Privacy = (typeof PRIVACY_OPTIONS)[number];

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

    // --- Profile (M2) ---
    bio: { type: String, trim: true, maxlength: 160, default: '' },
    // Cloudinary public_id, not a URL: URLs are built per use with the right size (ADR 0013).
    avatarPublicId: { type: String, default: null },
    // 'public': any logged-in user sees bio and friends. 'friends': only friends do.
    privacy: { type: String, enum: PRIVACY_OPTIONS, default: 'public' },
    friends: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    // Lowercase words of the name plus the username, e.g. ["asha", "verma", "asha_v"].
    // An index on an array ("multikey index") lets a prefix search match any word.
    searchTerms: { type: [String], default: [], select: false },

    // --- Presence (M5) ---
    // When the user's last open connection closed. Shown to friends as "last seen 5 minutes ago".
    lastSeenAt: { type: Date, default: null },
  },
  // timestamps: true adds createdAt and updatedAt and keeps them up to date automatically.
  { timestamps: true },
);

// TTL ("time to live") index: MongoDB's background task deletes a document once the date in
// this field has passed (expireAfterSeconds: 0 = exactly at that date). Documents WITHOUT the
// field are never deleted, so verified users (field removed) are safe. This frees the email and
// username of sign-ups that were never verified, e.g. someone typing another person's email.
userSchema.index({ unverifiedExpiresAt: 1 }, { expireAfterSeconds: 0 });
// Prefix search: { searchTerms: /^ash/ } can walk this index instead of scanning every user.
userSchema.index({ searchTerms: 1 });
// "Who has X as a friend?" (unfriend on account deletion; friends' posts in M3).
userSchema.index({ friends: 1 });

export function buildSearchTerms(name: string, username: string): string[] {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  return [...new Set([...words, username.toLowerCase()])];
}

// "pre save" middleware: runs before every .save()/.create(). Recomputes search terms only when
// the inputs changed. (Updates done with updateOne() skip this hook, so name/username are only
// ever changed through .save().)
userSchema.pre('save', function () {
  if (this.isModified('name') || this.isModified('username')) {
    this.searchTerms = buildSearchTerms(this.name, this.username);
  }
});

export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;
export const User = model('User', userSchema);

/** The logged-in user's own account, as returned by /api/auth/* and PATCH /api/users/me. */
export interface PublicUser {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  bio: string;
  privacy: Privacy;
  avatar: AvatarUrls | null;
  friendCount: number;
  createdAt: string;
}

/** The minimum anyone can see about another user (search results, friend lists, requests). */
export interface UserSummary {
  id: string;
  name: string;
  username: string;
  avatar: AvatarUrls | null;
}

// Both are built field by field on purpose: a field added to the schema later (say, a phone
// number) never leaks into responses by accident.

export function toPublicUser(user: UserDoc, images: ImageUrls): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
    bio: user.bio,
    privacy: user.privacy,
    avatar: images.avatar(user.avatarPublicId),
    friendCount: user.friends.length,
    createdAt: user.createdAt.toISOString(),
  };
}

/** Accepts a full document or a lean/projected object with the four needed fields. */
export function toUserSummary(
  user: { _id: Types.ObjectId; name: string; username: string; avatarPublicId?: string | null },
  images: ImageUrls,
): UserSummary {
  return {
    id: user._id.toString(),
    name: user.name,
    username: user.username,
    avatar: images.avatar(user.avatarPublicId ?? null),
  };
}

/** Fields to load when only a summary is needed (smaller reads, no friends array). */
export const SUMMARY_FIELDS = 'name username avatarPublicId';
