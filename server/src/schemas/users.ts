import { z } from 'zod';
import { PRIVACY_OPTIONS } from '../models/User.js';
import { nameField, usernameField } from './auth.js';

/** A MongoDB ObjectId in a URL. Checked up front so a bad id is a clean 400, not a database CastError (500). */
export const objectIdField = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid id');

export const paginationQuery = z.object({
  // Query string values are strings: coerce "20" to 20.
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(500).optional(),
});

export const searchQuery = paginationQuery.extend({
  q: z.string().trim().toLowerCase().min(1, 'Type something to search').max(30),
});

export const usernameParams = z.object({ username: usernameField });
export const idParams = z.object({ id: objectIdField });
export const userIdParams = z.object({ userId: objectIdField });

export const updateProfileSchema = z
  .object({
    name: nameField,
    username: usernameField,
    bio: z.string().trim().max(160),
    privacy: z.enum(PRIVACY_OPTIONS),
  })
  // PATCH = change only what is sent, so every field is optional...
  .partial()
  // ...but sending nothing at all is a client bug, so say so.
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' });

export const sendRequestSchema = z.object({ username: usernameField });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
