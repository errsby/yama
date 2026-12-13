import React, { useCallback, useEffect, useState } from 'react';
import { HealingSection } from './HealingSection';
import { PlaybackSection } from './PlaybackSection';
import { confirmDialog, promptDialog } from '../components/AppDialog';
import { ROLES, type UserRole } from '../services/roles';
import './control.css';

interface Status {
  viewer: { name: string; role: string; isAdmin: boolean };
  server: { startedAt: string; bun: string };
  services: {
    app: { ok: boolean; ms: number };
    catalogSearch: { ok: boolean; ms: number };
    harvester: { running: boolean; artistsProcessed: number; progressPercent: number; currentArtist: string | null };
  };
  settings: { signInRequired: boolean; registrationOpen: boolean };
  library: { sizeBytes: number; accounts: number; suspended: number; crates: number; tracks: number };
  catalog: { sizeBytes: number; artists: number; albums: number; recordings: number };
  disk: { free: number; total: number } | null;
}

interface Account {
  id: string;
  email: string;
  displayName: string;
  username: string;
  role: UserRole;
  status: 'active' | 'suspended';
  hasPassword: boolean;
  sessions: number;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AccountEvent {
  id: number;
  action: string;
  detail: string;
  createdAt: string;
  userName: string | null;
  actorName: string | null;
}

interface Backup {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

interface Integrity {
  running: boolean;
  deep: boolean;
  percent: number;
  currentStep: string;
  healthy: boolean;
  issuesFound: number;
  repairsApplied: number;
  finishedAt: number | null;
  error: string | null;
}

/** Same-origin on manage.<domain> and :3002 */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `The server answered ${res.status}`);
  return body as T;
}

const bytes = (n: number) => {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${units[i]}`;
};
const num = (n: number) => n.toLocaleString();
/** Stored times are UTC, with or without a zone */
const when = (raw: string | number | null | undefined) => {
  if (!raw) return 'Never';
  const d = typeof raw === 'number' ? new Date(raw) : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? String(raw) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

const EVENT_LABELS: Record<string, string> = {
  created: 'Account created',
  registered: 'Signed up',
  signed_in: 'Signed in',
  sign_in_failed: 'Failed sign-in',
  role_changed: 'Role changed',
  suspended: 'Suspended',
  reactivated: 'Reactivated',
  reset_code_issued: 'Password code issued',
  password_reset: 'Password set by an administrator',
  password_changed: 'Password changed',
  email_changed: 'Email changed',
  sessions_revoked: 'Signed out elsewhere',
  registration_changed: 'Sign-ups changed',
  username_changed: 'Username changed',
};

const Section: React.FC<{ title: string; note?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  note,
  actions,
  children,
}) => (
  <section className="ctl-section">
    <div className="ctl-section-head">
      <div>
        <h2>{title}</h2>
        {note && <p className="ctl-note">{note}</p>}
      </div>
      {actions && <div className="ctl-actions">{actions}</div>}
    </div>
    {children}
  </section>
);

const PASSWORD_MIN = 8;
const passwordProblem = (value: string) =>
  value.length >= PASSWORD_MIN ? null : `Use at least ${PASSWORD_MIN} characters. You have ${value.length}.`;

const Dot: React.FC<{ state: 'ok' | 'off' | 'bad' }> = ({ state }) => <span className={`ctl-dot ctl-dot-${state}`} aria-hidden="true" />;

export const ControlPage: React.FC<{ appUrl: string; onOpenTool: (tool: 'studio' | 'database') => void }> = ({ appUrl, onOpenTool }) => {
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [events, setEvents] = useState<AccountEvent[]>([]);
  const [backups, setBackups] = useState<{ list: Backup[]; folder: string }>({ list: [], folder: '' });
  const [integrity, setIntegrity] = useState<Integrity | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');
  const [newAccount, setNewAccount] = useState({ email: '', displayName: '', password: '', role: 'user' as UserRole });

  const isAdmin = Boolean(status?.viewer.isAdmin);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await call<Status>('/api/control/status'));
      setStatusError('');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Status is unavailable');
    }
  }, []);

  const loadAdmin = useCallback(async () => {
    const [a, e, b] = await Promise.all([
      call<{ accounts: Account[] }>('/api/admin/accounts'),
      call<{ events: AccountEvent[] }>('/api/admin/events'),
      call<{ backups: Backup[]; folder: string }>('/api/control/backups'),
    ]);
    setAccounts(a.accounts);
    setEvents(e.events);
    setBackups({ list: b.backups, folder: b.folder });
  }, []);

  useEffect(() => {
    void loadStatus();
    void call<Integrity>('/api/curator/db/integrity').then(setIntegrity, () => {});
    const timer = window.setInterval(() => void loadStatus(), 30_000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  useEffect(() => {
    if (isAdmin) void loadAdmin().catch(err => setNotice({ kind: 'bad', text: err.message }));
  }, [isAdmin, loadAdmin]);

  // Poll only while a check runs
  useEffect(() => {
    if (!integrity?.running) return;
    const timer = window.setInterval(() => {
      void call<Integrity>('/api/curator/db/integrity').then(setIntegrity, () => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [integrity?.running]);

  /** Runs an action, shows its outcome, and refreshes what it may have changed. */
  const act = async (key: string, run: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setNotice(null);
    try {
      await run();
      if (done) setNotice({ kind: 'ok', text: done });
      await Promise.all([loadStatus(), isAdmin ? loadAdmin() : Promise.resolve()]);
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'That did not work' });
    } finally {
      setBusy('');
    }
  };

  const toggleSignups = async () => {
    if (!status) return;
    const open = !status.settings.registrationOpen;
    const ok = await confirmDialog({
      title: open ? 'Open sign-ups?' : 'Close sign-ups?',
      message: open
        ? 'Anyone who visits the site can create an account.'
        : 'Only people you add here can get an account. Existing accounts are not affected.',
      confirmLabel: open ? 'Open sign-ups' : 'Close sign-ups',
    });
    if (!ok) return;
    void act('signups', () => call('/api/admin/registration', { method: 'PUT', body: JSON.stringify({ open }) }), open ? 'Sign-ups are open.' : 'Sign-ups are closed.');
  };

  const changeRole = (a: Account, role: UserRole) =>
    act(`role:${a.id}`, () => call(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ role }) }), `${a.displayName} is now ${ROLES.find(r => r.id === role)?.label}.`);

  const toggleSuspend = async (a: Account) => {
    const suspend = a.status === 'active';
    const ok = await confirmDialog({
      title: suspend ? `Suspend ${a.displayName}?` : `Reactivate ${a.displayName}?`,
      message: suspend
        ? 'They are signed out everywhere and cannot sign in. Their library and profile stay, hidden from others.'
        : 'They can sign in again and their profile is visible again.',
      confirmLabel: suspend ? 'Suspend' : 'Reactivate',
      danger: suspend,
    });
    if (!ok) return;
    void act(`status:${a.id}`, () => call(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ status: suspend ? 'suspended' : 'active' }) }), suspend ? `${a.displayName} is suspended.` : `${a.displayName} is active again.`);
  };

  const signOutEverywhere = async (a: Account) => {
    const ok = await confirmDialog({
      title: `Sign ${a.displayName} out everywhere?`,
      message: 'Every device they are signed in on has to sign in again.',
      confirmLabel: 'Sign out everywhere',
    });
    if (!ok) return;
    void act(`out:${a.id}`, () => call(`/api/admin/accounts/${a.id}/sign-out`, { method: 'POST' }), `${a.displayName} is signed out everywhere.`);
  };

  const setPassword = async (a: Account) => {
    const password = await promptDialog({
      title: `New password for ${a.displayName}`,
      message: 'They are signed out everywhere. Pass the password on to them; they can change it later.',
      label: 'New password',
      confirmLabel: 'Set password',
      validate: passwordProblem,
    });
    if (password === null) return;
    void act(
      `password:${a.id}`,
      () => call(`/api/admin/accounts/${a.id}/password`, { method: 'POST', body: JSON.stringify({ password }) }),
      `${a.displayName} has a new password.`
    );
  };

  const addAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const email = newAccount.email.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setNotice({ kind: 'bad', text: 'Enter a full email address, like you@example.com.' });
      return;
    }
    const problem = passwordProblem(newAccount.password);
    if (problem) {
      setNotice({ kind: 'bad', text: problem });
      return;
    }
    const who = newAccount.displayName.trim() || email;
    void act(
      'add',
      async () => {
        await call('/api/admin/accounts', {
          method: 'POST',
          body: JSON.stringify({
            email,
            displayName: newAccount.displayName.trim(),
            role: newAccount.role,
            password: newAccount.password,
          }),
        });
        setNewAccount({ email: '', displayName: '', password: '', role: 'user' });
      },
      `Added ${who}. Pass the password on to them.`
    );
  };

  const runCheck = async (deep: boolean) => {
    const ok = await confirmDialog({
      title: deep ? 'Run a full check?' : 'Run a quick check?',
      message: deep
        ? 'Reads every row of the catalog. This can take an hour or more and pauses the harvester meanwhile. Problems it finds are repaired.'
        : 'Checks both databases, the search index and uploaded images, and repairs what it can. Takes a few minutes.',
      confirmLabel: deep ? 'Run full check' : 'Run quick check',
    });
    if (!ok) return;
    void act('check', async () => {
      const res = await call<{ status: Integrity }>('/api/curator/db/integrity', { method: 'POST', body: JSON.stringify({ deep }) });
      setIntegrity(res.status);
    });
  };

  const shown = accounts.filter(a => {
    const q = query.trim().toLowerCase();
    return !q || [a.displayName, a.email, a.username].some(v => (v || '').toLowerCase().includes(q));
  });
  const s = status;

  return (
    <div className="ctl">
      <header className="ctl-top">
        <div className="ctl-brand">
          <img src="./icon.svg" alt="" width={28} height={28} />
          <div>
            <h1>Yama Control</h1>
            {s && (
              <p>
                Signed in as {s.viewer.name || 'a curator'}, {s.viewer.role}
              </p>
            )}
          </div>
        </div>
        <a className="ctl-btn" href={appUrl} target="_blank" rel="noopener noreferrer">
          Open Yama
        </a>
      </header>

      {notice && (
        <div className={`ctl-notice ctl-notice-${notice.kind}`} role="status">
          {notice.text}
          <button type="button" className="ctl-link" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <Section title="Status" note={s ? `Server started ${when(s.server.startedAt)}. Refreshes every 30 seconds.` : undefined}>
        {statusError && <p className="ctl-bad">{statusError}</p>}
        {s && (
          <dl className="ctl-list">
            <div>
              <dt>
                <Dot state={s.services.app.ok ? 'ok' : 'bad'} />
                Site
              </dt>
              <dd>{s.services.app.ok ? `Up, answered in ${s.services.app.ms} ms` : 'Not answering'}</dd>
            </div>
            <div>
              <dt>
                <Dot state={s.services.catalogSearch.ok ? 'ok' : 'bad'} />
                Catalog search
              </dt>
              <dd>{s.services.catalogSearch.ok ? `Up, answered in ${s.services.catalogSearch.ms} ms` : 'Not answering'}</dd>
            </div>
            <div>
              <dt>
                <Dot state={s.services.harvester.running ? 'ok' : 'off'} />
                Harvester
              </dt>
              <dd>
                {s.services.harvester.running
                  ? `Running${s.services.harvester.currentArtist ? `, on ${s.services.harvester.currentArtist}` : ''}. ${num(s.services.harvester.artistsProcessed)} artists done.`
                  : 'Stopped. It fills in Deezer details for the catalog; it runs as its own service on the server.'}
              </dd>
            </div>
            <div>
              <dt>
                <Dot state={s.settings.signInRequired ? 'ok' : 'off'} />
                Sign-in required
              </dt>
              <dd>
                {s.settings.signInRequired
                  ? 'Yes. Visitors must sign in to use the site.'
                  : 'No. Visitors can browse without an account; only accounts save to the server.'}{' '}
                <span className="ctl-dim">Set by AUTH_REQUIRED in the server’s .env file.</span>
              </dd>
            </div>
          </dl>
        )}
      </Section>

      {s && (
        <Section title="Storage">
          <dl className="ctl-list ctl-list-cols">
            <div>
              <dt>Library</dt>
              <dd>
                {bytes(s.library.sizeBytes)}: {num(s.library.accounts)} accounts, {num(s.library.crates)} crates, {num(s.library.tracks)} tracks
              </dd>
            </div>
            <div>
              <dt>Catalog</dt>
              <dd>
                {bytes(s.catalog.sizeBytes)}: about {num(s.catalog.artists)} artists, {num(s.catalog.albums)} albums, {num(s.catalog.recordings)} recordings
              </dd>
            </div>
            {s.disk && (
              <div>
                <dt>Disk</dt>
                <dd className={s.disk.free < 10 * 1024 ** 3 ? 'ctl-bad' : undefined}>
                  {bytes(s.disk.free)} free of {bytes(s.disk.total)}
                </dd>
              </div>
            )}
          </dl>
        </Section>
      )}

      {s && !isAdmin && (
        <Section title="Accounts">
          <p className="ctl-note">Account tools and backups are for administrators. You can use the status above and the tools below.</p>
        </Section>
      )}

      {isAdmin && s && (
        <>
          <Section
            title="Sign-ups"
            note={s.settings.registrationOpen ? 'Open: anyone can create an account.' : 'Closed: only accounts you add below.'}
            actions={
              <button type="button" className="ctl-btn" disabled={busy === 'signups'} onClick={() => void toggleSignups()}>
                {s.settings.registrationOpen ? 'Close sign-ups' : 'Open sign-ups'}
              </button>
            }
          >
            {null}
          </Section>

          <Section
            title="Accounts"
            note={`${num(accounts.length)} accounts${s.library.suspended ? `, ${num(s.library.suspended)} suspended` : ''}.`}
            actions={
              <input
                className="ctl-input"
                type="search"
                placeholder="Find by name, username or email"
                aria-label="Find an account"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            }
          >
            <div className="ctl-table-wrap">
              <table className="ctl-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Role</th>
                    <th>Last sign-in</th>
                    <th className="ctl-num">Devices</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map(a => (
                    <tr key={a.id} className={a.status === 'suspended' ? 'ctl-row-off' : undefined}>
                      <td>
                        <div className="ctl-person">
                          <strong>{a.displayName}</strong>
                          {a.username && (
                            <a href={`${appUrl.replace(/\/$/, '')}/${a.username}`} target="_blank" rel="noopener noreferrer">
                              @{a.username}
                            </a>
                          )}
                          <span className="ctl-dim">{a.email}</span>
                          {a.status === 'suspended' && <span className="ctl-tag ctl-tag-bad">Suspended</span>}
                          {!a.hasPassword && a.status === 'active' && <span className="ctl-tag">No password yet</span>}
                        </div>
                      </td>
                      <td>
                        <select
                          className="ctl-input"
                          aria-label={`Role for ${a.displayName}`}
                          value={a.role}
                          disabled={busy === `role:${a.id}`}
                          onChange={e => void changeRole(a, e.target.value as UserRole)}
                        >
                          {ROLES.map(r => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{when(a.lastLoginAt)}</td>
                      <td className="ctl-num">{a.sessions}</td>
                      <td>
                        <div className="ctl-row-actions">
                          {a.status === 'active' && (
                            <button type="button" className="ctl-link" onClick={() => void setPassword(a)}>
                              Set password
                            </button>
                          )}
                          {a.sessions > 0 && (
                            <button type="button" className="ctl-link" onClick={() => void signOutEverywhere(a)}>
                              Sign out
                            </button>
                          )}
                          <button type="button" className={a.status === 'active' ? 'ctl-link ctl-link-bad' : 'ctl-link'} onClick={() => void toggleSuspend(a)}>
                            {a.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={5} className="ctl-dim">
                        {accounts.length ? 'No account matches that.' : 'No accounts yet.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <form className="ctl-add" onSubmit={addAccount}>
              <h3>Add an account</h3>
              <p className="ctl-note">Pick a first password and pass it on. They can change it later.</p>
              <div className="ctl-add-row">
                <input
                  className="ctl-input"
                  type="email"
                  placeholder="Email"
                  aria-label="Email"
                  value={newAccount.email}
                  onChange={e => setNewAccount(v => ({ ...v, email: e.target.value }))}
                />
                <input
                  className="ctl-input"
                  placeholder="Display name (optional)"
                  aria-label="Display name"
                  maxLength={40}
                  value={newAccount.displayName}
                  onChange={e => setNewAccount(v => ({ ...v, displayName: e.target.value }))}
                />
                <input
                  className="ctl-input"
                  placeholder="Password (8+ characters)"
                  aria-label="Password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={256}
                  value={newAccount.password}
                  onChange={e => setNewAccount(v => ({ ...v, password: e.target.value }))}
                />
                <select
                  className="ctl-input"
                  aria-label="Role"
                  value={newAccount.role}
                  onChange={e => setNewAccount(v => ({ ...v, role: e.target.value as UserRole }))}
                >
                  {ROLES.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <button className="ctl-btn ctl-btn-primary" disabled={busy === 'add'}>
                  {busy === 'add' ? 'Adding…' : 'Add account'}
                </button>
              </div>
            </form>
          </Section>

          <Section title="Account activity" note="The latest sign-ins and changes to accounts.">
            <ol className="ctl-events">
              {events.slice(0, 30).map(e => (
                <li key={e.id}>
                  <span className="ctl-dim">{when(e.createdAt)}</span>
                  <span>
                    <strong>{EVENT_LABELS[e.action] || e.action.replace(/_/g, ' ')}</strong>
                    {e.detail ? `: ${e.detail}` : ''} · {e.userName || 'unknown account'}
                    {e.actorName && e.actorName !== e.userName ? `, by ${e.actorName}` : ''}
                  </span>
                </li>
              ))}
              {events.length === 0 && <li className="ctl-dim">Nothing yet.</li>}
            </ol>
          </Section>

          <Section
            title="Backups"
            note={
              <>
                A copy of the library: accounts, crates, ratings and profiles. The catalog is not included. Saved on the
                server in <code>{backups.folder || 'data/backups'}</code>; restoring one needs someone on the server.
              </>
            }
            actions={
              <button
                type="button"
                className="ctl-btn"
                disabled={busy === 'backup'}
                onClick={() => void act('backup', () => call('/api/control/backups', { method: 'POST' }), 'Backup saved.')}
              >
                {busy === 'backup' ? 'Backing up…' : 'Back up library now'}
              </button>
            }
          >
            {backups.list.length === 0 ? (
              <p className="ctl-dim">No backups made here yet.</p>
            ) : (
              <ul className="ctl-plain">
                {backups.list.slice(0, 10).map(b => (
                  <li key={b.name}>
                    <span>{when(b.createdAt)}</span>
                    <span className="ctl-dim">
                      {b.name}, {bytes(b.sizeBytes)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <Section
        title="Health check"
        note="Looks for damage in the databases, the search index and uploaded images, and repairs what it can."
        actions={
          <>
            <button type="button" className="ctl-btn" disabled={Boolean(integrity?.running) || busy === 'check'} onClick={() => void runCheck(false)}>
              Quick check
            </button>
            <button type="button" className="ctl-btn" disabled={Boolean(integrity?.running) || busy === 'check'} onClick={() => void runCheck(true)}>
              Full check
            </button>
          </>
        }
      >
        {integrity?.running ? (
          <div className="ctl-progress" role="status">
            <div className="ctl-bar">
              <span style={{ width: `${Math.max(3, integrity.percent)}%` }} />
            </div>
            <span>
              {integrity.currentStep}, {integrity.percent}%
            </span>
          </div>
        ) : integrity?.finishedAt ? (
          <p className={integrity.error || !integrity.healthy ? 'ctl-bad' : undefined}>
            Last check {when(integrity.finishedAt)}:{' '}
            {integrity.error
              ? `stopped with an error: ${integrity.error}`
              : integrity.healthy
                ? `healthy${integrity.repairsApplied ? `, ${integrity.repairsApplied} repairs made` : ''}.`
                : `${integrity.issuesFound} problems remain after ${integrity.repairsApplied} repairs. Open Database for details.`}
          </p>
        ) : (
          <p className="ctl-dim">No check since the server started.</p>
        )}
      </Section>

      <HealingSection isAdmin={isAdmin} />

      <PlaybackSection isAdmin={isAdmin} appUrl={appUrl} />

      <Section title="More tools" note="For detailed work. Most people never need these.">
        <div className="ctl-tools">
          <button type="button" className="ctl-tool" onClick={() => onOpenTool('studio')}>
            <strong>Curator Studio</strong>
            <span>Correct names, credits, artwork and details on artists, albums and tracks for everyone.</span>
          </button>
          <button type="button" className="ctl-tool" onClick={() => onOpenTool('database')}>
            <strong>Database</strong>
            <span>Browse and edit tables, run SQL, import catalog data, and export.</span>
          </button>
        </div>
      </Section>
    </div>
  );
};
