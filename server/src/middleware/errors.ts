import type { ErrorRequestHandler, RequestHandler } from 'express';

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

/**
 * The last-resort error handler. Express recognises an error handler by its FOUR parameters
 * (err, req, res, next); `_next` must stay in the signature even though it is unused
 * (the "_" prefix tells ESLint the parameter is intentionally unused).
 *
 * In Express 5, an async route handler that throws or returns a rejected promise is forwarded
 * here automatically (Express 4 needed a try/catch or a wrapper in every async route).
 *
 * We never send err.message or the stack trace for unexpected errors: they can leak internals
 * (file paths, query details). They are logged on the server instead.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
};
