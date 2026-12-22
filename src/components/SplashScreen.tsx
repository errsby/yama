import React, { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ChevronLeft, Laptop, MonitorSmartphone, TabletSmartphone } from 'lucide-react';
import type { AuthUserInfo, LocalProfileData } from '../types';
import { createNode, loginAccount, registerAccount } from '../api';
import { crateArtDataUri, hashString } from '../services/crateArt';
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

/** Backdrop: a tilted wall of crate-art covers from fixed, made-up seeds. Drawn in the browser, no network. */
const WALL_TILES = 80;
let wallArt: string[] | null = null;
const wallCovers = () =>
  (wallArt ??= Array.from({ length: WALL_TILES }, (_, i) =>
    crateArtDataUri(hashString(`splash-wall-${i}`).toString(16).padStart(8, '0'))
  ));
/** The native apps, not released yet: no store badges, no availability claims. */
const APPS = [
  { name: 'Mac', Icon: Laptop },
  { name: 'iPhone & iPad', Icon: TabletSmartphone },
];
const APP_STATUS = 'Beta coming soon';
/** Phone widths, or a touch screen in a narrow or short viewport: every step after the welcome is a full screen. */
const PHONE_QUERY =
  '(max-width: 520px), (hover: none) and (pointer: coarse) and (max-width: 760px), (hover: none) and (pointer: coarse) and (max-height: 500px)';
/** The native shell (Capacitor appends this to the user agent): no "Yama for Mac / iPhone" chips inside the app. */
const IN_APP = typeof navigator !== 'undefined' && /YamaApp/.test(navigator.userAgent);

function usePhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return phone;
}

/** Pins the phone's step page to the visual viewport, so its button sits just above the on-screen keyboard. */
function useVisualViewport(el: React.RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const node = el.current;
    if (!on || !vv || !node) return;
    const update = () => {
      const keyboard = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      node.style.setProperty('--vv-top', `${vv.offsetTop}px`);
      node.style.setProperty('--vv-height', `${vv.height}px`);
      // Past ~80 px it is a keyboard, not browser chrome: the home-indicator inset is under it then
      node.toggleAttribute('data-keyboard', keyboard > 80);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [el, on]);
}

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
  const formRef = useRef<HTMLFormElement>(null);
  const phone = usePhone();

  const shownPath: Path = path === 'up' && !registrationOpen ? 'in' : path;
  const steps = PATHS[shownPath];
  const step: Step = steps[at] ?? 'welcome';
  /** The native phone's stepPage: every step after the welcome is its own full screen */
  const stepPage = phone && at > 0;
  useVisualViewport(formRef, stepPage);

  // The app stays mounted underneath, out of reach of the keyboard and screen readers
  useEffect(() => {
    const app = document.getElementById('app');
    if (!app) return;
    app.inert = true;
    return () => {
      app.inert = false;
    };
  }, []);

  // Each step change hands focus to the new slide's field, in the same tap: the new slide is rendered first
  // (flushSync), so the field iOS Safari opens the keyboard for is the visible one. A focus after the slide-in
  // timer would be outside the gesture and iOS would not show the keyboard.
  const focusFront = () => {
    const front = formRef.current?.querySelector('[data-at="front"]');
    const target = front?.querySelector<HTMLElement>('input') ?? front?.querySelector<HTMLElement>('h2');
    target?.focus({ preventScroll: true });
  };

  const go = (nextPath: Path, nextAt: number, message = '') => {
    flushSync(() => {
      setPath(nextPath);
      setAt(nextAt);
      setError(message);
    });
    focusFront();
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
      focusFront();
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
    // The phone's step pages pin the step's button at the bottom instead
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
          {!stepPage && (
            <button className="spl-go" disabled={busy}>
              {action}
            </button>
          )}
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
  /** Steps with a dot: all but the welcome and "You're in" */
  const inFlow = steps.length - 2;
  const actionLabel =
    step === 'password'
      ? signingIn
        ? busy
          ? 'Signing in…'
          : 'Sign in'
        : 'Continue'
      : step === 'first'
        ? busy
          ? 'Creating…'
          : 'Create account'
        : step === 'done'
          ? 'Open library'
          : 'Continue';

  // The steps after the welcome: in the card's grid cell on wider screens, full-screen slides on the phone
  const stepSlides = (
    <>
      <div {...slide('email')}>
        <h2 tabIndex={-1}>{signingIn ? 'Welcome back' : 'What’s your email?'}</h2>
        <p>{signingIn ? 'Enter the email on your account.' : 'You’ll sign in with it.'}</p>
        {field(
          'email',
          'Email',
          { type: 'email', autoComplete: 'username', placeholder: 'you@example.com', autoCapitalize: 'off', spellCheck: false },
          'Continue'
        )}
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
            autoCapitalize: 'off',
            spellCheck: false,
          },
          signingIn ? (busy ? 'Signing in…' : 'Sign in') : 'Continue',
          signingIn ? '' : 'At least 8 characters.',
          <button
            type="button"
            className="spl-peek"
            aria-pressed={showPassword}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            // Keeps the field focused (and the phone's keyboard up) while toggling
            onPointerDown={e => e.preventDefault()}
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
              onPointerDown={e => stepPage && e.preventDefault()}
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
        {!stepPage && (
          <div className="spl-choose">
            <button type="button" className="spl-go" onClick={close}>
              Open library
            </button>
          </div>
        )}
      </div>
    </>
  );

  return createPortal(
    <div
      className={`spl${closing ? ' spl-closing' : ''}${stepPage ? ' spl-on-steps' : ''}${IN_APP ? ' spl-in-app' : ''}`}
      onKeyDown={e => {
        // Keeps the app's own shortcuts quiet while this is up
        e.stopPropagation();
        if (e.key === 'Escape' && canGoBack) back();
      }}
    >
      {!checking && (
        <>
          <div className="spl-ambient" aria-hidden="true">
            {/* The backdrop: generated covers, tilted, drifting slowly (CSS transform only) */}
            <div className="spl-wall">
              {wallCovers().map((src, i) => (
                <img key={i} src={src} alt="" decoding="async" draggable={false} />
              ))}
            </div>
          </div>

          {stepPage ? (
            // The phone: Back and the step dots on top, a big title, the field near the top, the button pinned
            // just above the keyboard. A solid page over the wall keeps the field calm.
            <form
              className="spl-steps"
              ref={formRef}
              noValidate
              onSubmit={e => {
                if (step === 'done') {
                  e.preventDefault();
                  close();
                } else submit(e);
              }}
              aria-label={signingIn ? 'Sign in' : 'Create an account'}
            >
              <div className="spl-steps-top">
                {canGoBack && (
                  <button
                    type="button"
                    className="spl-back"
                    disabled={busy}
                    // A tap on Back must not blur the field first: that would drop the keyboard mid-slide
                    onPointerDown={e => e.preventDefault()}
                    onClick={back}
                  >
                    <ChevronLeft aria-hidden="true" />
                    Back
                  </button>
                )}
                {step !== 'done' && (
                  <div className="spl-dots" role="img" aria-label={`Step ${at} of ${inFlow}`}>
                    {Array.from({ length: Math.max(inFlow, 0) }, (_, i) => (
                      <span key={i} data-dot={i === at - 1 ? 'now' : i < at - 1 ? 'past' : 'next'} />
                    ))}
                  </div>
                )}
              </div>
              <div className="spl-steps-track">{stepSlides}</div>
              <button className="spl-go spl-pinned" disabled={busy} onPointerDown={e => e.preventDefault()}>
                {actionLabel}
              </button>
            </form>
          ) : (
            <main className="spl-page">
              <div className="spl-top">
                <div className="spl-brand">
                  <YamaMark />
                  Yama
                </div>
                <span className="spl-pill">
                  <MonitorSmartphone aria-hidden="true" />
                  Mac, iPhone & iPad <em>· beta soon</em>
                </span>
              </div>

              <div className="spl-about">
                <h1>Archive, share, discover.</h1>
                <p className="spl-lead">
                  A music library you keep yourself. File albums and tracks into crates, score what you hear, send
                  friends links that open in their apps, and dig through a catalog of 40 million tracks.
                </p>
              </div>

              {/* The website advertises the apps; inside the app (Capacitor) the chips are hidden by CSS */}
              <ul className="spl-apps" aria-label="Yama apps">
                {APPS.map(({ name, Icon }) => (
                  <li key={name} className="spl-app">
                    <Icon aria-hidden="true" />
                    <span>
                      <b>
                        <span className="spl-app-yama">Yama </span>for {name}
                      </b>
                      <small>{APP_STATUS}</small>
                    </span>
                  </li>
                ))}
              </ul>

              <form
                className="spl-form"
                ref={formRef}
                noValidate
                onSubmit={submit}
                aria-label="Create an account or sign in"
              >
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
                    <button
                      type="button"
                      className={registrationOpen ? 'spl-alt' : 'spl-go'}
                      onClick={() => go('in', 1)}
                    >
                      Sign in
                    </button>
                  </div>
                  {!authRequired && (
                    <button type="button" className="spl-link" onClick={close}>
                      Continue without an account, saved in this browser
                    </button>
                  )}
                </div>

                {/* On the phone the card is the welcome alone: its buttons open the full-screen steps */}
                {!phone && stepSlides}

                {!phone && (
                  <div className="spl-foot">
                    <button type="button" className="spl-link" hidden={!canGoBack} disabled={busy} onClick={back}>
                      Back
                    </button>
                    <span aria-live="polite">{canGoBack ? `Step ${at} of ${last - 1}` : ''}</span>
                  </div>
                )}
              </form>
            </main>
          )}
        </>
      )}
    </div>,
    document.body
  );
};
