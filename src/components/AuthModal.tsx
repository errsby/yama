import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AuthUserInfo, LocalProfileData } from '../types';
import { loginAccount, registerAccount } from '../api';
import { YamaMark } from './SplashScreen';
import './SplashScreen.css';

/**
 * Signed out only: sign in or create an account. Uses the splash screen's own
 * panel, fields and buttons (SplashScreen.css), so the two look the same. See AccountModal for the rest.
 */
interface AuthModalProps {
  isOpen: boolean;
  authRequired: boolean;
  registrationOpen: boolean;
  /** Why the window opened by itself, e.g. the session ended. */
  notice?: string;
  onClose: () => void;
  onAuthSuccess: (result: { user: AuthUserInfo | null; authenticated: boolean; profile?: LocalProfileData }) => void;
  /** Drawn in place (Index › Account › Sign in) instead of over the app; the Index header has the title and Back. */
  inline?: boolean;
}

type Mode = 'login' | 'register';

const TITLES: Record<Mode, string> = {
  login: 'Sign in',
  register: 'Create an account',
};

/** What to fix before sending, or an empty string. */
function problemWith(mode: Mode, v: { email: string; password: string; displayName: string }): string {
  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) return 'Enter a full email address, like you@example.com.';
  if (mode === 'register' && !v.displayName.trim()) return 'Enter a name.';
  if (mode === 'login') return v.password ? '' : 'Enter your password.';
  return v.password.length >= 8 ? '' : `Use at least 8 characters. You have ${v.password.length}.`;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  inline = false,
  authRequired,
  registrationOpen,
  notice,
  onClose,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setPassword('');
    setShowPassword(false);
    // First field of the current mode
    window.requestAnimationFrame(() => panelRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }));
  }, [isOpen, mode]);

  useEffect(() => {
    if (mode === 'register' && !registrationOpen) setMode('login');
  }, [mode, registrationOpen]);

  if (!isOpen) return null;

  const canClose = !authRequired;
  const close = () => {
    if (canClose && !submitting) onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const problem = problemWith(mode, { email, password, displayName });
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const result =
        mode === 'register'
          ? await registerAccount({ email: email.trim(), password, displayName: displayName.trim() })
          : await loginAccount({ email: email.trim(), password });
      setPassword('');
      onAuthSuccess({ user: result.user, authenticated: true, profile: result.profile });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The server did not answer. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    input: React.InputHTMLAttributes<HTMLInputElement>,
    extra?: React.ReactNode
  ) => (
    <div className="spl-field">
      <label htmlFor={`auth-${id}`}>{label}</label>
      <div className="spl-box">
        <input
          id={`auth-${id}`}
          value={value}
          onChange={e => {
            onChange(e.target.value);
            setError('');
          }}
          {...input}
        />
        {extra}
      </div>
    </div>
  );

  const message = error || notice || '';
  const action = submitting
    ? mode === 'register'
      ? 'Creating…'
      : 'Signing in…'
    : mode === 'register'
      ? 'Create account'
      : 'Sign in';

  const panel = (
    <div
      className={`spl spl-dialog${inline ? ' spl-inline' : ''}`}
      onMouseDown={e => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={e => {
        // Keeps the app's own shortcuts quiet while this is up
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <form
        ref={panelRef}
        className="spl-form spl-dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        noValidate
        onSubmit={handleSubmit}
      >
        <div className="spl-dialog-body">
          <div className="spl-dialog-head">
            <div className="spl-brand">
              <YamaMark />
              Yama
            </div>
            {canClose && (
              <button type="button" className="spl-peek" onClick={close} aria-label="Close">
                Close
              </button>
            )}
          </div>

          <h2 id="auth-title">{TITLES[mode]}</h2>
          <p>
            {mode === 'login'
              ? 'Your library, ratings and profile are saved to your account.'
              : 'Your library, ratings and profile will be saved to it.'}
          </p>

          {mode === 'register' &&
            field('name', 'Display name', displayName, setDisplayName, { maxLength: 40, autoComplete: 'nickname' })}
          {field('email', 'Email', email, setEmail, { type: 'email', autoComplete: 'username', placeholder: 'you@example.com' })}
          {field(
            'password',
            mode === 'login' ? 'Password' : 'New password',
            password,
            setPassword,
            {
              type: showPassword ? 'text' : 'password',
              maxLength: 256,
              autoComplete: mode === 'login' ? 'current-password' : 'new-password',
              placeholder: mode === 'login' ? '' : 'At least 8 characters',
            },
            <button
              type="button"
              className="spl-peek"
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword(v => !v)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          )}

          {/* Only takes space when there is something to say, so the button sits right under the password */}
          <div className="spl-msg spl-dialog-alert" role="alert">
            {message}
          </div>

          <div className="spl-choose">
            <button className="spl-go" disabled={submitting}>
              {action}
            </button>
          </div>

          <div className="spl-dialog-links">
            {mode === 'register' && (
              <button type="button" className="spl-link" onClick={() => setMode('login')}>
                I have an account
              </button>
            )}
            {mode === 'login' && registrationOpen && (
              <button type="button" className="spl-link" onClick={() => setMode('register')}>
                Create an account
              </button>
            )}
            {canClose && (
              <button type="button" className="spl-link" onClick={close}>
                Continue without an account
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
  return inline ? panel : createPortal(panel, document.body);
};
