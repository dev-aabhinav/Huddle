import type { RouteObject } from 'react-router';
import { GuestOnly, RequireAuth } from './components/guards';
import { AuthLayout, Layout } from './components/Layout';
import {
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
  VerifyEmailPage,
} from './pages/auth';
import { ChatsPage } from './pages/ChatsPage';
import { FeedPage } from './pages/FeedPage';
import { FriendsPage } from './pages/FriendsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { CallsPage } from './pages/CallsPage';
import { PostPage } from './pages/PostPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';

/** Route table. Exported so tests can mount it in a memory router at any URL. */
export const routes: RouteObject[] = [
  {
    element: <GuestOnly />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/signup', element: <SignupPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
    ],
  },
  {
    // Reachable logged in or not: a code from an email can be typed in any state.
    element: <AuthLayout />,
    children: [
      { path: '/verify', element: <VerifyEmailPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <Layout />,
        children: [
          { path: '/', element: <FeedPage /> },
          { path: '/friends', element: <FriendsPage /> },
          { path: '/search', element: <SearchPage /> },
          { path: '/u/:username', element: <ProfilePage /> },
          { path: '/posts/:id', element: <PostPage /> },
          { path: '/settings', element: <SettingsPage /> },
          { path: '/chats', element: <ChatsPage /> },
          { path: '/chats/:id', element: <ChatsPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
          { path: '/calls', element: <CallsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
