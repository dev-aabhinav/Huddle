import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, signupAndVerify } from './helpers/app.js';
import { FakeMediaStore, fakePng } from './helpers/fakeMedia.js';
import { MAX_IMAGE_BYTES } from '../src/middleware/upload.js';

beforeAll(connectTestDb);
afterAll(dropTestDb);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('PUT /api/users/me/avatar', () => {
  it('uploads to the media store and returns Cloudinary URLs with resize transforms', async () => {
    const t = createTestApp();
    const me = await signupAndVerify(t);
    const res = await request(t.app)
      .put('/api/users/me/avatar')
      .set(auth(me.accessToken))
      .attach('avatar', fakePng(), 'me.png');

    expect(res.status).toBe(200);
    const media = t.media as FakeMediaStore;
    expect(media.uploads).toHaveLength(1);
    expect(res.body.user.avatar.small).toBe(
      `https://res.cloudinary.com/huddle-test/image/upload/c_fill,g_face,w_96,h_96,f_auto,q_auto/${media.uploads[0]!.publicId}`,
    );
    expect(res.body.user.avatar.large).toContain('w_320,h_320');
  });

  it('replacing the avatar deletes the old image; DELETE removes it', async () => {
    const t = createTestApp();
    const media = t.media as FakeMediaStore;
    const me = await signupAndVerify(t);
    const upload = () =>
      request(t.app)
        .put('/api/users/me/avatar')
        .set(auth(me.accessToken))
        .attach('avatar', fakePng(), 'a.png');
    await upload();
    await upload();
    expect(media.destroyed).toEqual([media.uploads[0]!.publicId]);

    const removed = await request(t.app).delete('/api/users/me/avatar').set(auth(me.accessToken));
    expect(removed.body.user.avatar).toBeNull();
    expect(media.destroyed).toEqual([media.uploads[0]!.publicId, media.uploads[1]!.publicId]);
  });

  it('rejects a file that is not really an image, whatever its name says (415)', async () => {
    const t = createTestApp();
    const me = await signupAndVerify(t);
    const res = await request(t.app)
      .put('/api/users/me/avatar')
      .set(auth(me.accessToken))
      .attach('avatar', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'photo.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_IMAGE_TYPE');
    expect((t.media as FakeMediaStore).uploads).toHaveLength(0);
  });

  it('rejects files over 5 MB with 413 before uploading anything', async () => {
    const t = createTestApp();
    const me = await signupAndVerify(t);
    const res = await request(t.app)
      .put('/api/users/me/avatar')
      .set(auth(me.accessToken))
      .attach('avatar', fakePng(MAX_IMAGE_BYTES + 1), 'big.png');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    expect((t.media as FakeMediaStore).uploads).toHaveLength(0);
  });

  it('requires a file (400)', async () => {
    const t = createTestApp();
    const me = await signupAndVerify(t);
    const res = await request(t.app).put('/api/users/me/avatar').set(auth(me.accessToken));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });

  it('answers 503 when Cloudinary is not configured', async () => {
    const t = createTestApp({ media: null });
    const me = await signupAndVerify(t);
    const res = await request(t.app)
      .put('/api/users/me/avatar')
      .set(auth(me.accessToken))
      .attach('avatar', fakePng(), 'a.png');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('MEDIA_NOT_CONFIGURED');
  });

  it('rate-limits uploads per user', async () => {
    const t = createTestApp({ rateLimits: { uploads: 2 } });
    const me = await signupAndVerify(t);
    const upload = () =>
      request(t.app)
        .put('/api/users/me/avatar')
        .set(auth(me.accessToken))
        .attach('avatar', fakePng(), 'a.png');
    expect((await upload()).status).toBe(200);
    expect((await upload()).status).toBe(200);
    expect((await upload()).status).toBe(429);
  });

  it('requires login', async () => {
    const t = createTestApp();
    const res = await request(t.app)
      .put('/api/users/me/avatar')
      .attach('avatar', fakePng(), 'a.png');
    expect(res.status).toBe(401);
  });
});
