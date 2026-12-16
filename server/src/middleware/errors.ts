import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

/**
 * Runs when no route matched. It is registered AFTER all routes, so Express only reaches it
 * if nothing earlier sent a response. Returns JSON (not Express's default HTML page)
 * because every client of this API expects JSON.
 */
export const notFound: RequestHandler = (req, res) => {
  res
    .status(404)
    .json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};

/** Errors thrown by express.json() carry an HTTP status and a "type" string. */
function isBodyParserError(err: unknown): err is { status: number; type: string } {
  return typeof err === 'object' && err !== null && 'type' in err && 'status' in err;
}

/**
 * The last-resort error handler. Express recognises an error handler by its FOUR parameters
 * (err, req, res, next); `_next` must stay in the signature even though it is unused
 * (the "_" prefix tells ESLint the parameter is intentionally unused).
 *
 * In Express 5, an async route handler that throws or returns a rejected promise is forwarded
 * here automatically (Express 4 needed a try/catch or a wrapper in every async route).
 *
 * Expected errors (AppError, invalid input, bad JSON) get their own status and a safe message.
 * Anything else is a bug: logged in full on the server, answered with a generic 500, because
 * error messages and stack traces can leak internals (file paths, query details).
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Some fields are invalid',
        // Field-level messages, e.g. { path: "email", message: "Invalid email" }, for the form UI.
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }
  if (isBodyParserError(err) && err.type === 'entity.parse.failed') {
    res
      .status(400)
      .json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    return;
  }
  if (isBodyParserError(err) && err.type === 'entity.too.large') {
    res
      .status(413)
      .json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
    return;
  }

  if (err instanceof MulterError) {
    // multer stops reading the upload as soon as a limit is crossed.
    const [status, code, message] =
      err.code === 'LIMIT_FILE_SIZE'
        ? [413, 'FILE_TOO_LARGE', 'Each image must be 5 MB or smaller']
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
          ? [400, 'TOO_MANY_FILES', 'Too many files, or a file in an unexpected field']
          : [400, 'INVALID_UPLOAD', 'Invalid upload'];
    res.status(status).json({ error: { code, message } });
    return;
  }

  // req.log is the per-request logger added by pino-http (includes a request id).
  req.log.error({ err }, 'unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
};
