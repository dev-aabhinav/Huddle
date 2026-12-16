import { randomUUID } from 'node:crypto';
import { connectMongo, disconnectMongo } from '../../src/db/mongo.js';
import mongoose from 'mongoose';

/**
 * Tests use a REAL MongoDB (from docker-compose locally, a service container in CI) rather
 * than mocks, so queries, indexes and TTL behave exactly as in production.
 *
 * Each test file gets its own throwaway database with a random name, so parallel test files
 * never see each other's data, and the database is dropped when the file finishes.
 */
const BASE_URL = process.env.MONGO_URL_TEST ?? 'mongodb://localhost:27017';

export async function connectTestDb(): Promise<void> {
  const dbName = `huddle_test_${randomUUID().slice(0, 8)}`;
  await connectMongo(`${BASE_URL}/${dbName}`);
}

export async function dropTestDb(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await disconnectMongo();
}
