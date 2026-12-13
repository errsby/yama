import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AuthUserInfo, LocalProfileData } from '../types';
import { createNode, loginAccount, registerAccount } from '../api';
import './SplashScreen.css';

const SEEN_KEY = 'yamafm_splash_seen';

export function hasSeenSplash(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberSplash(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {}
}

type Path = 'up' | 'in';
type Field = 'email' | 'password' | 'name' | 'first';
type Step = 'welcome' | Field | 'done';

const PATHS: Record<Path, Step[]> = {
  up: ['welcome', 'email', 'password', 'name', 'first', 'done'],
  in: ['welcome', 'email', 'password', 'done'],
};
const IDEAS = ['Favourites', 'To hear', 'Sundays'];

/** Backdrop covers: Deezer image hashes of real releases, each checked to load at 500 px. */
const COVERS = [
  'dc3f58b272e2c795c580c5690ec44243',
  'c3c2e2a739ed501d01791b16a3fd9ad3',
  'd69633743530f65bae8dca2a3db93de2',
  '88aec77a2c4a8ed8dd3c709a9fe418bc',
  '05a186e0a859a36f9cd51cdae2158fe1',
  '875f5b50833ff9d7950934bf1792a43a',
  '4b88942c26d25020a0fd49a7ad304532',
];
const coverOf = (hash: string) => `https://cdn-images.dzcdn.net/images/cover/${hash}/500x500-000000-80-0-0.jpg`;
/** How long each cover stays behind the page. */
const COVER_MS = 8000;
const EMPTY: Record<Field, string> = { email: '', password: '', name: '', first: '' };
const CLOSE_MS = 350;

/** What to fix on a step, or an empty string. */
function problemWith(step: Field, path: Path, values: Record<Field, string>): string {
  const value = values[step].trim();
  switch (step) {
    case 'email':
      return /^\S+@\S+\.\S+$/.test(value) ? '' : 'Enter a full email address, like you@example.com.';
    case 'password': {
      const length = values.password.length;
      if (path === 'in') return length ? '' : 'Enter your password.';
      return length >= 8 ? '' : `Use at least 8 characters. You have ${length}.`;
    }
    case 'name':
      return value ? '' : 'Enter a name.';
    case 'first':
      return value ? '' : 'Name the folder, or pick a suggestion.';
  }
}

/** The step a server message is about, so the person lands where they can fix it. */
function stepForError(message: string, path: Path, current: number): number {
  const at = (step: Step) => Math.max(PATHS[path].indexOf(step), 0);
  if (path === 'up' && /email/i.test(message)) return at('email');
  if (path === 'up' && /password/i.test(message)) return at('password');
  return current;
}

/** The site mark, a Y made of folders. Same shapes as public/icon.svg, without its tile. */
export const YamaMark = () => (
  <svg viewBox="46 62 86 73" aria-hidden="true">
    <path fill="#00dfbf" d="M60 65h18.8q1.2 0 1.8 1l1.6 3H62z" />
    <path fill="#ff575d" d="M103 62.4h10q1.3 0 1.7 1.1l.6 1.4h13.2q4 0 2.5 3.8l-2.2 3.6-3-3H98.300l2.700-5.200q.600-1.700 2-1.700z" />
    <path fill="#f4f4f1" d="M48.500 62.400h12q1.200 0 1.900 1.100l2.200 4.300h15.200q1.200 0 1.900 1.200l6 10q.900 1.200 2.300 1.200t2.200-1.200l6.600-11.200H127q3.500 0 2.200 2.600l-7 11.400q-1.200 2-3.700 2H61q-2.400 0-3.700-2L46.700 65.500q-1.300-3.100 1.800-3.100z" />
    <path fill="#ff575d" d="M65.500 88h13.100q1.200 0 1.700 1l.700 1.600h31q4 0 2.700 3.400l-1.700 3H66.600l-3-5.500Q62 88 65.500 88z" />
    <path fill="#f4f4f1" d="M69 93.800h42q3 0 1.600 2.400L106 107q-1.600 2.200-4 2.200H77q-2.400 0-3.800-2.200L67 96.600q-1-2.800 2-2.800z" />
    <path fill="#00dfbf" d="M86 116h16.400q2.400 0 2.400 2.400V123H86z" />
    <path fill="#ff575d" d="M77.500 113.200h9q1.500 0 2.200 1.300l2.900 5.500v3H75.200v-7.500q0-2.300 2.300-2.300z" />
    <rect fill="#f4f4f1" x="75.200" y="118.800" width="29.600" height="15.900" rx="1.600" />
  </svg>
);

interface SplashScreenProps {
  /** Still finding out whether the visitor is signed in: show only the ground colour. */
  checking: boolean;
  authRequired: boolean;
  registrationOpen: boolean;
  onSignedIn: (result: { user: AuthUserInfo; authenticated: boolean; profile?: LocalProfileData }) => void | Promise<void>;
  onClose: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  checking,
  authRequired,
  registrationOpen,
  onSignedIn,
  onClose,
}) => {
  const [path, setPath] = useState<Path>('up');
  const [at, setAt] = useState(0);
  const [values, setValues] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [folderSaved, setFolderSaved] = useState(true);
  const [closing, setClosing] = useState(false);
  const [loaded, setLoaded] = useState<string[]>([]);
  const [shown, setShown] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);

  // Only covers that actually loaded go behind the page; a failed one is never shown
  useEffect(() => {
    if (checking) return;
    let live = true;
    for (const hash of COVERS) {
      const img = new Image();
      img.onload = () => live && setLoaded(list => (list.includes(hash) ? list : [...list, hash]));
      img.src = coverOf(hash);
    }
    return () => {
      live = false;
    };
  }, [checking]);

  // The one moving thing: the backdrop slowly changes cover
  useEffect(() => {
    if (loaded.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setShown(n => n + 1), COVER_MS);
    return () => window.clearInterval(timer);
  }, [loaded.length]);

  const shownPath: Path = path === 'up' && !registrationOpen ? 'in' : path;
  const steps = PATHS[shownPath];
  const step: Step = steps[at] ?? 'welcome';

  // The app stays mounted underneath, out of reach of the keyboard and screen readers
  useEffect(() => {
    const app = document.getElementById('app');
    if (!app) return;
    app.inert = true;
    return () => {
      app.inert = false;
    };
  }, []);

  // Each step change hands focus to the new slide
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current) return;
    const front = formRef.current?.querySelector('[data-at="front"]');
    const target = front?.querySelector<HTMLElement>('input') ?? front?.querySelector<HTMLElement>('h2');
    target?.focus({ preventScroll: true });
  }, [at, path]);

  const go = (nextPath: Path, nextAt: number, message = '') => {
    touched.current = true;
    setPath(nextPath);
    setAt(nextAt);
    setError(message);
  };

  const close = () => {
    setClosing(true);
    window.setTimeout(onClose, CLOSE_MS);
  };

  const back = () => {
    if (busy) return;
    if (at === 1) go('up', 0);
    else go(shownPath, at - 1);
  };
  const canGoBack = at > 0 && step !== 'done';

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const email = values.email.trim();
      const { password } = values;
      const result =
        shownPath === 'up'
          ? await registerAccount({ email, password, displayName: values.name.trim() })
          : await loginAccount({ email, password });
      setValues(v => ({ ...v, password: '' }));
      if (shownPath === 'up') {
        const saved = await createNode({ parent_id: null, type: 'Folder', name: values.first.trim() }).then(
          () => true,
          () => false
        );
        setFolderSaved(saved);
      }
      void onSignedIn({ user: result.user, authenticated: true, profile: result.profile });
      if (shownPath === 'up') go('up', at + 1);
      else close();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The server did not answer. Try again.';
      go(shownPath, stepForError(message, shownPath, at), message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || closing || step === 'welcome' || step === 'done') return;
    const problem = problemWith(step, shownPath, values);
    if (problem) {
      setError(problem);
      formRef.current?.querySelector<HTMLElement>('[data-at="front"] input')?.focus({ preventScroll: true });
      return;
    }
    if (steps[at + 1] === 'done') void send();
    else go(shownPath, at + 1);
  };

  const slide = (name: Step) => {
    const index = steps.indexOf(name);
    const at_ = index < 0 ? 'off' : index < at ? 'past' : index > at ? 'next' : 'front';
    return { className: 'spl-slide', 'data-at': at_, inert: at_ !== 'front' };
  };

  const field = (
    name: Field,
    label: string,
    input: React.InputHTMLAttributes<HTMLInputElement>,
    action: string,
    hint = '',
    extra?: React.ReactNode
  ) => {
    const message = step === name ? error : '';
    return (
      <div className={`spl-field${message ? ' spl-bad' : ''}`}>
        <label htmlFor={`spl-${name}`}>{label}</label>
        <div className="spl-box">
          <input
            id={`spl-${name}`}
            name={name}
            value={values[name]}
            aria-invalid={!!message}
            aria-describedby={`spl-${name}-msg`}
            onChange={e => {
              const { value } = e.target;
              setValues(v => ({ ...v, [name]: value }));
              setError('');
            }}
            {...input}
          />
          {extra}
          <button className="spl-go" disabled={busy}>
            {action}
          </button>
        </div>
        <div className="spl-msg" id={`spl-${name}-msg`} role="alert">
          {message || hint}
        </div>
      </div>
    );
  };

  const name = values.name.trim();
  const folder = values.first.trim();
  const signingIn = shownPath === 'in';
  const last = steps.length - 1;

  return createPortal(
    <div
      className={`spl${closing ? ' spl-closing' : ''}`}
      onKeyDown={e => {
        // Keeps the app's own shortcuts quiet while this is up
        e.stopPropagation();
        if (e.key === 'Escape' && canGoBack) back();
      }}
    >
      {!checking && (
        <>
          <div className="spl-ambient" aria-hidden="true">
            {/* The backdrop: a still of the app itself, dimmed and softened behind the page */}
            <div className="spl-shot" />
          </div>

          <main className="spl-page">
            <div className="spl-brand">
              <YamaMark />
              Yama
            </div>

            <div className="spl-about">
              <h1>Archive, share, discover.</h1>
              <p className="spl-lead">
                A music library you keep yourself. File albums and tracks into crates, score what you hear, send friends
                links that open in their apps, and dig through a catalog of 40 million tracks.
              </p>

            </div>

            <form className="spl-form" ref={formRef} noValidate onSubmit={submit} aria-label="Create an account or sign in">
              <div className="spl-progress" aria-hidden="true">
                <span style={{ width: `${(at / last) * 100}%` }} />
              </div>
              <div {...slide('welcome')}>
                <h2 tabIndex={-1}>{registrationOpen ? 'Start your library' : 'Open your library'}</h2>
                <p>
                  {registrationOpen
                    ? 'Four quick steps: email, password, name and a first folder.'
                    : 'Sign in with the email and password on your account.'}
                </p>
                <div className="spl-choose">
                  {registrationOpen && (
                    <button type="button" className="spl-go" onClick={() => go('up', 1)}>
                      Create account
                    </button>
                  )}
                  <button type="button" className={registrationOpen ? 'spl-alt' : 'spl-go'} onClick={() => go('in', 1)}>
                    Sign in
                  </button>
                </div>
                {!authRequired && (
                  <button type="button" className="spl-link" onClick={close}>
                    Continue without an account, saved in this browser
                  </button>
                )}
              </div>

              <div {...slide('email')}>
                <h2 tabIndex={-1}>{signingIn ? 'Welcome back' : 'What’s your email?'}</h2>
                <p>{signingIn ? 'Enter the email on your account.' : 'You’ll sign in with it.'}</p>
                {field('email', 'Email', { type: 'email', autoComplete: 'username', placeholder: 'you@example.com' }, 'Continue')}
              </div>

              <div {...slide('password')}>
                <h2 tabIndex={-1}>{signingIn ? 'Enter your password' : 'Pick a password'}</h2>
                <p>For {values.email.trim() || 'your account'}</p>
                {field(
                  'password',
                  'Password',
                  {
                    type: showPassword ? 'text' : 'password',
                    maxLength: 256,
                    autoComplete: signingIn ? 'current-password' : 'new-password',
                  },
                  signingIn ? (busy ? 'Signing in…' : 'Sign in') : 'Continue',
                  signingIn ? '' : 'At least 8 characters.',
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
              </div>

              <div {...slide('name')}>
                <h2 tabIndex={-1}>What should we call you?</h2>
                <p>This goes on your profile. You can change it later.</p>
                {field('name', 'Display name', { maxLength: 40, autoComplete: 'nickname' }, 'Continue')}
              </div>

              <div {...slide('first')}>
                <h2 tabIndex={-1}>Make your first folder</h2>
                <p className="spl-ideas">
                  Try{' '}
                  {IDEAS.map(idea => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => {
                        setValues(v => ({ ...v, first: idea }));
                        setError('');
                      }}
                    >
                      {idea}
                    </button>
                  ))}
                </p>
                {field('first', 'Folder name', { maxLength: 40, autoComplete: 'off' }, busy ? 'Creating…' : 'Create account')}
              </div>

              <div {...slide('done')}>
                <h2 tabIndex={-1}>You’re in, {name}</h2>
                <p>
                  {folderSaved
                    ? `${folder} is ready. Search for something you love and file it there.`
                    : `Your account is ready, but ${folder} could not be saved. Make it again from the library.`}
                </p>
                <div className="spl-choose">
                  <button type="button" className="spl-go" onClick={close}>
                    Open library
                  </button>
                </div>
              </div>

              <div className="spl-foot">
                <button type="button" className="spl-link" hidden={!canGoBack} disabled={busy} onClick={back}>
                  Back
                </button>
                <span aria-live="polite">{canGoBack ? `Step ${at} of ${last - 1}` : ''}</span>
              </div>
            </form>
          </main>
        </>
      )}
    </div>,
    document.body
  );
};
