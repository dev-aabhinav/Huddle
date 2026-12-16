import { pino, type Logger } from 'pino';

export type { Logger };

/**
 * Structured JSON logger. Each log line is a JSON object ({"level":30,"msg":"...","reqId":...}),
 * which log platforms can search and filter, unlike free-text console.log lines.
 */
export function createLogger(options: { level: string; pretty?: boolean }): Logger {
  return pino({
    level: options.level,
    // Never write credentials to logs: log files are read by more people and systems than the
    // database is. These paths are replaced with "[Redacted]".
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    // Human-readable coloured output in development only; production keeps raw JSON.
    transport: options.pretty ? { target: 'pino-pretty' } : undefined,
  });
}
