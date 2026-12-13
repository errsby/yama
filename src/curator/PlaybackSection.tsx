import React, { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../components/AppDialog';

/**
 * Playback on the Control page: Deezer is built in; Spotify and Apple Music are optional extra sources
 * listeners can link. Their credentials are kept by the server (server/playbackProviders.ts), so no .env
 * variables are needed. Anyone on the panel sees whether they are set up; administrators change them.
 * Secrets are never sent back: the panel only learns whether the Apple key is set.
 */

interface View {
  deezer: { builtIn: true; note: string };
  spotify: { enabled: boolean; ready: boolean; clientId: string; redirectPath: string; locked: { clientId: boolean } };
  apple: {
    enabled: boolean;
    ready: boolean;
    teamId: string;
    keyId: string;
    privateKeySet: boolean;
    origins: string[];
    locked: { teamId: boolean; keyId: boolean; privateKey: boolean };
  };
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `The server answered ${res.status}`);
  return data as T;
}

const Dot: React.FC<{ state: 'ok' | 'off' | 'bad' }> = ({ state }) => <span className={`ctl-dot ctl-dot-${state}`} aria-hidden="true" />;
const ENV_NOTE = <span className="ctl-dim">Set in the server’s .env file.</span>;

export const PlaybackSection: React.FC<{ isAdmin: boolean; appUrl: string }> = ({ isAdmin, appUrl }) => {
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  // Form fields (the key is only ever typed in, never shown)
  const [clientId, setClientId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [keyId, setKeyId] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [origins, setOrigins] = useState('');

  const fill = (v: View) => {
    setData(v);
    setClientId(v.spotify.clientId);
    setTeamId(v.apple.teamId);
    setKeyId(v.apple.keyId);
    setOrigins(v.apple.origins.join(', '));
    setPrivateKey('');
  };

  const load = useCallback(async () => {
    try {
      fill(await call<View>('/api/control/playback'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load playback settings');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (provider: 'spotify' | 'apple', patch: Record<string, unknown>, done: string) => {
    setBusy(provider);
    setNotice(null);
    try {
      fill(await call<View>('/api/control/playback/save', { provider, patch }));
      setNotice({ kind: 'ok', text: done });
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'That did not save' });
    } finally {
      setBusy('');
    }
  };

  const testApple = async () => {
    setBusy('test');
    setNotice(null);
    try {
      const res = await call<{ ok: boolean; message: string }>('/api/control/playback/test-apple', {});
      setNotice({ kind: res.ok ? 'ok' : 'bad', text: res.message });
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'The test did not run' });
    } finally {
      setBusy('');
    }
  };

  const clearKey = async () => {
    const ok = await confirmDialog({
      title: 'Remove the Apple Music key?',
      message: 'Apple Music turns off for everyone until a key is added again.',
      confirmLabel: 'Remove key',
      danger: true,
    });
    if (ok) await save('apple', { privateKey: '', enabled: false }, 'Apple Music key removed.');
  };

  const state = (p: { enabled: boolean; ready: boolean }): 'ok' | 'off' | 'bad' => (p.enabled ? (p.ready ? 'ok' : 'bad') : 'off');
  const label = (p: { enabled: boolean; ready: boolean }) => (p.enabled ? (p.ready ? 'On' : 'On, but not set up') : p.ready ? 'Off (set up)' : 'Off');
  const redirectPath = data?.spotify.redirectPath || '/callback/spotify';
  // The panel knows the app's address on manage.<site> and :3002; elsewhere show the path on its own
  const appBase = /^https?:\/\//.test(appUrl) ? appUrl.replace(/\/+$/, '') : '';
  const redirectUri = appBase ? `${appBase}${redirectPath}` : `<the app's address>${redirectPath}`;

  return (
    <section className="ctl-section ctl-playback">
      <div className="ctl-section-head">
        <div>
          <h2>Playback</h2>
          <p className="ctl-note">
            Deezer is built in. Spotify and Apple Music are extra sources listeners can link to play full tracks with their own
            subscription. Their keys are kept here on the server, so no .env settings are needed.
          </p>
        </div>
        <div className="ctl-actions">
          <button type="button" className="ctl-btn" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>
      {error && <p className="ctl-bad">{error}</p>}
      {notice && <p className={`ctl-notice ctl-notice-${notice.kind}`}>{notice.text}</p>}

      {data && (
        <dl className="ctl-list">
          <div>
            <dt>
              <Dot state="ok" />
              Deezer
            </dt>
            <dd>{data.deezer.note}</dd>
          </div>

          <div>
            <dt>
              <Dot state={state(data.spotify)} />
              Spotify
            </dt>
            <dd className="ctl-pb-form">
              <span>
                {label(data.spotify)}.{' '}
                {isAdmin && data.spotify.ready && (
                  <button
                    type="button"
                    className="ctl-link"
                    disabled={busy === 'spotify'}
                    onClick={() => void save('spotify', { enabled: !data.spotify.enabled }, data.spotify.enabled ? 'Spotify turned off.' : 'Spotify turned on.')}
                  >
                    {data.spotify.enabled ? 'Turn off' : 'Turn on'}
                  </button>
                )}
              </span>
              <label>
                <span className="ctl-dim">Client ID</span>
                {data.spotify.locked.clientId ? (
                  <span>
                    {data.spotify.clientId} {ENV_NOTE}
                  </span>
                ) : (
                  <input
                    className="ctl-input"
                    value={clientId}
                    onChange={e => setClientId(e.target.value)}
                    placeholder="32 characters, from developer.spotify.com"
                    disabled={!isAdmin}
                    spellCheck={false}
                    autoComplete="off"
                  />
                )}
              </label>
              <span className="ctl-dim">
                Add this redirect URI to the Spotify app: <code>{redirectUri}</code>. Listeners need Spotify Premium for full tracks.
              </span>
              {isAdmin && !data.spotify.locked.clientId && (
                <span>
                  <button
                    type="button"
                    className="ctl-btn"
                    disabled={busy === 'spotify' || clientId.trim() === data.spotify.clientId}
                    onClick={() => void save('spotify', { clientId }, 'Spotify client ID saved.')}
                  >
                    Save
                  </button>
                </span>
              )}
            </dd>
          </div>

          <div>
            <dt>
              <Dot state={state(data.apple)} />
              Apple Music
            </dt>
            <dd className="ctl-pb-form">
              <span>
                {label(data.apple)}.{' '}
                {isAdmin && data.apple.ready && (
                  <button
                    type="button"
                    className="ctl-link"
                    disabled={busy === 'apple'}
                    onClick={() => void save('apple', { enabled: !data.apple.enabled }, data.apple.enabled ? 'Apple Music turned off.' : 'Apple Music turned on.')}
                  >
                    {data.apple.enabled ? 'Turn off' : 'Turn on'}
                  </button>
                )}
                {isAdmin && data.apple.ready && ' · '}
                {isAdmin && data.apple.ready && (
                  <button type="button" className="ctl-link" disabled={busy === 'test'} onClick={() => void testApple()}>
                    {busy === 'test' ? 'Testing…' : 'Test the key'}
                  </button>
                )}
              </span>
              <label>
                <span className="ctl-dim">Team ID</span>
                {data.apple.locked.teamId ? (
                  <span>
                    {data.apple.teamId} {ENV_NOTE}
                  </span>
                ) : (
                  <input className="ctl-input" value={teamId} onChange={e => setTeamId(e.target.value)} placeholder="10 characters" disabled={!isAdmin} spellCheck={false} autoComplete="off" />
                )}
              </label>
              <label>
                <span className="ctl-dim">Key ID</span>
                {data.apple.locked.keyId ? (
                  <span>
                    {data.apple.keyId} {ENV_NOTE}
                  </span>
                ) : (
                  <input className="ctl-input" value={keyId} onChange={e => setKeyId(e.target.value)} placeholder="10 characters" disabled={!isAdmin} spellCheck={false} autoComplete="off" />
                )}
              </label>
              <label>
                <span className="ctl-dim">MusicKit key (.p8)</span>
                {data.apple.locked.privateKey ? (
                  <span>Set {ENV_NOTE}</span>
                ) : (
                  <>
                    <textarea
                      className="ctl-input ctl-pb-key"
                      value={privateKey}
                      onChange={e => setPrivateKey(e.target.value)}
                      placeholder={data.apple.privateKeySet ? 'A key is saved. Paste a new .p8 here to replace it.' : '-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----'}
                      disabled={!isAdmin}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {data.apple.privateKeySet && isAdmin && (
                      <span>
                        <span className="ctl-dim">A key is saved (hidden). </span>
                        <button type="button" className="ctl-link ctl-link-bad" onClick={() => void clearKey()}>
                          Remove key
                        </button>
                      </span>
                    )}
                  </>
                )}
              </label>
              <label>
                <span className="ctl-dim">Allowed sites (optional)</span>
                <input
                  className="ctl-input"
                  value={origins}
                  onChange={e => setOrigins(e.target.value)}
                  placeholder={appBase || 'https://ymfm.pw'}
                  disabled={!isAdmin}
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
              <span className="ctl-dim">
                From an Apple Developer account: a key with MusicKit enabled. Listeners need an Apple Music subscription for full tracks.
              </span>
              {isAdmin && (
                <span>
                  <button
                    type="button"
                    className="ctl-btn"
                    disabled={busy === 'apple'}
                    onClick={() =>
                      void save(
                        'apple',
                        {
                          ...(data.apple.locked.teamId ? {} : { teamId }),
                          ...(data.apple.locked.keyId ? {} : { keyId }),
                          ...(data.apple.locked.privateKey || !privateKey.trim() ? {} : { privateKey }),
                          origins,
                        },
                        'Apple Music settings saved.'
                      )
                    }
                  >
                    Save
                  </button>
                </span>
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
};
