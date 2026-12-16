/**
 * An error we EXPECT and want to show to the client: it carries the HTTP status and a stable
 * machine-readable code (for example 409 EMAIL_TAKEN). The error handler turns it into
 * { error: { code, message } }. Any other error is treated as a bug and becomes a generic 500.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

// Small helpers so call sites read like sentences: throw unauthorized('TOKEN_INVALID', '...').
export const badRequest = (code: string, message: string) => new AppError(400, code, message);
export const unauthorized = (code: string, message: string) => new AppError(401, code, message);
export const forbidden = (code: string, message: string) => new AppError(403, code, message);
export const notFoundError = (code: string, message: string) => new AppError(404, code, message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
