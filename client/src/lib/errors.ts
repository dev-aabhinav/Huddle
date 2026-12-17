import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';
import type { ApiErrorBody } from '../api/types';

/** Friendlier wording for a few server codes; everything else uses the server's message. */
const MESSAGES: Record<string, string> = {
  MEDIA_NOT_CONFIGURED: 'Image uploads are not set up on this server yet.',
  RATE_LIMITED: 'Too many attempts. Please wait a few minutes and try again.',
  FILE_TOO_LARGE: 'That image is too large (5 MB maximum).',
  UNSUPPORTED_IMAGE_TYPE: 'Please choose a JPEG, PNG or WebP image.',
};

function isApiErrorBody(data: unknown): data is ApiErrorBody {
  return typeof data === 'object' && data !== null && 'error' in data;
}

/** The server's error code, if the error came from our API. */
export function errorCode(error: FetchBaseQueryError | SerializedError | undefined): string | null {
  if (error && 'status' in error && isApiErrorBody(error.data)) return error.data.error.code;
  return null;
}

/** One human-readable sentence for any RTK Query error. */
export function errorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return '';
  if ('status' in error) {
    if (isApiErrorBody(error.data)) {
      const { code, message, details } = error.data.error;
      if (MESSAGES[code]) return MESSAGES[code];
      // Validation errors: show the first field problem, e.g. "password: Too short".
      if (details?.[0]) return `${details[0].path}: ${details[0].message}`;
      return message;
    }
    if (error.status === 'FETCH_ERROR') return 'Cannot reach the server. Check your connection.';
  }
  return 'Something went wrong. Please try again.';
}
