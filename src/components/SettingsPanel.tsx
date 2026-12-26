import React, { Suspense, lazy, useEffect, useState } from 'react';
import { PrivacySettingsSections } from './SocialSafety';
import { AlertCircle, CheckCircle2, Download, RefreshCw, Unlink } from 'lucide-react';
import type { DeezerSession, RateScale } from '../types';
import { isLibraryOnServer } from '../api';
import { PageRow, PageSection, PageSwitch } from './PageShell';
import { mod, ALT } from '../keyLabels';
import { PlaybackEntryRow } from './PlaybackSettings';
import type { DrawerSidebarSide } from '../services/drawerLayout';

/** Settings: the Index drawer's Settings page (Index › Settings). Changes save as they are made. */

export interface AppCustomSettings {
  lockFloatingElements: boolean;
  disableWorkspaces: boolean;
  disableMusicPreviews: boolean;
  disableDiscovery: boolean;
  disableContextMenu: boolean;
  enableDidYouKnow: boolean;
  syncDeezerRecentlyPlayed: boolean;
  rateModeEnabled: boolean;
  rateScale: RateScale;
  rateShowCriteria: boolean;
  rateAutoShowColumns: boolean;
}

const LiveSettingsSection = lazy(() => import('./live/LiveSections').then(m => ({ default: m.LiveSettingsSection })));

interface SyncResult {
  success: boolean;
  count: number;
  error?: string;
  message?: string;
}

export type SettingsSection = 'accounts' | 'privacy' | 'interface' | 'library' | 'shortcuts';

export interface SettingsPanelProps {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  onOpenExport: () => void;
  isAppInstalled: boolean;
  onInstallApp: () => void;
  settings: AppCustomSettings;
  onUpdateSetting: <K extends keyof AppCustomSettings>(key: K, val: AppCustomSettings[K]) => void;
  deezerSession: DeezerSession | null;
  onLinkArl: (arl: string) => Promise<{ ok: boolean; error?: string }>;
  onUnlinkDeezer: () => void;
  onTriggerSyncRecentlyPlayed: () => Promise<SyncResult>;
  /** Sidebar drawers: the Index and Library docked as a sidebar on one side (kept per browser) */
  drawerSidebar?: DrawerSidebarSide;
  onSetDrawerSidebar?: (side: DrawerSidebarSide) => void;
}

const SIDEBAR_SIDES: [DrawerSidebarSide, string][] = [
  ['off', 'Off'],
  ['left', 'Left'],
  ['right', 'Right'],
];

const SECTIONS: [SettingsSection, string][] = [
  ['accounts', 'Accounts'],
  ['privacy', 'Privacy'],
  ['interface', 'Interface'],
  ['library', 'Library'],
  ['shortcuts', 'Keys'],
];

/** Settings are stored as "disable X" / "hide X"; `inverted` shows them as the thing being on. */
const INTERFACE_SWITCHES: {
  key: 'lockFloatingElements' | 'disableWorkspaces' | 'disableMusicPreviews' | 'disableDiscovery' | 'disableContextMenu' | 'enableDidYouKnow';
  title: string;
  inverted?: boolean;
}[] = [
  { key: 'disableWorkspaces', title: 'Workspaces', inverted: true },
  { key: 'disableMusicPreviews', title: 'Music previews', inverted: true },
  { key: 'disableDiscovery', title: 'Discovery', inverted: true },
  { key: 'disableContextMenu', title: 'Right-click menu', inverted: true },
  { key: 'enableDidYouKnow', title: 'Did You Know?' },
  { key: 'lockFloatingElements', title: 'Lock floating elements' },
];

const SHORTCUTS: { group: string; items: { keys: string[]; label: string }[] }[] = [
  {
    group: 'Navigation',
    items: [
      { keys: [mod('⌘K')], label: 'Search' },
      { keys: [mod('⌘F')], label: 'Filter page' },
      { keys: [mod('⌘,')], label: 'Settings' },
      { keys: ['Enter'], label: 'Open' },
      { keys: ['Backspace', '['], label: 'Back' },
      { keys: ['Alt →', ']'], label: 'Forward' },
      { keys: [mod('⌘\\')], label: 'Workspace drawer' },
      { keys: ['Esc'], label: 'Close' },
    ],
  },
  {
    group: 'Tabs',
    items: [
      { keys: [`${ALT}T`], label: 'New tab' },
      { keys: [`${ALT}W`], label: 'Close tab' },
      { keys: [`${ALT}⇧T`], label: 'Reopen closed tab' },
      { keys: [`${ALT}1–8`, `${ALT}9`], label: 'Go to tab / last tab' },
      { keys: [`${ALT}⇧]`, `${ALT}⇧[`], label: 'Next / previous tab' },
      { keys: [mod('⌘↵'), 'Middle-click'], label: 'Open in background tab' },
      { keys: [mod('⌘⇧↵')], label: 'Open in new tab' },
    ],
  },
  {
    group: 'Music',
    items: [
      { keys: ['Space'], label: 'Preview' },
      { keys: ['A', mod('⌘I')], label: 'Import releases' },
      { keys: ['T'], label: 'Add track' },
      { keys: ['N'], label: 'New folder' },
      { keys: ['C'], label: 'Album completion' },
      { keys: ['R'], label: 'Resolve ISRCs' },
    ],
  },
  {
    group: 'Selection',
    items: [
      { keys: [mod('⌘A')], label: 'Select all' },
      { keys: [mod('⌘C'), mod('⌘X')], label: 'Copy / cut' },
      { keys: [mod('⌘V')], label: 'Paste' },
      { keys: ['M'], label: 'Move' },
      { keys: ['E'], label: 'Edit' },
      { keys: ['⌫'], label: 'Delete' },
      { keys: [mod('⌘E')], label: 'Backup' },
    ],
  },
  {
    group: 'Rate Mode',
    items: [
      { keys: ['1–5', '0'], label: 'Rate / clear' },
      { keys: ['F'], label: 'Standout' },
      { keys: ['V'], label: 'Review' },
    ],
  },
];

type Feedback = { ok: boolean; message: string } | null;

const FeedbackLine: React.FC<{ feedback: Feedback }> = ({ feedback }) =>
  feedback && (
    <div className={`page-feedback ${feedback.ok ? 'is-ok' : 'is-error'}`} role="status">
      {feedback.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
      <span>{feedback.message}</span>
    </div>
  );

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  section,
  onSelectSection,
  onOpenExport,
  isAppInstalled,
  onInstallApp,
  settings,
  onUpdateSetting,
  deezerSession,
  onLinkArl,
  onUnlinkDeezer,
  onTriggerSyncRecentlyPlayed,
  drawerSidebar = 'off',
  onSetDrawerSidebar,
}) => {
  const [savedToAccount, setSavedToAccount] = useState(false);

  useEffect(() => {
    isLibraryOnServer()
      .then(setSavedToAccount)
      .catch(() => setSavedToAccount(false));
  }, []);

  return (
    <div className="ix-subpage ix-settings">
      <div className="ix-switch" role="group" aria-label="Settings section">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" className="ix-switch-btn" aria-pressed={section === id} onClick={() => onSelectSection(id)}>
            {label}
          </button>
        ))}
      </div>

      {section === 'accounts' && (
        <DeezerSettings
          session={deezerSession}
          syncEnabled={settings.syncDeezerRecentlyPlayed}
          onSetSyncEnabled={next => onUpdateSetting('syncDeezerRecentlyPlayed', next)}
          onLinkArl={onLinkArl}
          onUnlink={onUnlinkDeezer}
          onSync={onTriggerSyncRecentlyPlayed}
        />
      )}
      {section === 'accounts' && <PlaybackEntryRow />}

      {section === 'privacy' && (
        <>
          <PrivacySettingsSections />
          <Suspense fallback={null}>
            <LiveSettingsSection />
          </Suspense>
        </>
      )}

      {section === 'interface' && (
        <PageSection title="Interface">
          {INTERFACE_SWITCHES.map(({ key, title, inverted }) => (
            <React.Fragment key={key}>
              <PageRow title={title}>
                <PageSwitch
                  label={title}
                  checked={inverted ? !settings[key] : settings[key]}
                  onChange={next => onUpdateSetting(key, inverted ? !next : next)}
                />
              </PageRow>
              {/* Next to Lock floating elements: the drawers as a sidebar instead of floating windows */}
              {key === 'lockFloatingElements' && onSetDrawerSidebar && (
                <PageRow title="Sidebar drawers">
                  <span className="page-seg" role="group" aria-label="Sidebar drawers">
                    {SIDEBAR_SIDES.map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={drawerSidebar === id ? 'is-on' : ''}
                        aria-pressed={drawerSidebar === id}
                        onClick={() => onSetDrawerSidebar(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </PageRow>
              )}
            </React.Fragment>
          ))}
        </PageSection>
      )}

      {section === 'library' && (
        <PageSection title="Library" status={savedToAccount ? 'Your account' : 'This browser'} statusTone="on">
          <PageRow title="Backup" description="Export or restore a JSON file.">
            <button type="button" className="ix-settings-btn" title={mod('Export and backup (⌘E)')} onClick={onOpenExport}>
              <Download size={12} />
              <span>Open</span>
            </button>
          </PageRow>
          <PageRow title="Install as an app" description={isAppInstalled ? 'Installed.' : 'Own window, works offline.'}>
            <button type="button" className="ix-settings-btn" onClick={onInstallApp}>
              <Download size={12} />
              <span>{isAppInstalled ? 'Reinstall' : 'Install'}</span>
            </button>
          </PageRow>
        </PageSection>
      )}

      {section === 'shortcuts' &&
        SHORTCUTS.map(({ group, items }) => (
          <PageSection key={group} title={group}>
            <div className="page-shortcuts">
              {items.map(({ keys, label }) => (
                <div key={label} className="page-shortcut">
                  <span>{label}</span>
                  <span className="page-shortcut-keys">
                    {keys.map(k => (
                      <kbd key={k} className="settings-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </PageSection>
        ))}
    </div>
  );
};

const DeezerSettings: React.FC<{
  session: DeezerSession | null;
  syncEnabled: boolean;
  onSetSyncEnabled: (next: boolean) => void;
  onLinkArl: SettingsPanelProps['onLinkArl'];
  onUnlink: () => void;
  onSync: SettingsPanelProps['onTriggerSyncRecentlyPlayed'];
}> = ({ session, syncEnabled, onSetSyncEnabled, onLinkArl, onUnlink, onSync }) => {
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<Feedback>(null);
  const [arl, setArl] = useState('');
  const [linking, setLinking] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<Feedback>(null);

  const isLinked = !!session?.isLinked && !session.expired;
  const isExpired = !!session?.isLinked && !!session.expired;

  const runSync = async () => {
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await onSync();
      if (!res.success) {
        setSyncFeedback({ ok: false, message: res.error || res.message || 'Sync failed' });
      } else if (res.count === 0) {
        setSyncFeedback({ ok: true, message: 'Up to date' });
      } else {
        setSyncFeedback({ ok: true, message: `Synced ${res.count} track${res.count === 1 ? '' : 's'}` });
      }
    } catch (err) {
      setSyncFeedback({ ok: false, message: err instanceof Error ? err.message : 'Sync failed' });
    } finally {
      setSyncing(false);
    }
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arl.trim() || linking) return;
    setLinking(true);
    setLinkFeedback(null);
    try {
      const res = await onLinkArl(arl.trim());
      if (res.ok) setArl('');
      else setLinkFeedback({ ok: false, message: res.error || 'Could not verify the ARL' });
    } finally {
      setLinking(false);
    }
  };

  return (
    <PageSection
      title="Deezer"
      status={
        isLinked
          ? `${session?.user?.name || 'Linked'} · ${session?.user?.subscriptionType || 'HiFi'}`
          : isExpired
            ? 'ARL expired'
            : 'Not connected'
      }
      statusTone={isLinked ? 'on' : 'off'}
      description={isLinked ? undefined : 'Full playback and Recently Played.'}
    >
      {isLinked ? (
        <>
          <PageRow title="Sync Recently Played" description="Every 90 seconds.">
            <PageSwitch
              label="Sync Recently Played"
              checked={syncEnabled}
              disabled={syncing}
              onChange={next => {
                onSetSyncEnabled(next);
                if (next) void runSync();
                else setSyncFeedback(null);
              }}
            />
          </PageRow>
          <FeedbackLine feedback={syncFeedback} />
          <div className="page-actions">
            <button type="button" className="ix-settings-btn" disabled={syncing} onClick={runSync}>
              <RefreshCw size={12} className={syncing ? 'spin' : ''} />
              <span>{syncing ? 'Syncing…' : 'Sync now'}</span>
            </button>
            <button type="button" className="ix-settings-btn is-danger" onClick={onUnlink}>
              <Unlink size={12} />
              <span>Disconnect</span>
            </button>
          </div>
        </>
      ) : (
        <>
          {isExpired && <FeedbackLine feedback={{ ok: false, message: 'Paste a fresh ARL to relink.' }} />}
          <form className="page-form" onSubmit={handleLink}>
            <input
              type="password"
              value={arl}
              onChange={e => setArl(e.target.value)}
              onKeyDown={e => e.stopPropagation()}
              placeholder="Deezer ARL cookie"
              aria-label="Deezer ARL cookie"
            />
            <button type="submit" className="ix-settings-btn is-primary" disabled={linking || !arl.trim()}>
              {linking ? 'Connecting…' : isExpired ? 'Relink' : 'Connect'}
            </button>
          </form>
          <FeedbackLine feedback={linkFeedback} />
          {isExpired && (
            <div className="page-actions">
              <button type="button" className="ix-settings-btn is-danger" onClick={onUnlink}>
                <Unlink size={12} />
                <span>Disconnect</span>
              </button>
            </div>
          )}
        </>
      )}
    </PageSection>
  );
};
