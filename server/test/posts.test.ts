import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, signupAndVerify } from './helpers/app.js';
import { fakePng, type FakeMediaStore } from './helpers/fakeMedia.js';
import { auth, befriend, postText } from './helpers/social.js';
import { Post } from '../src/models/Post.js';
import { Like } from '../src/models/Like.js';
import { Comment } from '../src/models/Comment.js';
import type { MediaStore } from '../src/services/media/index.js';

const t = createTestApp();
const { app } = t;
const media = t.media as FakeMediaStore;

beforeAll(connectTestDb);
afterAll(dropTestDb);

describe('creating posts', () => {
  it('creates a text post (JSON) and returns it with the author', async () => {
    const me = await signupAndVerify(t);
    const res = await request(app).post('/api/posts').set(auth(me)).send({ text: '  Hello  ' });
    expect(res.status).toBe(201);
    expect(res.body.post).toMatchObject({
      text: 'Hello',
      images: [],
      likeCount: 0,
      commentCount: 0,
      likedByMe: false,
      author: { id: me.user.id },
    });
  });

  it('creates a post with images (multipart) and returns three sizes per image', async () => {
    const me = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/posts')
      .set(auth(me))
      .field('text', 'trip')
      .attach('images', fakePng(), 'a.png')
      .attach('images', fakePng(), 'b.png');
    expect(res.status).toBe(201);
    expect(res.body.post.images).toHaveLength(2);
    expect(res.body.post.images[0].feed).toContain('/c_limit,w_1080,f_auto,q_auto/huddle/posts/');
    expect(Object.keys(res.body.post.images[0]).sort()).toEqual(['feed', 'full', 'thumb']);
  });

  it('rejects an empty post, too long text, a 5th image and non-images', async () => {
    const me = await signupAndVerify(t);
    expect((await request(app).post('/api/posts').set(auth(me)).send({})).body.error.code).toBe(
      'POST_EMPTY',
    );
    expect(
      (
        await request(app)
          .post('/api/posts')
          .set(auth(me))
          .send({ text: 'x'.repeat(2001) })
      ).status,
    ).toBe(400);

    let five = request(app).post('/api/posts').set(auth(me));
    for (let i = 0; i < 5; i += 1) five = five.attach('images', fakePng(), `${i}.png`);
    const tooMany = await five;
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.code).toBe('TOO_MANY_FILES');

    const fake = await request(app)
      .post('/api/posts')
      .set(auth(me))
      .attach('images', Buffer.from('<svg onload="alert(1)"/>'), 'x.png');
    expect(fake.status).toBe(415);
  });

  it('deletes already-uploaded images if one upload fails', async () => {
    const uploaded: string[] = [];
    const destroyed: string[] = [];
    let n = 0;
    const flaky: MediaStore = {
      async upload() {
        n += 1;
        if (n === 2) throw new Error('network');
        const publicId = `huddle/posts/ok-${n}`;
        uploaded.push(publicId);
        return { publicId, bytes: 1, width: 1, height: 1, format: 'png' };
      },
      async destroy(id) {
        destroyed.push(id);
      },
    };
    const flakyApp = createTestApp({ media: flaky });
    const me = await signupAndVerify(flakyApp);
    const res = await request(flakyApp.app)
      .post('/api/posts')
      .set(auth(me))
      .attach('images', fakePng(), 'a.png')
      .attach('images', fakePng(), 'b.png')
      .attach('images', fakePng(), 'c.png');
    expect(res.status).toBe(502);
    expect(destroyed.sort()).toEqual(uploaded.sort());
    expect(await Post.countDocuments({ author: me.user.id })).toBe(0);
  });
});

describe('feed', () => {
  it('shows my and my friends’ posts, newest first, and nobody else’s', async () => {
    const me = await signupAndVerify(t);
    const friend = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    await befriend(t, me, friend);
    const p1 = await postText(t, friend, 'one');
    await postText(t, stranger, 'not for me');
    const p2 = await postText(t, me, 'two');
    const p3 = await postText(t, friend, 'three');

    const res = await request(app).get('/api/posts/feed').set(auth(me));
    expect(res.body.items.map((p: { id: string }) => p.id)).toEqual([p3, p2, p1]);
  });

  it('pages through posts with identical timestamps without repeats or gaps', async () => {
    const me = await signupAndVerify(t);
    // Seven posts sharing ONE createdAt: only the _id tiebreak keeps the cursor exact.
    const sameTime = new Date('2026-01-01T00:00:00.000Z');
    const created = await Post.insertMany(
      Array.from({ length: 7 }, (_, i) => ({
        author: me.user.id,
        text: `p${i}`,
        createdAt: sameTime,
      })),
    );
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await request(app)
        .get(`/api/posts/feed?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
        .set(auth(me));
      seen.push(...res.body.items.map((p: { id: string }) => p.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(created.map((p) => p._id.toString())));
  });
});

describe('visibility', () => {
  it('a friends-only author’s posts are hidden from non-friends (403 list, 404 post)', async () => {
    const owner = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    await request(app).patch('/api/users/me').set(auth(owner)).send({ privacy: 'friends' });
    const postId = await postText(t, owner, 'private');

    const list = await request(app)
      .get(`/api/users/${owner.user.username}/posts`)
      .set(auth(stranger));
    expect(list.status).toBe(403);
    expect((await request(app).get(`/api/posts/${postId}`).set(auth(stranger))).status).toBe(404);
    expect((await request(app).put(`/api/posts/${postId}/like`).set(auth(stranger))).status).toBe(
      404,
    );
    expect(
      (
        await request(app)
          .post(`/api/posts/${postId}/comments`)
          .set(auth(stranger))
          .send({ text: 'hi' })
      ).status,
    ).toBe(404);
  });

  it('a public author’s posts are visible on their profile to anyone logged in', async () => {
    const owner = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    const postId = await postText(t, owner, 'public');
    const list = await request(app)
      .get(`/api/users/${owner.user.username}/posts`)
      .set(auth(stranger));
    expect(list.body.items.map((p: { id: string }) => p.id)).toEqual([postId]);
  });
});

describe('likes', () => {
  it('like is idempotent, unlike too, and the counter stays exact', async () => {
    const author = await signupAndVerify(t);
    const fan = await signupAndVerify(t);
    const postId = await postText(t, author, 'like me');

    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).put(`/api/posts/${postId}/like`).set(auth(fan))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect((await Post.findById(postId))!.likeCount).toBe(1);
    expect(await Like.countDocuments({ post: postId })).toBe(1);

    const feedView = await request(app).get(`/api/posts/${postId}`).set(auth(fan));
    expect(feedView.body.post).toMatchObject({ likeCount: 1, likedByMe: true });

    const un1 = await request(app).delete(`/api/posts/${postId}/like`).set(auth(fan));
    const un2 = await request(app).delete(`/api/posts/${postId}/like`).set(auth(fan));
    expect(un1.body).toEqual({ likeCount: 0, likedByMe: false });
    expect(un2.body).toEqual({ likeCount: 0, likedByMe: false });
  });
});

describe('comments', () => {
  it('adds, lists oldest first with pagination, and counts comments', async () => {
    const author = await signupAndVerify(t);
    const other = await signupAndVerify(t);
    const postId = await postText(t, author, 'discuss');
    for (const text of ['first', 'second', 'third']) {
      const res = await request(app)
        .post(`/api/posts/${postId}/comments`)
        .set(auth(other))
        .send({ text });
      expect(res.status).toBe(201);
    }
    const page1 = await request(app).get(`/api/posts/${postId}/comments?limit=2`).set(auth(author));
    const page2 = await request(app)
      .get(`/api/posts/${postId}/comments?limit=2&cursor=${page1.body.nextCursor}`)
      .set(auth(author));
    expect([...page1.body.items, ...page2.body.items].map((c: { text: string }) => c.text)).toEqual(
      ['first', 'second', 'third'],
    );
    expect(page2.body.nextCursor).toBeNull();
    expect((await Post.findById(postId))!.commentCount).toBe(3);
  });

  it('rejects empty comments', async () => {
    const me = await signupAndVerify(t);
    const postId = await postText(t, me, 'x');
    const res = await request(app)
      .post(`/api/posts/${postId}/comments`)
      .set(auth(me))
      .send({ text: '   ' });
    expect(res.status).toBe(400);
  });

  it('the comment author and the post author may delete a comment; others may not', async () => {
    const author = await signupAndVerify(t);
    const commenter = await signupAndVerify(t);
    const bystander = await signupAndVerify(t);
    const postId = await postText(t, author, 'post');
    const add = () =>
      request(app).post(`/api/posts/${postId}/comments`).set(auth(commenter)).send({ text: 'c' });
    const c1 = (await add()).body.comment.id;
    const c2 = (await add()).body.comment.id;

    const denied = await request(app)
      .delete(`/api/posts/${postId}/comments/${c1}`)
      .set(auth(bystander));
    expect(denied.status).toBe(403);
    expect(
      (await request(app).delete(`/api/posts/${postId}/comments/${c1}`).set(auth(commenter)))
        .status,
    ).toBe(204);
    expect(
      (await request(app).delete(`/api/posts/${postId}/comments/${c2}`).set(auth(author))).status,
    ).toBe(204);
    expect((await Post.findById(postId))!.commentCount).toBe(0);
  });
});

describe('deleting posts', () => {
  it('only the author can delete; comments, likes and images go with it', async () => {
    const author = await signupAndVerify(t);
    const other = await signupAndVerify(t);
    const created = await request(app)
      .post('/api/posts')
      .set(auth(author))
      .attach('images', fakePng(), 'a.png');
    const postId = created.body.post.id;
    await request(app).put(`/api/posts/${postId}/like`).set(auth(other));
    await request(app)
      .post(`/api/posts/${postId}/comments`)
      .set(auth(other))
      .send({ text: 'nice' });

    expect((await request(app).delete(`/api/posts/${postId}`).set(auth(other))).status).toBe(404);
    expect((await request(app).delete(`/api/posts/${postId}`).set(auth(author))).status).toBe(204);
    expect(await Like.countDocuments({ post: postId })).toBe(0);
    expect(await Comment.countDocuments({ post: postId })).toBe(0);
    expect(media.destroyed).toContain(media.uploads.at(-1)!.publicId);
  });
});

describe('deleting an account removes the user’s content and fixes counters', () => {
  it('cleans posts, likes and comments everywhere', async () => {
    const leaving = await signupAndVerify(t);
    const other = await signupAndVerify(t);
    const ownPost = await postText(t, leaving, 'mine');
    const otherPost = await postText(t, other, 'theirs');
    await request(app).put(`/api/posts/${otherPost}/like`).set(auth(leaving));
    await request(app)
      .post(`/api/posts/${otherPost}/comments`)
      .set(auth(leaving))
      .send({ text: 'a' });
    await request(app)
      .post(`/api/posts/${otherPost}/comments`)
      .set(auth(leaving))
      .send({ text: 'b' });
    await request(app)
      .post(`/api/posts/${otherPost}/comments`)
      .set(auth(other))
      .send({ text: 'kept' });

    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth(leaving))
      .send({ password: leaving.input.password });
    expect(res.status).toBe(204);
    expect(await Post.exists({ _id: ownPost })).toBeNull();
    const theirs = await Post.findById(otherPost);
    expect(theirs).toMatchObject({ likeCount: 0, commentCount: 1 });
    expect(await Comment.countDocuments({ post: otherPost })).toBe(1);
  });
});
