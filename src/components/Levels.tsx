/**
 * Level chip (by a name on profiles) and the Level card body (your own profile only). Numbers and the
 * "How XP is earned" list come from src/services/levels.ts, the same tables the server counts with.
 */
import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { fetchOwnLevel, isLibraryOnServer } from '../api';
import { TRUST_LEVELS, XP_RULES, XP_SOURCE_ORDER, type OwnLevel, type PublicLevel } from '../services/levels';
import './Levels.css';

const fmt = (n: number) => n.toLocaleString();

export const levelTooltip = (l: PublicLevel) =>
  l.nextLevelXp == null ? `${fmt(l.xp)} XP · top level` : `${fmt(l.xp)} XP · ${fmt(l.toNext)} XP to Lv ${l.level + 1}`;

export const LevelChip: React.FC<{ level: PublicLevel | null | undefined }> = ({ level }) => {
  if (!level) return null;
  return (
    <span className="lv-chip" title={levelTooltip(level)}>
      <b>Lv {level.level}</b>
      <span aria-hidden="true">·</span>
      <span>{level.title}</span>
    </span>
  );
};

export const isOwnLevel = (l: PublicLevel | OwnLevel | null | undefined): l is OwnLevel => !!l && 'trust' in l;

/** Your own level, fetched by itself (for headers that don't load your public profile). */
export function useOwnLevel(enabled: boolean): OwnLevel | null {
  const [level, setLevel] = useState<OwnLevel | null>(null);
  useEffect(() => {
    if (!enabled) {
      setLevel(null);
      return;
    }
    let live = true;
    void (async () => {
      if (!(await isLibraryOnServer())) return;
      const res = await fetchOwnLevel().catch(() => null);
      if (live) setLevel(res?.level ?? null);
    })();
    return () => {
      live = false;
    };
  }, [enabled]);
  return level;
}

export const OwnLevelChip: React.FC<{ enabled: boolean }> = ({ enabled }) => <LevelChip level={useOwnLevel(enabled)} />;

/** The Level card on your own profile. */
export const LevelCardBody: React.FC<{ level: OwnLevel }> = ({ level }) => {
  const span = level.nextLevelXp == null ? 1 : level.nextLevelXp - level.levelStartXp;
  const pct = level.nextLevelXp == null ? 100 : Math.round(((level.xp - level.levelStartXp) / Math.max(1, span)) * 100);
  const next = level.trust.next;
  return (
    <div className="lv-card">
      <div className="lv-main">
        <div className="lv-head">
          <span className="lv-num">Lv {level.level}</span>
          <span className="lv-title">{level.title}</span>
          <span className="lv-xp">{fmt(level.xp)} XP</span>
        </div>
        <span className="lv-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progress to the next level">
          <span style={{ width: `${pct}%` }} />
        </span>
        <span className="lv-next">{level.nextLevelXp == null ? 'Top level' : `${fmt(level.toNext)} XP to Lv ${level.level + 1}`}</span>
        <div className="lv-trust" title="Only you see your trust level">
          <ShieldCheck size={12} aria-hidden="true" />
          <span>
            <b>Trust {level.trust.level} · {level.trust.name}</b> {level.trust.sentence}
            {next && (
              <span className="lv-trust-next">
                {' '}
                {TRUST_LEVELS[next.level].name} at {next.minDays} days on Yama and Lv {next.minLevel}.
              </span>
            )}
          </span>
        </div>
      </div>
      <div className="lv-earn">
        <span className="lv-earn-head">How XP is earned</span>
        <ul>
          {XP_SOURCE_ORDER.map(src => {
            const rule = XP_RULES[src];
            const got = level.bySource[src];
            return (
              <li key={src} title={rule.dailyCap != null ? `Up to ${rule.dailyCap} XP a day` : rule.totalCap != null ? `Up to ${rule.totalCap} XP in all` : undefined}>
                <span className="lv-earn-label">{rule.label}</span>
                <span className="lv-earn-pts">+{rule.points}</span>
                <span className="lv-earn-got">{got ? fmt(got) : '—'}</span>
              </li>
            );
          })}
          {level.bySource.baseline ? (
            <li>
              <span className="lv-earn-label">{XP_RULES.baseline.label}</span>
              <span className="lv-earn-pts" />
              <span className="lv-earn-got">{fmt(level.bySource.baseline)}</span>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
};
