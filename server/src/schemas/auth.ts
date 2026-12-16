import { z } from 'zod';

// Reusable field rules. Transforms (trim, lowercase) run first, then .pipe() validates the
// cleaned value, so " Alice@Mail.com " is accepted and stored as "alice@mail.com".
export const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email('Invalid email'));

// 8 is the minimum NIST SP 800-63B allows; 128 caps the work argon2 does per request.
// No "must contain a symbol" rules: NIST advises against them (they push people to predictable patterns).
export const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

export const usernameField = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,20}$/, 'Username: 3–20 letters, digits or underscores');

export const nameField = z.string().trim().min(1, 'Name is required').max(50);

export const codeField = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');

// z.object() drops unknown keys by default, so extra fields like "emailVerified": true sent by a
// client never reach our logic (this blocks "mass assignment").
export const signupSchema = z.object({
  name: nameField,
  username: usernameField,
  email: emailField,
  password: passwordField,
});

export const verifyEmailSchema = z.object({ email: emailField, code: codeField });
export const emailOnlySchema = z.object({ email: emailField });

// Login does NOT apply the password length rules: they are for creating passwords. Rejecting
// a login with "too short" would tell an attacker something about the rules for free.
export const loginSchema = z.object({ email: emailField, password: z.string().min(1).max(128) });

export const resetPasswordSchema = z.object({
  email: emailField,
  code: codeField,
  newPassword: passwordField,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordField,
});

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(128) });

export type SignupInput = z.infer<typeof signupSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
