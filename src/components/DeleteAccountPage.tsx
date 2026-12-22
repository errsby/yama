/**
 * Index › Account › Delete account. Signed-in only: asks for the password and the word DELETE, then the
 * server removes the account and everything it owns (DELETE /api/auth/account) and signs this device out.
 */
import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { accountApi } from '../services/accountApi';
import { PageSection } from './PageShell';
import './AccountModal.css';

const CONFIRM_WORD = 'DELETE';

/** What goes, in the words the policy uses. */
export const DELETED_WITH_ACCOUNT = [
  'Your library: folders, crates, albums and tracks',
  'Ratings, reviews, notes, Standouts and completion',
  'Recently Played and your linked Deezer session',
  'Follows, followers, friends, blocks and reports you made',
  'Music sent and received, notifications, reactions and activity',
  'Your profile, username, avatar and uploaded images',
  'Settings, linked services and sign-ins on every device',
];

interface Props {
  email: string;
  onDeleted: () => void;
  onCancel: () => void;
}

export const DeleteAccountPage: React.FC<Props> = ({ email, onDeleted, onCancel }) => {
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = !!password && word.trim() === CONFIRM_WORD && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      await accountApi.deleteAccount(password);
      setPassword('');
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The server did not answer. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="ix-subpage ix-settings ix-account account-delete">
      <PageSection
        title="This can’t be undone"
        description={
          <>
            Deleting <b>{email}</b> is immediate and permanent. These are removed from Yama’s server:
          </>
        }
      >
        <ul className="account-delete-list">
          {DELETED_WITH_ACCOUNT.map(item => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="page-section-desc">
          Shared catalogue data (artists, albums and their artwork) stays. A library saved in this browser while signed
          out is not touched. To keep a copy first, use Settings › Backup.
        </p>
      </PageSection>

      <PageSection title="Confirm">
        <form className="account-form account-delete-form" onSubmit={submit}>
          <input type="email" hidden readOnly autoComplete="username" value={email} />
          <label className="account-field">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={e => {
                setPassword(e.target.value);
                setError('');
              }}
            />
          </label>
          <label className="account-field">
            Type {CONFIRM_WORD} to confirm
            <input
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder={CONFIRM_WORD}
              value={word}
              onChange={e => setWord(e.target.value)}
            />
          </label>
          <div className="account-delete-actions">
            <button type="button" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="danger" disabled={!ready}>
              <Trash2 size={13} />
              <span>{busy ? 'Deleting…' : 'Delete account'}</span>
            </button>
          </div>
        </form>
        {error && (
          <div className="page-feedback is-error" role="alert">
            {error}
          </div>
        )}
      </PageSection>
    </div>
  );
};
