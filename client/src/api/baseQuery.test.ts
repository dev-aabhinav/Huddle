import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { makeStore } from '../app/store';
import { sessionStarted } from '../features/auth/authSlice';
import { friendsApi } from './friendsApi';
import { postsApi } from './postsApi';
import { server, session } from '../test/server';

const expired = () =>
  HttpResponse.json({ error: { code: 'TOKEN_INVALID', message: 'expired' } }, { status: 401 });

describe('automatic token refresh', () => {
  it('refreshes once and retries when a request gets 401, using the new token', async () => {
    const store = makeStore();
    store.dispatch(sessionStarted({ ...session, accessToken: 'old' }));
    const seenTokens: (string | null)[] = [];
    server.use(
      http.get('*/api/posts/feed', ({ request }) => {
        const auth = request.headers.get('Authorization');
        seenTokens.push(auth);
        return auth === 'Bearer new'
          ? HttpResponse.json({ items: [], nextCursor: null })
          : expired();
      }),
      http.post('*/api/auth/refresh', () => HttpResponse.json({ ...session, accessToken: 'new' })),
    );

    const result = await store.dispatch(postsApi.endpoints.getFeed.initiate());
    expect(result.error).toBeUndefined();
    expect(seenTokens).toEqual(['Bearer old', 'Bearer new']);
    expect(store.getState().auth.accessToken).toBe('new');
  });

  it('three requests failing at once trigger ONE refresh (the refresh token rotates)', async () => {
    const store = makeStore();
    store.dispatch(sessionStarted({ ...session, accessToken: 'old' }));
    let refreshCalls = 0;
    const okIfNew =
      (body: Record<string, unknown>) =>
      ({ request }: { request: Request }) =>
        request.headers.get('Authorization') === 'Bearer new' ? HttpResponse.json(body) : expired();
    server.use(
      http.get('*/api/posts/feed', okIfNew({ items: [], nextCursor: null })),
      http.get('*/api/friends/suggestions', okIfNew({ items: [] })),
      http.get('*/api/friends/requests/incoming', okIfNew({ items: [] })),
      http.post('*/api/auth/refresh', async () => {
        refreshCalls += 1;
        return HttpResponse.json({ ...session, accessToken: 'new' });
      }),
    );

    const results = await Promise.all([
      store.dispatch(postsApi.endpoints.getFeed.initiate()),
      store.dispatch(friendsApi.endpoints.getSuggestions.initiate()),
      store.dispatch(friendsApi.endpoints.getIncomingRequests.initiate()),
    ]);
    expect(results.every((r) => !r.error)).toBe(true);
    expect(refreshCalls).toBe(1);
  });

  it('logs the user out when the refresh itself fails', async () => {
    const store = makeStore();
    store.dispatch(sessionStarted(session));
    server.use(http.get('*/api/posts/feed', expired));
    // Default refresh handler answers 401.
    const result = await store.dispatch(postsApi.endpoints.getFeed.initiate());
    expect(result.error).toBeDefined();
    expect(store.getState().auth).toMatchObject({
      status: 'anonymous',
      accessToken: null,
      user: null,
    });
  });
});
