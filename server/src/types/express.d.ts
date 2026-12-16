// "Declaration merging": adds our own field to Express's Request type, so TypeScript knows
// that requireAuth (middleware/requireAuth.ts) can set req.userId for later handlers.
declare global {
  namespace Express {
    interface Request {
      /** The logged-in user's id, set by requireAuth. Undefined on public routes. */
      userId?: string;
    }
  }
}

export {};
