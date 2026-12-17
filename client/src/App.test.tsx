import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp } from './test/render';
import { loggedIn, makePost, me, server, session } from './test/server';

describe('session and routing', () => {
  it('sends a logged-out visitor to /login, and back to where they wanted after logging in', async () => {
    server.use(http.post('*/api/auth/login', () => HttpResponse.json(session)));
    const { router } = renderApp('/friends');

    await screen.findByRole('heading', { name: 'Log in' });
    expect(router.state.location.pathname).toBe('/login');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));

    await screen.findByRole('heading', { name: 'Your friends' });
    expect(router.state.location.pathname).toBe('/friends');
  });

  it('shows the server error for wrong credentials', async () => {
    server.use(
      http.post('*/api/auth/login', () =>
        HttpResponse.json(
          { error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' } },
          { status: 401 },
        ),
      ),
    );
    renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
  });

  it('takes an unverified user to the code screen with their email filled in', async () => {
    server.use(
      http.post('*/api/auth/login', () =>
        HttpResponse.json(
          { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Verify first' } },
          { status: 403 },
        ),
      ),
    );
    const { router } = renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'new@example.test');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('heading', { name: 'Check your email' });
    expect(router.state.location.search).toBe('?email=new%40example.test');
    expect(screen.getByLabelText('Email')).toHaveValue('new@example.test');
  });

  it('keeps a logged-in user logged in on page load (refresh cookie) and shows the feed', async () => {
    loggedIn();
    renderApp('/');
    expect(await screen.findByText('Hello from Ravi')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My profile' })).toHaveAttribute(
      'href',
      `/u/${me.username}`,
    );
  });
});

describe('likes (optimistic update)', () => {
  it('updates the count at once, before the server answers', async () => {
    loggedIn();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.use(
      http.put('*/api/posts/p1/like', async () => {
        await gate; // hold the response until the test has checked the screen
        return HttpResponse.json({ likeCount: 1, likedByMe: true });
      }),
    );
    renderApp('/');
    const post = await screen.findByRole('article', { name: 'Post by Ravi Kumar' });
    await userEvent.setup().click(within(post).getByRole('button', { name: /Like/ }));

    // The server is still blocked on `gate`, yet the UI already shows the like.
    // (findBy waits for React's next render; the patch itself is synchronous.)
    const button = await within(post).findByRole('button', { name: /Liked/ }, { timeout: 500 });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveTextContent('1');
    release();
  });

  it('rolls back if the server refuses', async () => {
    loggedIn();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.use(
      http.put('*/api/posts/p1/like', async () => {
        await gate;
        return HttpResponse.json(
          { error: { code: 'POST_NOT_FOUND', message: 'gone' } },
          { status: 404 },
        );
      }),
    );
    renderApp('/');
    const post = await screen.findByRole('article', { name: 'Post by Ravi Kumar' });
    await userEvent.setup().click(within(post).getByRole('button', { name: /Like/ }));
    await within(post).findByRole('button', { name: /Liked/ }); // optimistic state first
    release();
    await waitFor(() =>
      expect(within(post).getByRole('button', { name: /Like/ })).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    );
    expect(within(post).getByRole('button', { name: /Like/ })).toHaveTextContent('0');
  });
});

describe('composer', () => {
  it('is disabled while empty, posts the text, clears itself and shows the new post', async () => {
    loggedIn();
    let posts = [makePost()];
    server.use(
      http.get('*/api/posts/feed', () => HttpResponse.json({ items: posts, nextCursor: null })),
      http.post('*/api/posts', async ({ request }) => {
        const { text } = (await request.json()) as { text: string };
        const post = makePost({
          id: 'p2',
          text,
          author: { id: me.id, name: me.name, username: me.username, avatar: null },
        });
        posts = [post, ...posts];
        return HttpResponse.json({ post }, { status: 201 });
      }),
    );
    renderApp('/');
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Post' });
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText('Post text'), '  My first post  ');
    await user.click(button);
    expect(await screen.findByText('My first post')).toBeInTheDocument();
    expect(screen.getByLabelText('Post text')).toHaveValue('');
  });
});

describe('dark mode', () => {
  it('toggles the dark class on <html> and remembers the choice', async () => {
    loggedIn();
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Switch to dark mode' }));
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('huddle-theme')).toBe('dark');
    await user.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.getItem('huddle-theme')).toBe('light');
  });
});

describe('profile and friend button', () => {
  it('shows Accept/Decline for a received request and accepts it', async () => {
    loggedIn();
    let relationship = 'request_received';
    let accepted = '';
    server.use(
      http.get('*/api/users/ravi', () =>
        HttpResponse.json({
          user: {
            id: 'u2',
            name: 'Ravi Kumar',
            username: 'ravi',
            avatar: null,
            createdAt: '2026-12-01T00:00:00Z',
            detailsVisible: false,
          },
          relationship,
          requestId: relationship === 'request_received' ? 'r1' : null,
        }),
      ),
      http.post('*/api/friends/requests/:id/accept', ({ params }) => {
        accepted = String(params.id);
        relationship = 'friends';
        return HttpResponse.json({
          user: { id: 'u2', name: 'Ravi Kumar', username: 'ravi', avatar: null },
        });
      }),
    );
    renderApp('/u/ravi');
    expect(await screen.findByText(/visible to friends only/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('button', { name: /Unfriend/ })).toBeInTheDocument();
    expect(accepted).toBe('r1');
  });
});

describe('settings', () => {
  it('saves only changed fields and confirms', async () => {
    loggedIn();
    let sent: unknown = null;
    server.use(
      http.patch('*/api/users/me', async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ user: { ...me, bio: 'Builds things.' } });
      }),
    );
    renderApp('/settings');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Bio'), 'Builds things.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(sent).toEqual({ bio: 'Builds things.' });
  });
});
