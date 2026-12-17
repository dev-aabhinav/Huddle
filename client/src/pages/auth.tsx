import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  useForgotPasswordMutation,
  useLoginMutation,
  useResendVerificationMutation,
  useResetPasswordMutation,
  useSignupMutation,
  useVerifyEmailMutation,
} from '../api/authApi';
import { errorCode } from '../lib/errors';
import { ErrorText } from '../components/ui';

/** A labelled input. `id` ties the <label> to the input, so clicking the label focuses it. */
function Field(
  props: React.InputHTMLAttributes<HTMLInputElement> & { label: string; id: string; hint?: string },
) {
  const { label, hint, ...input } = props;
  return (
    <div>
      <label htmlFor={input.id} className="label">
        {label}
      </label>
      <input
        className="input"
        aria-describedby={hint ? `${input.id}-hint` : undefined}
        {...input}
      />
      {hint && (
        <p id={`${input.id}-hint`} className="muted mt-1 text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [login, { isLoading, error }] = useLoginMutation();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await login({ email, password }).unwrap();
      navigate(from, { replace: true });
    } catch (err) {
      // An unverified account can't log in: take the user to the code screen instead.
      if (errorCode(err as never) === 'EMAIL_NOT_VERIFIED') {
        navigate(`/verify?email=${encodeURIComponent(email)}`);
      }
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-xl font-semibold">Log in</h1>
      <Field
        id="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <ErrorText error={error} />
      <button type="submit" className="btn-primary w-full" disabled={isLoading}>
        {isLoading ? 'Logging in…' : 'Log in'}
      </button>
      <div className="flex justify-between text-sm">
        <Link to="/forgot-password" className="link">
          Forgot password?
        </Link>
        <Link to="/signup" className="link">
          Create account
        </Link>
      </div>
    </form>
  );
}

export function SignupPage() {
  const [form, setForm] = useState({ name: '', username: '', email: '', password: '' });
  const [signup, { isLoading, error }] = useSignupMutation();
  const navigate = useNavigate();
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await signup(form).unwrap();
      navigate(`/verify?email=${encodeURIComponent(form.email)}`);
    } catch {
      // shown below
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-xl font-semibold">Create your account</h1>
      <Field
        id="name"
        label="Name"
        autoComplete="name"
        required
        maxLength={50}
        value={form.name}
        onChange={set('name')}
      />
      <Field
        id="username"
        label="Username"
        autoComplete="username"
        required
        pattern="[A-Za-z0-9_]{3,20}"
        hint="3–20 letters, numbers or _"
        value={form.username}
        onChange={set('username')}
      />
      <Field
        id="signup-email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        value={form.email}
        onChange={set('email')}
      />
      <Field
        id="signup-password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        maxLength={128}
        hint="At least 8 characters"
        value={form.password}
        onChange={set('password')}
      />
      <ErrorText error={error} />
      <button type="submit" className="btn-primary w-full" disabled={isLoading}>
        {isLoading ? 'Creating…' : 'Sign up'}
      </button>
      <p className="muted text-center">
        Already have an account?{' '}
        <Link to="/login" className="link">
          Log in
        </Link>
      </p>
    </form>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [verify, { isLoading, error }] = useVerifyEmailMutation();
  const [resend, resendState] = useResendVerificationMutation();
  const navigate = useNavigate();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await verify({ email, code }).unwrap();
      navigate('/', { replace: true }); // verifying also logs you in
    } catch {
      // shown below
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-xl font-semibold">Check your email</h1>
      <p className="muted">We sent a 6-digit code to your email. It expires in 10 minutes.</p>
      <Field
        id="verify-email"
        label="Email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        id="code"
        label="Code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      />
      <ErrorText error={error} />
      <button type="submit" className="btn-primary w-full" disabled={isLoading}>
        {isLoading ? 'Checking…' : 'Verify'}
      </button>
      <button
        type="button"
        className="btn-ghost w-full"
        disabled={!email || resendState.isLoading}
        onClick={() => resend({ email })}
      >
        Send a new code
      </button>
      {resendState.isSuccess && (
        <p className="muted text-center">
          If that account needs verifying, a new code is on its way.
        </p>
      )}
      <ErrorText error={resendState.error} />
    </form>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [forgot, { isLoading, error }] = useForgotPasswordMutation();
  const navigate = useNavigate();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await forgot({ email }).unwrap();
      navigate(`/reset-password?email=${encodeURIComponent(email)}`);
    } catch {
      // shown below
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-xl font-semibold">Reset your password</h1>
      <p className="muted">Enter your email and we’ll send you a code.</p>
      <Field
        id="forgot-email"
        label="Email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <ErrorText error={error} />
      <button type="submit" className="btn-primary w-full" disabled={isLoading}>
        Send code
      </button>
      <Link to="/login" className="link block text-center text-sm">
        Back to log in
      </Link>
    </form>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [reset, { isLoading, error, isSuccess }] = useResetPasswordMutation();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await reset({ email, code, newPassword })
      .unwrap()
      .catch(() => undefined);
  }

  if (isSuccess) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Password changed</h1>
        <p className="muted">You were logged out everywhere. Log in with your new password.</p>
        <Link to="/login" className="btn-primary w-full">
          Log in
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-xl font-semibold">Choose a new password</h1>
      <p className="muted">If an account exists for that email, we sent it a 6-digit code.</p>
      <Field
        id="reset-email"
        label="Email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        id="reset-code"
        label="Code"
        inputMode="numeric"
        pattern="\d{6}"
        maxLength={6}
        required
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      />
      <Field
        id="new-password"
        label="New password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
      />
      <ErrorText error={error} />
      <button type="submit" className="btn-primary w-full" disabled={isLoading}>
        Change password
      </button>
    </form>
  );
}
