import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, signupAndVerify } from './helpers/app.js';
import { FakeMediaStore, fakePng } from './helpers/fakeMedia.js';
import { auth, befriend, type Session } from './helpers/social.js';
import { Story } from '../src/models/Story.js';
import { MAX_ACTIVE_STORIES, sweepExpiredStories } from '../src/services/stories.js';
import { createLogger } from '../src/lib/logger.js';

const t = createTestApp();
const { app } = t;
const media = t.media as FakeMediaStore;
const silent = createLogger({ level: 'silent' });

beforeAll(connectTestDb);
afterAll(dropTestDb);

const postStory = (s: Session, caption = '') =>
  request(app)
    .post('/api/stories')
    .set(auth(s))
    .field('caption', caption)
    .attach('image', fakePng(), 's.png');

describe('stories', () => {
  it('creates a story that expires in 24 hours, with a portrait-sized image URL', async () => {
    const me = await signupAndVerify(t);
    const before = Date.now();
    const res = await postStory(me, 'sunset');
    expect(res.status).toBe(201);
    expect(res.body.story).toMatchObject({ caption: 'sunset', seen: true, viewCount: 0 });
    expect(res.body.story.image).toContain('/c_limit,w_1080,h_1920,f_auto,q_auto/huddle/stories/');
    const ttl = new Date(res.body.story.expiresAt).getTime() - before;
    expect(ttl).toBeGreaterThan(24 * 3600_000 - 5000);
    expect(ttl).toBeLessThanOrEqual(24 * 3600_000 + 5000);
  });

  it('only friends see a story, whatever the privacy setting', async () => {
    const author = await signupAndVerify(t);
    const friend = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    await befriend(t, author, friend);
    const storyId = (await postStory(author)).body.story.id;

    const friendTray = await request(app).get('/api/stories').set(auth(friend));
    expect(friendTray.body.items[0].user.id).toBe(author.user.id);
    const strangerTray = await request(app).get('/api/stories').set(auth(stranger));
    expect(strangerTray.body.items).toEqual([]);
    expect(
      (await request(app).post(`/api/stories/${storyId}/view`).set(auth(stranger))).status,
    ).toBe(404);
  });

  it('tracks views; only the author sees who viewed; the tray orders mine, unseen, seen', async () => {
    const me = await signupAndVerify(t);
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    await befriend(t, me, a);
    await befriend(t, me, b);
    const aStory = (await postStory(a)).body.story.id;
    await postStory(b);
    await postStory(me);

    // View a's story twice: still one viewer.
    await request(app).post(`/api/stories/${aStory}/view`).set(auth(me));
    await request(app).post(`/api/stories/${aStory}/view`).set(auth(me));

    const tray = await request(app).get('/api/stories').set(auth(me));
    expect(tray.body.items.map((g: { user: { id: string } }) => g.user.id)).toEqual([
      me.user.id,
      b.user.id,
      a.user.id,
    ]);
    expect(tray.body.items[2].allSeen).toBe(true);
    expect(tray.body.items[1].stories[0]).not.toHaveProperty('viewCount');

    const viewers = await request(app).get(`/api/stories/${aStory}/viewers`).set(auth(a));
    expect(viewers.body.items.map((u: { id: string }) => u.id)).toEqual([me.user.id]);
    expect((await request(app).get(`/api/stories/${aStory}/viewers`).set(auth(me))).status).toBe(
      404,
    );
  });

  it('hides expired stories immediately, before any cleanup runs', async () => {
    const me = await signupAndVerify(t);
    const id = (await postStory(me)).body.story.id;
    await Story.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 1000) });
    const tray = await request(app).get('/api/stories').set(auth(me));
    expect(tray.body.items).toEqual([]);
  });

  it('the sweeper deletes expired stories and their images, exactly once across parallel runs', async () => {
    const me = await signupAndVerify(t);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push((await postStory(me)).body.story.id);
    const live = (await postStory(me)).body.story.id;
    await Story.updateMany({ _id: { $in: ids } }, { expiresAt: new Date(Date.now() - 1000) });
    // Other tests in this file may have left expired stories too: the sweeper takes them all.
    const expired = await Story.find({ expiresAt: { $lte: new Date() } });
    const images = expired.map((s) => s.imagePublicId);
    const destroyedBefore = media.destroyed.length;

    // Two "instances" sweeping at the same moment.
    const [n1, n2] = await Promise.all([
      sweepExpiredStories(media, silent),
      sweepExpiredStories(media, silent),
    ]);
    expect(n1 + n2).toBe(expired.length);
    expect(await Story.countDocuments({ _id: { $in: ids } })).toBe(0);
    expect(media.destroyed.slice(destroyedBefore).sort()).toEqual(images.sort());
    expect(await Story.exists({ _id: live })).not.toBeNull();
  });

  it('caps active stories per user', async () => {
    const me = await signupAndVerify(t);
    await Story.insertMany(
      Array.from({ length: MAX_ACTIVE_STORIES }, (_, i) => ({
        author: me.user.id,
        imagePublicId: `x/${i}`,
        expiresAt: new Date(Date.now() + 3600_000),
      })),
    );
    const res = await postStory(me);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STORY_LIMIT');
  });

  it('the author can delete a story (image too); others get 404', async () => {
    const me = await signupAndVerify(t);
    const friend = await signupAndVerify(t);
    await befriend(t, me, friend);
    const id = (await postStory(me)).body.story.id;
    const publicId = (await Story.findById(id))!.imagePublicId;
    expect((await request(app).delete(`/api/stories/${id}`).set(auth(friend))).status).toBe(404);
    expect((await request(app).delete(`/api/stories/${id}`).set(auth(me))).status).toBe(204);
    expect(media.destroyed).toContain(publicId);
  });

  it('requires an image (400) and answers 503 without Cloudinary', async () => {
    const me = await signupAndVerify(t);
    expect((await request(app).post('/api/stories').set(auth(me))).status).toBe(400);
    const bare = createTestApp({ media: null });
    const u = await signupAndVerify(bare);
    const res = await request(bare.app)
      .post('/api/stories')
      .set(auth(u))
      .attach('image', fakePng(), 's.png');
    expect(res.status).toBe(503);
  });
});
