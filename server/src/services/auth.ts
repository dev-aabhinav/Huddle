import mongoose from 'mongoose';
import type { Env } from '../config/env.js';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js';
import {
  User,
  UNVERIFIED_ACCOUNT_TTL_MS,
  toPublicUser,
  type PublicUser,
  type UserDoc,
} from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { deleteUserContent } from './cleanup.js';
import { VerificationCode } from '../models/VerificationCode.js';
import type {
  ChangePasswordInput,
  LoginInput,
  ResetPasswordInput,
  SignupInput,
  VerifyEmailInput,
} from '../schemas/auth.js';
import { consumeCode, issueCode } from './codes.js';
import type { EmailMessage, EmailSender } from './email/index.js';
import { passwordResetEmail, verificationEmail } from './email/templates.js';
import type { MediaStore } from './media/index.js';
import type { Hub } from '../realtime/hub.js';
import type { ImageUrls } from './media/urls.js';
import type { Logger } from '../lib/logger.js';
import { getDummyHash, hashPassword, verifyPassword } from './password.js';
import {
  issueRefreshToken,
  revokeAllRefreshTokens,
  revokeRefreshToken,
  rotateRefreshToken,
  signAccessToken,
} from './tokens.js';

/** What a successful login returns: the access token goes in the JSON body, the refresh token in a cookie. */
export interface Session {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

const INVALID_CREDENTIALS = () =>
  unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect');
const INVALID_CODE = () => badRequest('INVALID_CODE', 'The code is wrong or has expired');

/** MongoDB's error code for a unique index violation. */
const DUPLICATE_KEY = 11000;

/**
 * All account and session logic. It knows nothing about HTTP (no req/res): routes/auth.ts
 * translates HTTP into these calls. That keeps the rules testable and reusable, e.g. by sockets.
 *
 * It is a factory: createAuthService({ env, email }) returns an object of functions that share
 * the config and email sender, without global variables.
 */
export function createAuthService(deps: {
  env: Env;
  email: EmailSender;
  images: ImageUrls;
  media: MediaStore | null;
  logger: Logger;
  /** Closes a user's open sockets when all their sessions are revoked (M5). */
  hub: Hub;
}) {
  const { env, email, images, media, logger, hub } = deps;

  /**
   * Revoke every refresh token AND close every open socket. Without the second step, a tab that
   * is already connected would keep receiving chat messages until its access token expired.
   */
  async function endAllSessions(userId: string): Promise<void> {
    await revokeAllRefreshTokens(userId);
    hub.disconnectUser(userId);
  }

  async function sendEmail(message: EmailMessage): Promise<void> {
    try {
      await email.send(message);
    } catch {
      throw new AppError(502, 'EMAIL_SEND_FAILED', 'Could not send the email, please try again');
    }
  }

  async function startSession(user: UserDoc): Promise<Session> {
    const userId = user._id.toString();
    return {
      user: toPublicUser(user, images),
      accessToken: signAccessToken(userId, env.JWT_ACCESS_SECRET),
      refreshToken: await issueRefreshToken(user._id),
    };
  }

  async function loadUser(userId: string): Promise<UserDoc> {
    const user = await User.findById(userId);
    // The access token can outlive the account by up to 15 minutes (deleted account).
    if (!user) throw unauthorized('USER_NOT_FOUND', 'Account no longer exists');
    return user;
  }

  async function loadUserWithPassword(userId: string): Promise<UserDoc> {
    const user = await User.findById(userId).select('+passwordHash');
    if (!user) throw unauthorized('USER_NOT_FOUND', 'Account no longer exists');
    return user;
  }

  return {
    /**
     * Create an unverified account and email a code. Signing up again with the same, still
     * unverified email replaces the pending account (the person may have mistyped something).
     */
    async signup(input: SignupInput): Promise<void> {
      const byEmail = await User.findOne({ email: input.email });
      if (byEmail?.emailVerified) {
        throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
      }
      const byUsername = await User.findOne({ username: input.username });
      // .equals compares ObjectIds by value; the same pending account may keep its username.
      if (byUsername && !(byEmail && byUsername._id.equals(byEmail._id))) {
        throw conflict('USERNAME_TAKEN', 'This username is taken');
      }

      const fields = {
        name: input.name,
        username: input.username,
        email: input.email,
        passwordHash: await hashPassword(input.password),
        unverifiedExpiresAt: new Date(Date.now() + UNVERIFIED_ACCOUNT_TTL_MS),
      };

      let user: UserDoc;
      try {
        user = byEmail ? await byEmail.set(fields).save() : await User.create(fields);
      } catch (err) {
        // Two sign-ups racing for the same email/username: the unique index lets only one win.
        if (err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY) {
          throw conflict('ACCOUNT_EXISTS', 'Email or username was just taken');
        }
        throw err;
      }

      const code = await issueCode(user._id, 'verify_email', env.CODE_HASH_SECRET);
      await sendEmail(verificationEmail(user.email, user.name, code));
    },

    /** Check the emailed code, mark the email verified and log the user straight in. */
    async verifyEmail(input: VerifyEmailInput): Promise<Session> {
      const user = await User.findOne({ email: input.email });
      // Same error for "no such account", "already verified" and "wrong code": the response must
      // not reveal which emails are registered.
      if (!user || user.emailVerified) throw INVALID_CODE();
      const ok = await consumeCode(user._id, 'verify_email', input.code, env.CODE_HASH_SECRET);
      if (!ok) throw INVALID_CODE();

      user.emailVerified = true;
      // Setting undefined makes Mongoose $unset the field, so the TTL index no longer applies.
      user.unverifiedExpiresAt = undefined;
      await user.save();
      return startSession(user);
    },

    /** Send a new verification code. Silent when there is nothing to send (no enumeration). */
    async resendVerification(emailAddress: string): Promise<void> {
      const user = await User.findOne({ email: emailAddress });
      if (!user || user.emailVerified) return;
      const code = await issueCode(user._id, 'verify_email', env.CODE_HASH_SECRET);
      await sendEmail(verificationEmail(user.email, user.name, code));
    },

    async login(input: LoginInput): Promise<Session> {
      const user = await User.findOne({ email: input.email }).select('+passwordHash');
      if (!user) {
        // Do the same expensive work as a real check so timing doesn't reveal the miss.
        await verifyPassword(await getDummyHash(), input.password);
        throw INVALID_CREDENTIALS();
      }
      if (!(await verifyPassword(user.passwordHash, input.password))) throw INVALID_CREDENTIALS();
      // Only reachable with the right password, so it reveals nothing to someone guessing.
      if (!user.emailVerified) {
        throw forbidden('EMAIL_NOT_VERIFIED', 'Verify your email before logging in');
      }
      return startSession(user);
    },

    /** Rotate the refresh token and mint a new access token. */
    async refresh(rawRefreshToken: string): Promise<Session> {
      const { userId, refreshToken } = await rotateRefreshToken(rawRefreshToken);
      const user = await loadUser(userId);
      return {
        user: toPublicUser(user, images),
        accessToken: signAccessToken(userId, env.JWT_ACCESS_SECRET),
        refreshToken,
      };
    },

    logout: (rawRefreshToken: string) => revokeRefreshToken(rawRefreshToken),

    logoutAll: (userId: string) => endAllSessions(userId),

    /** Always "succeeds" from the caller's point of view, whether or not the email exists. */
    async forgotPassword(emailAddress: string): Promise<void> {
      const user = await User.findOne({ email: emailAddress });
      if (!user || !user.emailVerified) return;
      const code = await issueCode(user._id, 'reset_password', env.CODE_HASH_SECRET);
      await sendEmail(passwordResetEmail(user.email, user.name, code));
    },

    /** Set a new password with an emailed code; every existing session is logged out. */
    async resetPassword(input: ResetPasswordInput): Promise<void> {
      const user = await User.findOne({ email: input.email });
      if (!user || !user.emailVerified) throw INVALID_CODE();
      const ok = await consumeCode(user._id, 'reset_password', input.code, env.CODE_HASH_SECRET);
      if (!ok) throw INVALID_CODE();

      user.passwordHash = await hashPassword(input.newPassword);
      user.passwordChangedAt = new Date();
      await user.save();
      // Whoever may have had access (the reason people reset passwords) is kicked out.
      await endAllSessions(user._id.toString());
    },

    /** Change password while logged in. Other devices are logged out; this one gets a new session. */
    async changePassword(userId: string, input: ChangePasswordInput): Promise<Session> {
      const user = await loadUserWithPassword(userId);
      if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
        // 400, not 401: a 401 would make the client think its token expired and try to refresh.
        throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      }
      user.passwordHash = await hashPassword(input.newPassword);
      user.passwordChangedAt = new Date();
      await user.save();
      // This tab's socket closes too; the web app reconnects with the new token straight away.
      await endAllSessions(userId);
      return startSession(user);
    },

    async me(userId: string): Promise<PublicUser> {
      return toPublicUser(await loadUser(userId), images);
    },

    /**
     * Permanently delete the account. Requires the password again, so a stolen (still valid)
     * access token alone cannot destroy an account. Everything they created goes too
     * (services/cleanup.ts).
     */
    async deleteAccount(userId: string, password: string): Promise<void> {
      const user = await loadUserWithPassword(userId);
      if (!(await verifyPassword(user.passwordHash, password))) {
        throw badRequest('WRONG_PASSWORD', 'Password is incorrect');
      }
      // Dependent data first, the user last: if we crash halfway, the account still exists
      // and the user can simply try again (no orphaned sessions pointing at nobody).
      await RefreshToken.deleteMany({ user: user._id });
      await VerificationCode.deleteMany({ user: user._id });
      // Posts, comments, likes, stories and their images.
      await deleteUserContent(user._id, media, logger);
      // Remove them from every friend's list, and drop requests in either direction.
      await User.updateMany({ friends: user._id }, { $pull: { friends: user._id } });
      await FriendRequest.deleteMany({ $or: [{ from: user._id }, { to: user._id }] });
      if (user.avatarPublicId && media) {
        // Best effort: a Cloudinary hiccup must not block deleting the account. The orphaned
        // image is logged so it can be removed by hand.
        await media.destroy(user.avatarPublicId).catch((err: unknown) => {
          logger.warn({ err, publicId: user.avatarPublicId }, 'could not delete avatar');
        });
      }
      await User.deleteOne({ _id: user._id });
      hub.disconnectUser(user._id.toString());
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
