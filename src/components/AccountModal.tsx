import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, LogOut, Trash2, UserPlus } from 'lucide-react';
import { logoutAccount } from '../api';
import { confirmDiscardUnsaved } from '../services/unsavedGuard';
import {
  accountApi,
  type AccountEvent,
  type AccountOverview,
  type AccountSession,
  type ManagedAccount,
} from '../services/accountApi';
import { ROLES, parseRole, roleLabel, type UserRole } from '../services/roles';
import type { AuthUserInfo } from '../types';
import { confirmDialog, promptDialog } from './AppDialog';
import { PageRow, PageSection, PageSwitch } from './PageShell';
import './AccountModal.css';

interface Props {
  user: AuthUserInfo;
  onSignedOut: () => void;
  onUserChange: (user: AuthUserInfo) => void;
  /** Opens Index › Account › Delete account. */
  onDeleteAccount: () => void;
}

type Section = 'account' | 'security' | 'people' | 'activity';
type Feedback = { ok: boolean; message: string } | null;

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Security' },
];

const ADMIN_SECTIONS: { id: Section; label: string }[] = [
  { id: 'people', label: 'People' },
  { id: 'activity', label: 'Activity' },
];

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/** SQLite writes UTC without saying so; sessions use ISO. */
function formatWhen(raw: string | null): string {
  if (!raw) return 'never';
  const date = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime())
    ? raw
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function describeDevice(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Unknown browser';
  const system = /iPhone|iPad/.test(userAgent)
    ? 'iOS'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : '';
  return system ? `${browser} on ${system}` : browser;
}

const FeedbackLine: React.FC<{ feedback: Feedback }> = ({ feedback }) =>
  feedback && (
    <div className={`page-feedback ${feedback.ok ? 'is-ok' : 'is-error'}`} role="status">
      {feedback.message}
    </div>
  );

const RoleBadge: React.FC<{ role: UserRole }> = ({ role }) => (
  <span className={`account-role is-${role}`}>{roleLabel(role)}</span>
);

/** Account: the Index drawer's Account page (Index › Account), for a signed-in user. */
export const AccountPanel: React.FC<Props> = ({ user, onSignedOut, onUserChange, onDeleteAccount }) => {
  const [section, setSection] = useState<Section>('account');
  const role = parseRole(user.role);
  const isAdministrator = role === 'administrator';
  // Giving up the role while on an administrator page must not leave that page open
  const current = isAdministrator || section === 'account' || section === 'security' ? section : 'account';
  const sections = isAdministrator ? [...SECTIONS, ...ADMIN_SECTIONS] : SECTIONS;

  return (
    <div className="ix-subpage ix-settings ix-account">
      {sections.length > 1 && (
        <div className="ix-switch" role="group" aria-label="Account section">
          {sections.map(item => (
            <button
              key={item.id}
              type="button"
              className="ix-switch-btn"
              aria-pressed={current === item.id}
              onClick={() => setSection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      {current === 'account' && (
        <AccountSection
          user={user}
          role={role}
          onUserChange={onUserChange}
          onSignedOut={onSignedOut}
          onDeleteAccount={onDeleteAccount}
        />
      )}
      {current === 'security' && <SecuritySection email={user.email} />}
      {current === 'people' && <PeopleSection user={user} onUserChange={onUserChange} />}
      {current === 'activity' && <ActivitySection />}
    </div>
  );
};

const AccountSection: React.FC<{
  user: AuthUserInfo;
  role: UserRole;
  onUserChange: Props['onUserChange'];
  onSignedOut: () => void;
  onDeleteAccount: () => void;
}> = ({ user, role, onUserChange, onSignedOut, onDeleteAccount }) => {
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const saveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await accountApi.changeEmail(email, password);
      setEmail(res.email);
      setPassword('');
      onUserChange({ ...user, email: res.email });
      setFeedback({ ok: true, message: 'Email changed' });
    } catch (err) {
      setFeedback({ ok: false, message: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageSection title={user.displayName}>
        <PageRow title="Role" description={ROLES.find((r) => r.id === role)?.description}>
          <RoleBadge role={role} />
        </PageRow>
        <PageRow title="Signed in" description={user.email}>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              // Unsaved profile edits are asked about first
              if (!(await confirmDiscardUnsaved())) return;
              setBusy(true);
              await logoutAccount();
              onSignedOut();
            }}
          >
            <LogOut size={13} />
            <span>Sign out</span>
          </button>
        </PageRow>
      </PageSection>

      <PageSection title="Email" description="You sign in with this address.">
        <form className="account-form" onSubmit={saveEmail}>
          <label className="account-field">
            New email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="account-field">
            Current password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !password || email.trim() === user.email}>
            Change email
          </button>
        </form>
        <FeedbackLine feedback={feedback} />
      </PageSection>

      <PageSection title="Privacy">
        <PageRow title="Privacy policy" description="What Yama keeps, why, and how to remove it.">
          <a className="account-link-btn" href="/privacy" target="_blank" rel="noopener">
            <span>Privacy</span>
            <ExternalLink size={12} />
          </a>
        </PageRow>
      </PageSection>

      <div className="account-danger-zone">
        <PageSection title="Delete account" description="Removes your account, library and everything tied to it. Immediate and permanent.">
          <div className="page-actions">
            <button type="button" className="danger" onClick={onDeleteAccount}>
              <Trash2 size={13} />
              <span>Delete account…</span>
            </button>
          </div>
        </PageSection>
      </div>
    </>
  );
};

const SecuritySection: React.FC<{ email: string }> = ({ email }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [sessions, setSessions] = useState<AccountSession[] | null>(null);
  const [sessionError, setSessionError] = useState<Feedback>(null);

  const loadSessions = useCallback(async () => {
    try {
      setSessions((await accountApi.sessions()).sessions);
      setSessionError(null);
    } catch (err) {
      setSessionError({ ok: false, message: messageOf(err) });
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await accountApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ ok: true, message: 'Password changed. Other devices were signed out.' });
      await loadSessions();
    } catch (err) {
      setFeedback({ ok: false, message: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await loadSessions();
    } catch (err) {
      setSessionError({ ok: false, message: messageOf(err) });
    }
  };

  return (
    <>
      <PageSection title="Password" description="Changing it signs out your other devices.">
        <form className="account-form" onSubmit={savePassword}>
          {/* Lets password managers match the change to this account */}
          <input type="email" hidden readOnly autoComplete="username" value={email} />
          <label className="account-field">
            Current password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </label>
          <label className="account-field">
            New password
            <input
              type="password"
              required
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !currentPassword || newPassword.length < 8}>
            Change password
          </button>
        </form>
        <FeedbackLine feedback={feedback} />
      </PageSection>

      <PageSection title="Devices" description="Where this account is signed in.">
        {sessions?.map((s) => (
          <PageRow
            key={s.id}
            title={describeDevice(s.userAgent)}
            description={`${s.ip ? `${s.ip} · ` : ''}last used ${formatWhen(s.lastSeenAt)}`}
          >
            {s.current ? (
              <span className="page-section-status is-on">This device</span>
            ) : (
              <button type="button" onClick={() => revoke(() => accountApi.revokeSession(s.id))}>
                Sign out
              </button>
            )}
          </PageRow>
        ))}
        <FeedbackLine feedback={sessionError} />
        {(sessions?.length ?? 0) > 1 && (
          <div className="page-actions">
            <button type="button" onClick={() => revoke(accountApi.revokeOtherSessions)}>
              Sign out all other devices
            </button>
          </div>
        )}
      </PageSection>
    </>
  );
};

const PASSWORD_MIN = 8;
const passwordProblem = (value: string) =>
  value.length >= PASSWORD_MIN ? null : `Use at least ${PASSWORD_MIN} characters. You have ${value.length}.`;

const PeopleSection: React.FC<{ user: AuthUserInfo; onUserChange: Props['onUserChange'] }> = ({
  user,
  onUserChange,
}) => {
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');

  /** Runs one change; the server answers with the fresh list. */
  const run = async (action: () => Promise<AccountOverview>): Promise<boolean> => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = await action();
      setOverview(next);
      const self = next.accounts.find((a) => a.id === user.id);
      if (self && self.role !== user.role) onUserChange({ ...user, role: self.role });
      return true;
    } catch (err) {
      setFeedback({ ok: false, message: messageOf(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(accountApi.accounts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeRole = async (person: ManagedAccount, role: UserRole) => {
    const isSelf = person.id === user.id;
    if (role === 'administrator' || isSelf) {
      const ok = await confirmDialog({
        title: isSelf ? 'Change your own role?' : `Make ${person.displayName} an administrator?`,
        message: isSelf
          ? 'You will lose access to People and Activity. Another administrator has to give it back.'
          : 'They will be able to manage every account, including yours.',
        confirmLabel: 'Change role',
        danger: isSelf,
      });
      if (!ok) return;
    }
    await run(() => accountApi.updateAccount(person.id, { role }));
  };

  const toggleSuspended = async (person: ManagedAccount) => {
    if (person.status === 'active') {
      const ok = await confirmDialog({
        title: `Suspend ${person.displayName}?`,
        message: 'They are signed out everywhere and cannot sign in. Their library is kept.',
        confirmLabel: 'Suspend',
        danger: true,
      });
      if (!ok) return;
    }
    await run(() =>
      accountApi.updateAccount(person.id, { status: person.status === 'active' ? 'suspended' : 'active' })
    );
  };

  const resetPassword = async (person: ManagedAccount) => {
    const password = await promptDialog({
      title: `New password for ${person.displayName}`,
      message: 'They are signed out everywhere. Pass the password on to them; they can change it later.',
      label: 'New password',
      confirmLabel: 'Set password',
      validate: passwordProblem,
    });
    if (password === null) return;
    const ok = await run(() => accountApi.setPassword(person.id, password));
    if (ok) setFeedback({ ok: true, message: `${person.displayName} has a new password.` });
  };

  const addAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(newPassword);
    if (problem) {
      setFeedback({ ok: false, message: problem });
      return;
    }
    const name = displayName.trim() || email;
    const ok = await run(() =>
      accountApi.createAccount({ email, displayName, role: newRole, password: newPassword })
    );
    if (!ok) return;
    setEmail('');
    setDisplayName('');
    setNewPassword('');
    setNewRole('user');
    setFeedback({ ok: true, message: `Added ${name}. Pass the password on to them.` });
  };

  return (
    <>
      <PageSection
        title="People"
        status={overview ? `${overview.accounts.length} account${overview.accounts.length === 1 ? '' : 's'}` : undefined}
      >
        <FeedbackLine feedback={feedback} />
        {overview?.accounts.map((person) => (
          <div key={person.id} className={`account-person ${person.status === 'suspended' ? 'is-suspended' : ''}`}>
            <PageRow
              title={`${person.displayName}${person.id === user.id ? ' (you)' : ''}`}
              description={
                <>
                  {person.email}
                  <br />
                  {person.status === 'suspended'
                    ? 'Suspended'
                    : person.hasPassword
                      ? `Last sign-in ${formatWhen(person.lastLoginAt)}`
                      : 'Has not set a password yet'}
                </>
              }
            >
              <div className="account-controls">
                <select
                  aria-label={`Role for ${person.displayName}`}
                  value={person.role}
                  disabled={busy}
                  onChange={(e) => void changeRole(person, parseRole(e.target.value))}
                >
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {person.id !== user.id && (
                  <>
                    {person.status === 'active' && (
                      <button type="button" disabled={busy} onClick={() => void resetPassword(person)}>
                        Reset password
                      </button>
                    )}
                    {person.sessions > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => accountApi.signOutAccount(person.id))}
                      >
                        Sign out
                      </button>
                    )}
                    <button
                      type="button"
                      className={person.status === 'active' ? 'danger' : ''}
                      disabled={busy}
                      onClick={() => void toggleSuspended(person)}
                    >
                      {person.status === 'active' ? 'Suspend' : 'Reactivate'}
                    </button>
                  </>
                )}
              </div>
            </PageRow>
          </div>
        ))}
      </PageSection>

      <PageSection title="Roles">
        {ROLES.filter((r) => r.id !== 'user').map((r) => (
          <PageRow key={r.id} title={r.label} description={r.description} />
        ))}
      </PageSection>

      <PageSection title="Add an account" description="Pick a first password and pass it on. They can change it later.">
        <form className="account-form" onSubmit={addAccount}>
          <label className="account-field">
            Email
            <input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="account-field">
            Display name
            <input type="text" maxLength={80} autoComplete="off" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="account-field">
            Password
            <input
              type="text"
              minLength={PASSWORD_MIN}
              maxLength={256}
              autoComplete="off"
              spellCheck={false}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </label>
          <label className="account-field">
            Role
            <select value={newRole} onChange={(e) => setNewRole(parseRole(e.target.value))}>
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || !email.trim() || !newPassword}>
            <UserPlus size={13} />
            <span>Add account</span>
          </button>
        </form>
      </PageSection>

      {overview && (
        <PageSection title="Registration">
          <PageRow title="Anyone can create an account" description="When off, only administrators can add accounts.">
            <PageSwitch
              label="Anyone can create an account"
              checked={overview.registrationOpen}
              disabled={busy}
              onChange={(open) => void run(() => accountApi.setRegistrationOpen(open))}
            />
          </PageRow>
        </PageSection>
      )}
    </>
  );
};

function describeEvent(e: AccountEvent): string {
  const [from = '', to = ''] = e.detail.split(' > ');
  switch (e.action) {
    case 'registered':
      return 'Created their account';
    case 'created':
      return `Account added (${roleLabel(e.detail)})`;
    case 'signed_in':
      return 'Signed in';
    case 'sign_in_failed':
      return 'Wrong password at sign-in';
    case 'password_changed':
      return 'Changed password';
    case 'password_reset':
      return 'Password set by an administrator';
    case 'email_changed':
      return `Changed email from ${from} to ${to}`;
    case 'reset_code_issued':
      return 'Password code issued';
    case 'role_changed':
      return `Role changed from ${roleLabel(from)} to ${roleLabel(to)}`;
    case 'suspended':
      return 'Suspended';
    case 'reactivated':
      return 'Reactivated';
    case 'sessions_revoked':
      return `Signed out of ${e.detail} device${e.detail === '1' ? '' : 's'}`;
    case 'registration_changed':
      return `Registration ${e.detail}`;
    default:
      return e.action;
  }
}

const ActivitySection: React.FC = () => {
  const [events, setEvents] = useState<AccountEvent[] | null>(null);
  const [error, setError] = useState<Feedback>(null);

  useEffect(() => {
    accountApi
      .events()
      .then((res) => setEvents(res.events))
      .catch((err) => setError({ ok: false, message: messageOf(err) }));
  }, []);

  return (
    <PageSection title="Activity" description="The last 100 sign-ins and account changes.">
      <FeedbackLine feedback={error} />
      {events?.length === 0 && <div className="page-feedback">Nothing yet.</div>}
      {events?.map((e) => {
        const by =
          e.actorId === null
            ? e.action === 'sign_in_failed'
              ? ''
              : ' · by command line'
            : e.actorId !== e.userId
              ? ` · by ${e.actorName || 'a removed account'}`
              : '';
        return (
          <PageRow
            key={e.id}
            title={`${e.userName || 'Removed account'}: ${describeEvent(e)}`}
            description={`${formatWhen(e.createdAt)}${by}${e.ip && e.actorId !== null ? ` · ${e.ip}` : ''}`}
          />
        );
      })}
    </PageSection>
  );
};
