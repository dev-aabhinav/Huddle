import mongoose from 'mongoose';

/**
 * Open the single, shared MongoDB connection for this process.
 *
 * Mongoose keeps a connection POOL behind `mongoose.connection`; every model uses it.
 * We connect once at startup and reuse it, rather than connecting per request,
 * because opening a TCP + TLS + auth handshake to the database is slow.
 */
export async function connectMongo(url: string): Promise<typeof mongoose> {
  // strictQuery: filters on fields that are not in the schema are dropped instead of being
  // sent to MongoDB. This stops a user from querying by fields we never meant to expose.
  mongoose.set('strictQuery', true);
  return mongoose.connect(url, {
    // Give up on the initial connection after 5s, so a wrong URL fails fast at startup.
    serverSelectionTimeoutMS: 5_000,
  });
}

/** Close the connection pool (used on shutdown and at the end of tests). */
export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

/**
 * Ask the database server to answer a "ping". Used by the readiness check:
 * readyState alone can say "connected" for a moment after the server has gone away,
 * while a real round trip proves the database can answer right now.
 */
export async function pingMongo(): Promise<boolean> {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) return false;
  try {
    await db.admin().ping();
    return true;
  } catch {
    return false;
  }
}
