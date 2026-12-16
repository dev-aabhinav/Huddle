/**
 * Checks that the feed query is served by the { author, createdAt, _id } index without an
 * in-memory sort. Synthetic data: 50 authors x 40 posts; the feed asks for 20 of those authors.
 * Run with a local MongoDB (docker compose up -d mongo):
 *   npx tsx bench/feed-query-plan.mts
 * Uses its own throwaway database, dropped at the end.
 */
import { Post } from '../server/src/models/Post.js';

const mongoose = Post.base;
const url = process.env.MONGO_URL_BENCH ?? 'mongodb://localhost:27017/huddle_bench_feed_plan';

await mongoose.connect(url);
await mongoose.connection.dropDatabase();
await Post.syncIndexes();

const authors = Array.from({ length: 50 }, () => new mongoose.Types.ObjectId());
await Post.insertMany(
  Array.from({ length: 2000 }, (_, i) => ({ author: authors[i % 50], text: `post ${i}` })),
);

const limit = 20;
// Same shape as services/posts.ts → feed(): authors in a list, newest first, limit + 1.
const plan = (await Post.find({ author: { $in: authors.slice(0, 20) } })
  .sort({ createdAt: -1, _id: -1 })
  .limit(limit + 1)
  .explain('executionStats')) as unknown as {
  queryPlanner: { winningPlan: Record<string, unknown> };
  executionStats: { nReturned: number; totalKeysExamined: number; totalDocsExamined: number };
};

const stages: string[] = [];
function walk(stage: Record<string, unknown> | undefined): void {
  if (!stage) return;
  stages.push(String(stage.stage));
  walk(stage.inputStage as Record<string, unknown> | undefined);
  for (const s of (stage.inputStages as Record<string, unknown>[] | undefined) ?? []) walk(s);
}
const winning = plan.queryPlanner.winningPlan;
walk((winning.queryPlan as Record<string, unknown> | undefined) ?? winning);

const unique = [...new Set(stages)];
console.log(`MongoDB server: ${(await mongoose.connection.db!.admin().serverInfo()).version}`);
console.log(`plan stages: ${unique.join(' > ')}`);
console.log(`in-memory SORT stage: ${unique.includes('SORT') ? 'yes' : 'no'}`);
console.log(`posts in collection: 2000; matching authors: 20 (800 posts)`);
console.log(`returned: ${plan.executionStats.nReturned}`);
console.log(`index keys examined: ${plan.executionStats.totalKeysExamined}`);
console.log(`documents examined: ${plan.executionStats.totalDocsExamined}`);

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
