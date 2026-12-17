# REST endpoint count, 2026-12-17

**Total: 57 REST endpoints**, counted as method + path. The number is generated from the Express
app itself by [`bench/endpoint-count.mts`](../endpoint-count.mts), not counted by hand.

Command (repository root):

```bash
npx tsx bench/endpoint-count.mts
```

- Code: the M7 working tree, after commit `ff5fa72`. The routes are unchanged since then.
- Node: v22.23.5.
- Cross-check: `grep -cE "router\.(get|post|put|patch|delete)\(" server/src/routes/*.ts` also
  gives 57.

Socket.IO events are not included. They are listed in [`docs/SOCKET_EVENTS.md`](../../docs/SOCKET_EVENTS.md).

## Raw output

```text
GET    /api/health
GET    /api/health/ready
POST   /api/auth/signup
POST   /api/auth/verify-email
POST   /api/auth/resend-verification
POST   /api/auth/login
POST   /api/auth/refresh
POST   /api/auth/logout
POST   /api/auth/logout-all
POST   /api/auth/forgot-password
POST   /api/auth/reset-password
POST   /api/auth/change-password
GET    /api/auth/me
DELETE /api/auth/account
GET    /api/users/search
PATCH  /api/users/me
PUT    /api/users/me/avatar
DELETE /api/users/me/avatar
GET    /api/users/:username
GET    /api/users/:username/friends
GET    /api/users/:username/posts
GET    /api/friends
GET    /api/friends/suggestions
GET    /api/friends/requests/incoming
GET    /api/friends/requests/outgoing
POST   /api/friends/requests
POST   /api/friends/requests/:id/accept
POST   /api/friends/requests/:id/reject
DELETE /api/friends/requests/:id
DELETE /api/friends/:userId
GET    /api/posts/feed
POST   /api/posts
GET    /api/posts/:id
DELETE /api/posts/:id
PUT    /api/posts/:id/like
DELETE /api/posts/:id/like
GET    /api/posts/:id/comments
POST   /api/posts/:id/comments
DELETE /api/posts/:id/comments/:commentId
GET    /api/stories
POST   /api/stories
POST   /api/stories/:id/view
GET    /api/stories/:id/viewers
DELETE /api/stories/:id
GET    /api/chats
POST   /api/chats/direct
POST   /api/chats/group
GET    /api/chats/:id
GET    /api/chats/:id/messages
POST   /api/chats/:id/messages
POST   /api/chats/:id/read
POST   /api/chats/:id/leave
GET    /api/notifications
GET    /api/notifications/unread-count
POST   /api/notifications/read
GET    /api/calls
GET    /api/calls/ice-servers

By area: {
  health: 2,
  auth: 12,
  users: 7,
  friends: 9,
  posts: 9,
  stories: 5,
  chats: 8,
  notifications: 3,
  calls: 2
}
Total REST endpoints (method + path): 57
```
