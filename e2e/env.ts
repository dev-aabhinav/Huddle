// A database of its own, so e2e users never mix with development data.
export const E2E_MONGO_URL = process.env.E2E_MONGO_URL ?? 'mongodb://localhost:27017/huddle_e2e';
export const API_URL = 'http://localhost:4000';
