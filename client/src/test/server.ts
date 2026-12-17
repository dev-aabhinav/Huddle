import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { Account, Post, Session } from '../api/types';

/**
 * MSW (Mock Service Worker) intercepts the app's real fetch calls in tests and answers them, so
 * components and RTK Query run exactly as in the browser, only the network is fake. Handlers here
 * are defaults; a test overrides any of them with server.use(...).
 */

export const me: Account = {
  id: 'u1',
  name: 'Asha Verma',
  username: 'asha',
  email: 'asha@example.test',
  emailVerified: true,
  bio: '',
  privacy: 'public',
  avatar: null,
  friendCount: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
};

export const session: Session = { accessToken: 'token-1', user: me };

export function makePost(overrides: Partial<Post> = {}): Post {
  return {
    id: 'p1',
    author: { id: 'u2', name: 'Ravi Kumar', username: 'ravi', avatar: null },
    text: 'Hello from Ravi',
    images: [],
    likeCount: 0,
    commentCount: 0,
    likedByMe: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

/** '*' matches any origin, so the same handlers work whatever jsdom's location is. */
export const handlers = [
  // By default nobody is logged in.
  http.post('*/api/auth/refresh', () =>
    HttpResponse.json({ error: { code: 'AUTH_REQUIRED', message: 'No session' } }, { status: 401 }),
  ),
  http.get('*/api/posts/feed', () => HttpResponse.json({ items: [makePost()], nextCursor: null })),
  http.get('*/api/stories', () => HttpResponse.json({ items: [] })),
  http.get('*/api/friends/requests/incoming', () => HttpResponse.json({ items: [] })),
  http.get('*/api/friends/requests/outgoing', () => HttpResponse.json({ items: [] })),
  http.get('*/api/friends/suggestions', () => HttpResponse.json({ items: [] })),
  http.get('*/api/friends', () => HttpResponse.json({ items: [], nextCursor: null })),
  http.get('*/api/chats', () => HttpResponse.json({ items: [], nextCursor: null })),
  http.get('*/api/notifications/unread-count', () => HttpResponse.json({ count: 0 })),
];

export const server = setupServer(...handlers);

/** Make the start-up refresh succeed, i.e. the user is logged in when the app opens. */
export function loggedIn(s: Session = session) {
  server.use(http.post('*/api/auth/refresh', () => HttpResponse.json(s)));
}
