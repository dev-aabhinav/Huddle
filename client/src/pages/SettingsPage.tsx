import { useState, type FormEvent } from 'react';
import { useAppSelector } from '../app/hooks';
import {
  useChangePasswordMutation,
  useDeleteAccountMutation,
  useLogoutAllMutation,
} from '../api/authApi';
import {
  useRemoveAvatarMutation,
  useSetAvatarMutation,
  useUpdateMeMutation,
} from '../api/usersApi';
import type { Account } from '../api/types';
import { Avatar } from '../components/Avatar';
import { ErrorText } from '../components/ui';

export function SettingsPage() {
  const me = useAppSelector((s) => s.auth.user)!;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Settings</h1>
      <AvatarSection me={me} />
      <ProfileSection me={me} />
      <PasswordSection />
      <DangerSection />
    </div>
  );
}

function AvatarSection({ me }: { me: Account }) {
  const [setAvatar, setState] = useSetAvatarMutation();
  const [removeAvatar, removeState] = useRemoveAvatarMutation();
  return (
    <section className="card flex items-center gap-4" aria-label="Profile picture">
      <Avatar user={me} size="lg" />
      <div className="space-y-2">
        <div className="flex gap-2">
          <label className="btn-secondary cursor-pointer">
            {setState.isLoading ? 'Uploading…' : 'Change picture'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setAvatar(file);
                e.target.value = '';
              }}
            />
          </label>
          {me.avatar && (
            <button
              type="button"
              className="btn-ghost"
              disabled={removeState.isLoading}
              onClick={() => removeAvatar()}
            >
              Remove
            </button>
          )}
        </div>
        <p className="muted text-xs">JPEG, PNG or WebP, up to 5 MB.</p>
        <ErrorText error={setState.error ?? removeState.error} />
      </div>
    </section>
  );
}

function ProfileSection({ me }: { me: Account }) {
  const [form, setForm] = useState({
    name: me.name,
    username: me.username,
    bio: me.bio,
    privacy: me.privacy,
  });
  const [updateMe, { isLoading, error, isSuccess }] = useUpdateMeMutation();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // Send only what changed: PATCH semantics, and the server rejects an empty body.
    const changes = Object.fromEntries(
      Object.entries(form).filter(([key, value]) => value !== me[key as keyof typeof form]),
    );
    if (Object.keys(changes).length === 0) return;
    try {
      const { user } = await updateMe(changes).unwrap();
      // Show what the server actually stored (it trims and lowercases some fields).
      setForm({ name: user.name, username: user.username, bio: user.bio, privacy: user.privacy });
    } catch {
      // shown below
    }
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-3" aria-label="Profile">
      <h2 className="font-semibold">Profile</h2>
      <div>
        <label htmlFor="s-name" className="label">
          Name
        </label>
        <input
          id="s-name"
          className="input"
          required
          maxLength={50}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor="s-username" className="label">
          Username
        </label>
        <input
          id="s-username"
          className="input"
          required
          pattern="[A-Za-z0-9_]{3,20}"
          value={form.username}
          onChange={(e) => setForm({ ...form, username: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor="s-bio" className="label">
          Bio
        </label>
        <textarea
          id="s-bio"
          className="input"
          maxLength={160}
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
        />
        <p className="muted text-xs">{form.bio.length}/160</p>
      </div>
      <fieldset>
        <legend className="label">Who can see your bio, friends and posts?</legend>
        {(['public', 'friends'] as const).map((p) => (
          <label key={p} className="mr-4 inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="privacy"
              value={p}
              checked={form.privacy === p}
              onChange={() => setForm({ ...form, privacy: p })}
            />
            {p === 'public' ? 'Everyone on Huddle' : 'Friends only'}
          </label>
        ))}
      </fieldset>
      <ErrorText error={error} />
      {isSuccess && (
        <p role="status" className="text-sm text-emerald-600">
          Saved.
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={isLoading}>
        Save
      </button>
    </form>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [change, { isLoading, error, isSuccess }] = useChangePasswordMutation();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await change({ currentPassword, newPassword }).unwrap();
      setCurrent('');
      setNew('');
    } catch {
      // shown below
    }
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-3" aria-label="Change password">
      <h2 className="font-semibold">Change password</h2>
      <div>
        <label htmlFor="cur-pw" className="label">
          Current password
        </label>
        <input
          id="cur-pw"
          type="password"
          className="input"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="new-pw" className="label">
          New password
        </label>
        <input
          id="new-pw"
          type="password"
          className="input"
          autoComplete="new-password"
          minLength={8}
          maxLength={128}
          required
          value={newPassword}
          onChange={(e) => setNew(e.target.value)}
        />
      </div>
      <ErrorText error={error} />
      {isSuccess && (
        <p role="status" className="text-sm text-emerald-600">
          Password changed. Other devices were logged out.
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={isLoading}>
        Change password
      </button>
    </form>
  );
}

function DangerSection() {
  const [logoutAll, logoutAllState] = useLogoutAllMutation();
  const [deleteAccount, deleteState] = useDeleteAccountMutation();
  const [password, setPassword] = useState('');
  return (
    <section className="card space-y-3 border-red-200 dark:border-red-900" aria-label="Account">
      <h2 className="font-semibold">Account</h2>
      <button
        type="button"
        className="btn-secondary"
        disabled={logoutAllState.isLoading}
        onClick={() => logoutAll()}
      >
        Log out on all devices
      </button>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (
            window.confirm('Delete your account and everything you posted? This cannot be undone.')
          ) {
            deleteAccount({ password })
              .unwrap()
              .catch(() => undefined);
          }
        }}
      >
        <label htmlFor="del-pw" className="label">
          Delete account (enter your password)
        </label>
        <div className="flex gap-2">
          <input
            id="del-pw"
            type="password"
            className="input"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" className="btn-danger" disabled={deleteState.isLoading}>
            Delete
          </button>
        </div>
        <ErrorText error={deleteState.error ?? logoutAllState.error} />
      </form>
    </section>
  );
}
