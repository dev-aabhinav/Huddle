import type { EmailMessage } from './types.js';

// Plain-text emails: they render everywhere, and the code is easy to find and copy.

export function verificationEmail(to: string, name: string, code: string): EmailMessage {
  return {
    to,
    subject: `${code} is your Huddle verification code`,
    text: `Hi ${name},\n\nYour Huddle verification code is ${code}.\nIt expires in 10 minutes.\n\nIf you did not sign up for Huddle, you can ignore this email.`,
  };
}

export function passwordResetEmail(to: string, name: string, code: string): EmailMessage {
  return {
    to,
    subject: `${code} is your Huddle password reset code`,
    text: `Hi ${name},\n\nYour Huddle password reset code is ${code}.\nIt expires in 10 minutes.\n\nIf you did not ask to reset your password, ignore this email; your password has not changed.`,
  };
}
